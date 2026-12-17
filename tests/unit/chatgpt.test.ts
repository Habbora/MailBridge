import { test, expect } from "bun:test";
import { fixture } from "../fixture";
import {
	discoverAuthorizationServerMetadata,
	registerClient,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { hash, token } from "../../packages/core/crypto";
test("ChatGPT: consentimento, PKCE, rotação, replay e revogação", async () => {
	const s = await fixture();
	try {
		const base = s.url.origin;
		const call = (
			path: string,
			body = {},
			headers: Record<string, string> = {},
		) =>
			fetch(base + "/api/" + path, {
				method: "POST",
				headers: { authorization: "Bearer " + s.admin, ...headers },
				body: JSON.stringify(body),
			});
		await call("conta", {
			email: "a@example.com",
			host: "imap.example.com",
			senha: "teste",
		});
		const {
			contas: [{ id }],
		} = await (await call("estado")).json();
		const panel = { "x-mailbridge": "panel" };
		const cookie = (await call("token", {}, panel)).headers
			.get("set-cookie")!
			.split(";")[0];
		const client_id = "mailbridge-chatgpt",
			redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect";
		const verifier = token();
		const request = {
			client_id,
			redirect_uri,
			resource: base + "/mcp",
			response_type: "code",
			state: "xyz",
			code_challenge_method: "S256",
			code_challenge: Buffer.from(hash(verifier), "hex").toString("base64url"),
		};
		const authorize = (extra = {}) =>
			fetch(
				base +
					"/api/oauth/authorize?" +
					new URLSearchParams({ ...request, ...extra }),
				{ redirect: "manual" },
			);
		expect(
			(await authorize({ redirect_uri: "https://example.org" })).status,
		).toBe(400);
		expect((await authorize({ code_challenge_method: "plain" })).status).toBe(
			400,
		);
		const mcp = (access: string) =>
			fetch(base + "/mcp", { headers: { authorization: "Bearer " + access } });
		expect((await mcp("bad")).headers.get("www-authenticate")).toContain(
			"/.well-known/oauth-protected-resource/mcp",
		);
		expect(
			(
				await (
					await fetch(base + "/.well-known/oauth-authorization-server")
				).json()
			).issuer,
		).toBe(base);
		async function approve(allow = true, extra = {}) {
			const ticket = new URL(
				(await authorize(extra)).headers.get("location")!,
			).searchParams.get("mcp");
			const data = { ticket, allow, contas: [id], ler: false };
			expect((await call("oauth/consent", data, panel)).status).toBe(401);
			const response = await call("oauth/consent", data, { ...panel, cookie });
			const redirect = new URL((await response.json()).redirect);
			expect(redirect.searchParams.get("iss")).toBe(base);
			expect(redirect.searchParams.get("state")).toBe("xyz");
			expect(
				(await call("oauth/consent", data, { ...panel, cookie })).status,
			).toBe(400);
			return redirect.searchParams;
		}
		expect((await approve(false)).get("error")).toBe("access_denied");
		const exchange = (data: Record<string, string>) =>
			fetch(base + "/api/oauth/token", {
				method: "POST",
				body: new URLSearchParams({ client_id, ...data }),
			});
		const redeem = (code: string, code_verifier = verifier) =>
			exchange({
				grant_type: "authorization_code",
				code,
				code_verifier,
				redirect_uri,
			});
		const refresh = (refresh_token: string) =>
			exchange({ grant_type: "refresh_token", refresh_token });
		const metadata = await discoverAuthorizationServerMetadata(base);
		expect(metadata?.registration_endpoint).toBe(base + "/api/oauth/register");
		const local = "http://127.0.0.1:50212/callback/test";
		const native = await registerClient(base, {
			metadata,
			clientMetadata: {
				client_name: "Codex",
				token_endpoint_auth_method: "none",
				redirect_uris: [local],
				grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
			},
		});
		const params = {
			client_id: native.client_id,
			redirect_uri: local.replace("50212", "50313"),
		};
		for (const bad of [
			"https://evil.example/callback",
			"http://localhost.evil.example:1234/callback",
			"http://127.0.0.1:1234@evil.example/callback",
		]) {
			expect(
				(
					await fetch(base + "/api/oauth/register", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ redirect_uris: [bad] }),
					})
				).status,
			).toBe(400);
		}
		expect(
			(await authorize({ ...params, redirect_uri: local + "bad" })).status,
		).toBe(400);
		const localCode = async () => (await approve(true, params)).get("code")!;
		expect((await redeem(await localCode())).status).toBe(400);
		const nativePair = await (
			await exchange({
				...params,
				grant_type: "authorization_code",
				code: await localCode(),
				code_verifier: verifier,
			})
		).json();
		expect(nativePair.access_token).toBeTruthy();
		expect((await mcp(nativePair.access_token)).status).toBe(405);
		expect((await refresh(nativePair.refresh_token)).status).toBe(400);
		expect(
			(
				await exchange({
					client_id: params.client_id,
					grant_type: "refresh_token",
					refresh_token: nativePair.refresh_token,
				})
			).status,
		).toBe(200);
		expect((await redeem((await approve()).get("code")!, token())).status).toBe(
			400,
		);
		const code = (await approve()).get("code")!;
		const pair = await (await redeem(code)).json();
		expect(pair.access_token).toBeTruthy();
		expect((await redeem(code)).status).toBe(400);
		expect((await mcp(pair.access_token)).status).toBe(405);
		const rotated = await (await refresh(pair.refresh_token)).json();
		expect(rotated.refresh_token).toBeTruthy();
		expect((await refresh(pair.refresh_token)).status).toBe(400);
		expect((await mcp(rotated.access_token)).status).toBe(401);
		const next = await (await redeem((await approve()).get("code")!)).json();
		expect((await mcp(next.access_token)).status).toBe(405);
		for (const agent of (await (await call("estado")).json()).agentes)
			await call("remover", { id: agent.id });
		expect((await mcp(next.access_token)).status).toBe(401);
		expect((await refresh(next.refresh_token)).status).toBe(400);
	} finally {
		await s.stop();
	}
}, 20000);
