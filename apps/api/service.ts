import { Elysia } from "elysia";
import type Redis from "ioredis";
import { z } from "zod";
import type { Repository } from "../../packages/db";
import { controle, Limite } from "../../packages/core/control";
import { fluxo, enviar } from "../../packages/core/providers";
import { consultar } from "../../packages/core/mail";
import { mcp } from "../mcp";
import { json } from "./http";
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
) {
	const oauth = fluxo();
	const sessions = new Map<string, ReturnType<typeof session>>();
	const shared = { active: 0 };
	const common = controle(redis, key, "global");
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
				const origin = req.headers.get("origin");
				if (
					!["127.0.0.1", "localhost"].includes(url.hostname) ||
					(origin && origin !== url.origin)
				)
					return json({}, 403);
				if (
					req.method === "GET" &&
					(url.pathname === "/" ||
						/^\/assets\/[\w.-]+\.(js|css)$/.test(url.pathname))
				) {
					const file = Bun.file(
						"apps/web/dist" +
							(url.pathname === "/" ? "/index.html" : url.pathname),
					);
					return new Response(file, {
						headers: {
							"Content-Security-Policy":
								"default-src 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
						},
					});
				}
				try {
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
					if (url.pathname === "/mcp") {
						const identity = await repo.agent(bearer);
						if (!identity) return await negar();
						const { agent, tenant } = identity;
						const { uso, query } = get(tenant);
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
						return await mcp(req, agent, repo, tenant, uso, query);
					}
					const owner = await repo.tenant(bearer);
					if (!owner) return await negar();
					const ctx = get(owner.id);
					await ctx.uso.consumir("admin", "painel", 120);
					if (req.method !== "POST") return json({}, 405);
					return await ctx.admin(url.pathname, await req.json(), owner.name);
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
