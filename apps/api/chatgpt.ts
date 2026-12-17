import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import type { Repository } from "../../packages/db";
import { hash, token } from "../../packages/core/crypto";
import { agente } from "../../packages/core/schemas";
import { json } from "./http";

const client = "mailbridge-chatgpt";
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const scope = "mailbridge";
const accessTTL = 3600,
	refreshTTL = 30 * 86400;
const failure = (error = "invalid_request") => json({ error }, 400);
const key = (kind: string, value: string) =>
	"mb:oauth:" + kind + ":" + hash(value);
type Ticket = { challenge: string; state: string; issuer: string };
type Grant = { tenant: string; id: string; issuer: string };
type Code = Ticket & {
	tenant: string;
	permissions: ReturnType<typeof agente.parse>;
};
export function chatGPT(redis: Redis, repo: Repository) {
	async function read<T>(
		kind: string,
		value: string,
		consume = false,
	): Promise<T | undefined> {
		const k = key(kind, value);
		const data = await redis.get(k);
		// Only the winner of DEL can redeem this one-time credential.
		if (!data || (consume && !(await redis.del(k)))) return;
		return JSON.parse(data);
	}
	async function issue(kind: string, data: unknown, ttl: number) {
		const value = kind + "_" + token();
		await redis.set(key(kind, value), JSON.stringify(data), "EX", ttl);
		return value;
	}
	async function identify(value: string, issuer: string) {
		const grant = await read<Grant>("access", value);
		if (
			!grant ||
			grant.issuer !== issuer ||
			(await redis.exists(key("blocked", grant.id)))
		)
			return;
		const agent = await repo.activeAgent(grant.tenant, grant.id);
		if (agent) return { tenant: grant.tenant, agent };
	}
	async function consent(body: any, tenant: string, issuer: string) {
		if (typeof body.ticket !== "string") return failure();
		const ticket = await read<Ticket>("ticket", body.ticket, true);
		if (!ticket || ticket.issuer !== issuer)
			return json(
				{ erro: "Solicitação expirada. Reconecte pelo ChatGPT." },
				400,
			);
		const dest = new URL(callback);
		dest.searchParams.set("iss", issuer);
		dest.searchParams.set("state", ticket.state);
		if (body.allow === false) dest.searchParams.set("error", "access_denied");
		else {
			if (body.allow !== true) return failure();
			const permissions = agente.parse({ ...body, nome: "ChatGPT" });
			const code: Code = { ...ticket, tenant, permissions };
			dest.searchParams.set("code", await issue("code", code, 90));
		}
		return json({ redirect: dest.href });
	}
	async function route(req: Request, url: URL, issuer: string) {
		const resource = issuer + "/mcp";
		const path = url.pathname;
		if (req.method === "GET") {
			if (
				path === "/.well-known/oauth-protected-resource/mcp" ||
				path === "/.well-known/oauth-protected-resource"
			)
				return json({
					resource,
					authorization_servers: [issuer],
					scopes_supported: [scope],
					bearer_methods_supported: ["header"],
				});
			if (path === "/.well-known/oauth-authorization-server")
				return json({
					issuer,
					authorization_endpoint: issuer + "/api/oauth/authorize",
					token_endpoint: issuer + "/api/oauth/token",
					authorization_response_iss_parameter_supported: true,
					response_types_supported: ["code"],
					grant_types_supported: ["authorization_code", "refresh_token"],
					token_endpoint_auth_methods_supported: ["none"],
					code_challenge_methods_supported: ["S256"],
					scopes_supported: [scope],
				});
		}
		const authorize = path === "/api/oauth/authorize";
		if (
			authorize
				? req.method !== "GET"
				: req.method !== "POST" ||
					req.headers.get("content-type")?.split(";")[0] !==
						"application/x-www-form-urlencoded"
		)
			return failure();
		const p = authorize
			? url.searchParams
			: new URLSearchParams(await req.text());
		if (new Set(p.keys()).size !== p.size) return failure();
		if (p.get("client_id") !== client) return failure("invalid_client");
		if (p.has("resource") && p.get("resource") !== resource)
			return failure("invalid_target");
		if (p.has("scope") && p.get("scope") !== scope)
			return failure("invalid_scope");
		if (authorize) {
			const challenge = p.get("code_challenge") || "",
				state = p.get("state") || "";
			if (
				p.get("redirect_uri") !== callback ||
				p.get("response_type") !== "code" ||
				p.get("code_challenge_method") !== "S256" ||
				!/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
				!state ||
				state.length > 4096
			)
				return failure();
			const ticket = await issue("ticket", { challenge, state, issuer }, 600);
			return new Response(null, {
				status: 303,
				headers: {
					Location: issuer + "/?chatgpt=" + ticket,
					"Cache-Control": "no-store",
					"Referrer-Policy": "no-referrer",
				},
			});
		}
		let grant: Grant;
		if (p.get("grant_type") === "authorization_code") {
			const code = await read<Code>("code", p.get("code") || "", true);
			const verifier = p.get("code_verifier") || "";
			if (
				!code ||
				code.issuer !== issuer ||
				p.get("redirect_uri") !== callback ||
				!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
				Buffer.from(hash(verifier), "hex").toString("base64url") !==
					code.challenge
			)
				return failure("invalid_grant");
			const id = randomUUID();
			const added = await repo.change(code.tenant, (s) => {
				if (
					!code.permissions.contas.every((i) =>
						s.contas.some((c) => c.id === i),
					)
				)
					return false;
				s.agentes.push({ ...code.permissions, id, hash: hash(token()) });
				return true;
			});
			if (!added) return failure("invalid_grant");
			grant = { tenant: code.tenant, id, issuer };
		} else if (p.get("grant_type") === "refresh_token") {
			const value = p.get("refresh_token") || "";
			const previous = await read<Grant>("refresh", value);
			if (!previous || previous.issuer !== issuer)
				return failure("invalid_grant");
			if (!(await redis.set(key("used", value), "1", "EX", refreshTTL, "NX"))) {
				await redis.set(
					key("blocked", previous.id),
					"1",
					"EX",
					refreshTTL + accessTTL,
				);
				return failure("invalid_grant");
			}
			if (
				(await redis.exists(key("blocked", previous.id))) ||
				!(await repo.activeAgent(previous.tenant, previous.id))
			)
				return failure("invalid_grant");
			grant = previous;
		} else return failure("unsupported_grant_type");
		return json({
			token_type: "Bearer",
			access_token: await issue("access", grant, accessTTL),
			expires_in: accessTTL,
			refresh_token: await issue("refresh", grant, refreshTTL),
			scope,
		});
	}
	return { identify, route, consent };
}
