import { test, expect } from "bun:test";
import { fixture } from "../fixture";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
	discoverAuthorizationServerMetadata,
	registerClient,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { hash, token } from "../../packages/core/crypto";

const client_id = "mailbridge-chatgpt",
	redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect";

async function setupOAuth(s: Awaited<ReturnType<typeof fixture>>) {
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
	async function approve(
		allow = true,
		extra: Record<string, string> = {},
		permissions = {},
	) {
		const ticket = new URL(
			(await authorize(extra)).headers.get("location")!,
		).searchParams.get("mcp");
		const data = { ticket, allow, contas: [id], ler: false, ...permissions };
		expect((await call("oauth/consent", data, panel)).status).toBe(401);
		const response = await call("oauth/consent", data, { ...panel, cookie });
		const redirect = new URL((await response.json()).redirect);
		expect(redirect.origin + redirect.pathname).toBe(
			extra.redirect_uri ?? redirect_uri,
		);
		expect(redirect.searchParams.get("iss")).toBe(base);
		expect(redirect.searchParams.get("state")).toBe("xyz");
		expect(
			(await call("oauth/consent", data, { ...panel, cookie })).status,
		).toBe(400);
		return redirect.searchParams;
	}
	const exchange = (data: Record<string, string>) =>
		fetch(base + "/api/oauth/token", {
			method: "POST",
			body: new URLSearchParams({ client_id, ...data }),
		});
	return { base, id, call, verifier, authorize, approve, exchange };
}

test("ChatGPT web: registro dinâmico, consentimento e PKCE limitam o MCP às pastas e ações autorizadas", async () => {
	const s = await fixture(async (_box, op) => {
		if (op === "listar_pastas")
			return {
				pastas: ["INBOX", "Arquivo", "Privado"].map((pasta) => ({ pasta })),
			};
		if (op === "status") return { total: 0, uidValidity: "1", uidNext: 1 };
		throw Error("Operação não prevista");
	});
	const client = new Client({ name: "ChatGPT", version: "1" });
	try {
		const { base, id, verifier, approve, exchange } = await setupOAuth(s);
		const metadata = await discoverAuthorizationServerMetadata(base);
		const web = await registerClient(base, {
			metadata,
			clientMetadata: {
				client_name: "ChatGPT",
				token_endpoint_auth_method: "none",
				redirect_uris: [redirect_uri],
				grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
				scope: "mailbridge",
			},
		});
		expect(web.client_id).not.toBe(client_id);
		const consent = await approve(
			true,
			{
				client_id: web.client_id,
				scope: "mailbridge",
			},
			{ organizar: true, pastas: { [id]: ["INBOX", "Arquivo"] } },
		);
		const response = await exchange({
			client_id: web.client_id,
			grant_type: "authorization_code",
			code: consent.get("code")!,
			code_verifier: verifier,
			redirect_uri,
			resource: base + "/mcp",
		});
		expect(response.status).toBe(200);
		const pair = await response.json();
		expect(pair.scope).toBe("mailbridge");
		await client.connect(
			new StreamableHTTPClientTransport(new URL("/mcp", s.url), {
				requestInit: {
					headers: { authorization: "Bearer " + pair.access_token },
				},
			}),
		);
		const tools = (await client.listTools()).tools.map((tool) => tool.name);
		expect(tools).toContain("list_accounts");
		expect(tools).toContain("list_folders");
		expect(tools).toContain("move_messages");
		expect(tools).not.toContain("propose_email");
		expect(tools).not.toContain("save_draft");
		expect(tools).not.toContain("read_message");
		const result = await client.callTool({
			name: "list_accounts",
			arguments: {},
		});
		expect(result.isError).toBeFalsy();
		const [account] = Array.isArray(result.content) ? result.content : [];
		expect(account?.type).toBe("text");
		expect(JSON.parse(account.text)).toEqual([
			{ id, email: "a@example.com", host: "imap.example.com" },
		]);
		const folders = await client.callTool({
			name: "list_folders",
			arguments: { account: id },
		});
		const [list] = Array.isArray(folders.content) ? folders.content : [];
		expect(JSON.parse(list.text)).toEqual({
			account: id,
			folders: [{ folder: "INBOX" }, { folder: "Arquivo" }],
		});
		expect(
			(
				await client.callTool({
					name: "status",
					arguments: { account: id, folder: "Privado" },
				})
			).isError,
		).toBe(true);
	} finally {
		await client.close();
		await s.stop();
	}
}, 20000);

test("OAuth mantém a automação de cada autorização separada ao renovar o token", async () => {
	const s = await fixture();
	try {
		const { id, approve, exchange, verifier, call } = await setupOAuth(s);
		const list = async () =>
			(await (await call("estado", { screen: "agents" })).json()).agentes;
		const started = Date.now();
		const grant = async (options = {}) => {
			const consent = await approve(
				true,
				{},
				{
					autorizadoEm: "2000-01-01T00:00:00Z",
					origemAutorizacao: "token",
					permissoes: {
						[id]: {
							ler: false,
							anexos: false,
							enviar: false,
							autoEnviar: false,
							organizar: true,
							apagar: true,
							restaurar: true,
							rascunhos: false,
							lixeiraVirtual: true,
							...options,
						},
					},
					pastas: { [id]: ["INBOX", "Arquivo"] },
				},
			);
			const pair = await exchange({
				grant_type: "authorization_code",
				code: consent.get("code")!,
				code_verifier: verifier,
				redirect_uri,
			});
			expect(pair.status).toBe(200);
			return (await pair.json()).refresh_token;
		};
		const previous = await grant();
		const next = await grant({
			autoApagar: true,
			autoMover: false,
			criarPastas: "automatica",
		});
		const before = await list();
		expect(before).toHaveLength(2);
		for (const agent of before) {
			expect(agent.origemAutorizacao).toBe("oauth");
			expect(Date.parse(agent.autorizadoEm)).toBeGreaterThanOrEqual(started);
			expect(Date.parse(agent.autorizadoEm)).toBeLessThanOrEqual(Date.now());
			expect(agent.ultimoUsoEm).toBeUndefined();
		}
		expect(Date.parse(before[0].autorizadoEm)).toBeGreaterThanOrEqual(
			Date.parse(before[1].autorizadoEm),
		);
		for (const refresh_token of [previous, next]) {
			const renewed = await exchange({
				grant_type: "refresh_token",
				refresh_token,
			});
			expect(renewed.status).toBe(200);
			const client = new Client({ name: "ChatGPT", version: "1" });
			try {
				await client.connect(
					new StreamableHTTPClientTransport(new URL("/mcp", s.url), {
						requestInit: {
							headers: {
								authorization: "Bearer " + (await renewed.json()).access_token,
							},
						},
					}),
				);
				const result = await client.callTool({
					name: "list_accounts",
					arguments: {},
				});
				expect(result.isError).toBeFalsy();
				const [item] = Array.isArray(result.content) ? result.content : [];
				expect(item?.type).toBe("text");
				expect(item.text).not.toMatch(/virtual|MBVault-/i);
				expect(item.text).not.toMatch(
					/autorizadoEm|origemAutorizacao|ultimoUsoEm|primeiroUsoEm/,
				);
				expect(JSON.parse(item.text)[0].permissions.sort()).toEqual(
					[
						"organize",
						"trash",
						"restore",
						...(refresh_token === next
							? ["autoTrash", "autoCreateFolder"]
							: []),
					].sort(),
				);
			} finally {
				await client.close();
			}
		}
		const after = await list();
		expect(after).toHaveLength(2);
		for (const [i, agent] of after.entries()) {
			expect(agent.id).toBe(before[i].id);
			expect(agent.autorizadoEm).toBe(before[i].autorizadoEm);
			expect(Date.parse(agent.ultimoUsoEm)).toBeGreaterThanOrEqual(
				Date.parse(agent.autorizadoEm),
			);
			expect(agent.primeiroUsoEm).toBe(agent.ultimoUsoEm);
		}
	} finally {
		await s.stop();
	}
}, 20000);

test("OAuth do MCP recusa uma concessão inteira quando uma das caixas pertence a outro usuário ou espaço", async () => {
	const s = await fixture(undefined, true);
	try {
		const { id, approve, exchange, verifier } = await setupOAuth(s);
		const tenant = (await s.repo.tenant(s.admin))!.id;
		const other = (await s.repo.tenant(s.other))!.id;
		const member = "member@example.org";
		await s.repo.users.create(
			tenant,
			member,
			await Bun.password.hash(token()),
			"operator",
		);
		const ownerId = (await s.repo.users.byEmail(member)).id;
		for (const space of [tenant, other]) {
			const foreign = crypto.randomUUID();
			await s.repo.change(space, (state) => {
				state.contas.push({
					id: foreign,
					ownerId: space === tenant ? ownerId : other,
					email: "private@example.org",
					host: "imap.example.org",
				});
			});
			const consent = await approve(true, {}, { contas: [id, foreign] });
			const response = await exchange({
				grant_type: "authorization_code",
				code: consent.get("code")!,
				code_verifier: verifier,
				redirect_uri,
			});
			expect(response.status).toBe(400);
			expect((await response.json()).error).toBe("invalid_grant");
			expect((await s.repo.read(tenant)).agentes).toHaveLength(0);
			expect((await s.repo.read(other)).agentes).toHaveLength(0);
		}
	} finally {
		await s.stop();
	}
}, 30000);

test("ChatGPT: consentimento, PKCE, rotação, replay e revogação", async () => {
	const s = await fixture();
	try {
		const { base, call, verifier, authorize, approve, exchange } =
			await setupOAuth(s);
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
		expect((await approve(false)).get("error")).toBe("access_denied");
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
