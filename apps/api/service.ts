import { docsPath, pluginDownload } from "../web/docs-path";
import { Elysia } from "elysia";
import type Redis from "ioredis";
import { z } from "zod";
import type { Repository } from "../../packages/db";
import { controle, Limite } from "../../packages/core/control";
import { fluxo, enviar } from "../../packages/core/providers";
import { consultar } from "../../packages/core/mail";
import { toolsFor } from "./agent-tools";
import { json } from "./http";
import { panelAuth, panelCookie, withCookie } from "./users";
import {
	acceptsOrigin,
	publicOrigin,
	challenge,
} from "../../packages/core/origin";
import { mcpOAuth } from "./chatgpt";
import { mailboxes } from "./mailboxes";
import { adminRoutes } from "./admin";
import { decisions } from "./decisions";
import type { MailBackend, Sender } from "./context";
export function app(
	repo: Repository,
	redis: Redis,
	key: string,
	backend: MailBackend = consultar,
	send: Sender = enviar,
	standalone = process.env.MAILBRIDGE_MODE === "api",
) {
	const oauth = fluxo();
	const chat = mcpOAuth(redis, repo);
	const sessions = new Map<string, ReturnType<typeof session>>();
	const shared = { active: 0 };
	const common = controle(redis, key, "global");
	const panel = panelAuth(repo, redis, common);
	function session(tenant: string) {
		const uso = controle(redis, key, tenant, process.env, Date.now, shared);
		const ctx = { tenant, repo, uso };
		const { credencial, query, monitor, add } = mailboxes(ctx, backend);
		const decide = decisions(ctx, credencial, send);
		const admin = adminRoutes(ctx, oauth, { query, add, decide });
		return { admin, monitor, query, uso, add };
	}
	function get(id: string) {
		if (!sessions.has(id)) sessions.set(id, session(id));
		return sessions.get(id)!;
	}
	let busy = false;
	async function monitor() {
		if (busy) return;
		busy = true;
		try {
			for (const t of await repo.owners()) await get(t.id).monitor();
		} finally {
			busy = false;
		}
	}
	const api = new Elysia()
		.onError(() => json({ erro: "Serviço temporariamente indisponível." }, 503))
		.all(
			"/*",
			async ({ request: req, server }) => {
				const url = new URL(req.url);
				const issuer = publicOrigin ?? url.origin;
				const origin = req.headers.get("origin");
				const internal =
					standalone &&
					url.pathname === "/internal/agent" &&
					req.method === "POST" &&
					!origin;
				if (url.pathname === "/healthz") return new Response("ok");
				if (!internal && !acceptsOrigin(url, origin)) return json({}, 403);
				const doc = docsPath(url.pathname);
				if (
					!standalone &&
					["GET", "HEAD"].includes(req.method) &&
					(doc ||
						url.pathname === "/" ||
						/^\/assets\/[\w.-]+\.(js|css)$/.test(url.pathname))
				) {
					if (doc === "/mailbridge-plugin.zip")
						return pluginDownload("apps/web/dist");
					const file = Bun.file(
						"apps/web/dist" +
							(doc ?? (url.pathname === "/" ? "/index.html" : url.pathname)),
					);
					return new Response(file, {
						headers: {
							"Content-Security-Policy":
								"default-src 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
						},
					});
				}
				try {
					if (
						url.pathname.startsWith("/.well-known/oauth-") ||
						[
							"/api/oauth/authorize",
							"/api/oauth/token",
							"/api/oauth/register",
						].includes(url.pathname)
					) {
						if (!url.pathname.startsWith("/.well-known/"))
							await common.consumir("oauth", "chatgpt", 300);
						return await chat.route(req, url, issuer);
					}
					if (url.pathname === "/oauth/callback" && req.method === "GET") {
						try {
							const { tenant, account, access_token } = await oauth.concluir(
								url.searchParams,
							);
							await get(tenant).add(account, access_token);
							return new Response(
								"Conta conectada. Volte ao painel e clique em Atualizar.",
							);
						} catch {
							return new Response(
								"Falha no OAuth. Confira a conta e o acesso IMAP.",
								{ status: 400 },
							);
						}
					}
					const auth = req.headers.get("authorization") ?? "";
					const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
					const negar = async () => {
						await common.consumir(
							"invalido",
							server?.requestIP(req)?.address ?? "local",
							15,
						);
						return json({}, 401);
					};
					if (internal || (!standalone && url.pathname === "/mcp")) {
						const identity = bearer.startsWith("access_")
							? await chat.identify(bearer, issuer)
							: await repo.agent(bearer);
						if (!identity) {
							const denied = await negar();
							denied.headers.set("WWW-Authenticate", challenge(issuer));
							return denied;
						}
						const { agent, tenant } = identity;
						const { uso, query } = get(tenant);
						const { permissions, execute } = toolsFor(
							agent,
							{ repo, tenant, uso },
							query,
						);
						const body = internal ? await req.json() : null;
						if (internal && body?.name !== undefined)
							return json(
								await execute(z.string().max(48).parse(body.name), body.args),
							);
						await uso.consumir(
							"http",
							agent.id,
							uso.resumo().limites.agente + 30,
						);
						await common.consumir("mcp", "global", 600);
						if (req.method !== "POST")
							return new Response(null, {
								status: 405,
								headers: { Allow: "POST" },
							});
						if (internal) return json(permissions);
						const { mcp } = await import("../mcp");
						return await mcp(req, permissions, execute);
					}
					const path = url.pathname.replace(/^\/api\//, "/");
					const browser =
						req.method === "POST" &&
						req.headers.get("x-mailbridge") === "panel" &&
						url.pathname.startsWith("/api/");
					if (path === "/login" && req.method === "POST")
						return await panel.login(await req.json(), browser);
					if (browser && path === "/token") {
						await common.consumir(
							"token",
							server?.requestIP(req)?.address ?? "local",
							15,
						);
						return await panel.exchange(bearer);
					}
					const credential = browser ? panelCookie(req) : bearer;
					const owner = credential
						? await panel.identify(credential)
						: undefined;
					if (browser && !owner) return withCookie(json({}, 401));
					if (!owner) return await negar();
					if (browser && path === "/sessao") return json(panel.identity(owner));
					const ctx = get(owner.id);
					await ctx.uso.consumir("admin", "painel", 120);
					if (req.method !== "POST") return json({}, 405);
					if (browser && path === "/oauth/preview")
						return await chat.consent(await req.json(), owner.id, issuer, true);
					if (browser && path === "/oauth/consent")
						return await chat.consent(await req.json(), owner.id, issuer);
					if (
						path.startsWith("/usuarios") ||
						path === "/senha" ||
						path === "/logout"
					) {
						const response = await panel.manage(
							owner,
							path,
							await req.json(),
							credential!,
						);
						return browser &&
							response.ok &&
							(path === "/logout" || path === "/senha")
							? withCookie(response)
							: response;
					}
					return await ctx.admin(path, await req.json(), owner.name);
				} catch (e) {
					if (e instanceof Limite)
						return Response.json(
							{ erro: e.message, aguarde: e.segundos },
							{ status: 429, headers: { "Retry-After": String(e.segundos) } },
						);
					return json(
						{
							erro:
								e instanceof z.ZodError
									? "Confira os campos."
									: "Operação falhou. Verifique conta, conexão e permissões.",
						},
						400,
					);
				}
			},
			{ parse: "none" },
		);
	return { api, monitor };
}
