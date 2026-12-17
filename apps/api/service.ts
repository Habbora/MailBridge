import { Elysia } from "elysia";
import type Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Repository } from "../../packages/db";
import { token, hash } from "../../packages/core/crypto";
import { controle, Limite } from "../../packages/core/control";
import {
	fluxo,
	disponiveis,
	renovar,
	enviar,
} from "../../packages/core/providers";
import { consultar, conta, agente } from "../../packages/core/mail";
import { mcp, resumo } from "../mcp";
const id = z.uuid();
const json = (data: unknown, status = 200) =>
	Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export function app(
	repo: Repository,
	redis: Redis,
	key: string,
	backend: Function = consultar,
	send: Function = enviar,
) {
	const oauth = fluxo();
	const sessions = new Map<string, ReturnType<typeof session>>();
	const shared = { active: 0 };
	const common = controle(redis, key, "global");
	function session(tenant: string) {
		const uso = controle(redis, key, tenant, process.env, Date.now, shared);
		const tokens = new Map<string, Promise<string>>();
		const change = <T>(fn: (s: import("../../packages/db").State) => T) =>
			repo.change(tenant, fn);
		async function credencial(c) {
			if (!c.provider) return c;
			if (!tokens.has(c.id))
				tokens.set(
					c.id,
					renovar(c)
						.then(async (r) => {
							if (r.refresh_token)
								await change((s) => {
									const item = s.contas.find((i) => i.id === c.id);
									if (item) item.refresh_token = r.refresh_token;
								});
							return r.access_token;
						})
						.finally(() => tokens.delete(c.id)),
				);
			return { ...c, access_token: await tokens.get(c.id) };
		}
		async function query(c, op, args, cache = false) {
			return uso.consultar(
				c.id,
				op,
				args,
				async () => {
					const dados = await backend(await credencial(c), op, args);
					if (c.id && !cache && op === "status") uso.invalidar(c.id);
					return dados;
				},
				cache,
			);
		}
		async function add(c, access_token?: string) {
			const status = await query({ ...c, access_token }, "status", []);
			await change((s) => {
				if (
					s.contas.some((x) => x.email.toLowerCase() === c.email.toLowerCase())
				)
					throw Error();
				s.contas.push({
					...c,
					id: randomUUID(),
					monitor: { ...status, ok: true, quando: new Date().toISOString() },
				});
			});
			return status;
		}
		async function monitor() {
			for (const c of (await repo.read(tenant)).contas) {
				let status;
				try {
					status = await query(c, "status", []);
				} catch (e) {
					if (e instanceof Limite) continue;
				}
				await change((s) => {
					const current = s.contas.find((x) => x.id === c.id);
					if (!current) return;
					const old = current.monitor;
					current.monitor = {
						...old,
						...status,
						quando: new Date().toISOString(),
						ok: !!status,
						novos: !!(
							old &&
							status &&
							old.uidValidity === status.uidValidity &&
							status.uidNext > old.uidNext
						),
					};
				});
			}
		}
		async function admin(path: string, body, name: string) {
			switch (path) {
				case "/estado": {
					const db = await repo.read(tenant, true);
					return json({
						name,
						uso: uso.resumo(),
						oauth: disponiveis(),
						historico: db.historico,
						fila: db.fila,
						contas: db.contas.map((c) => ({
							...resumo(c),
							monitor: c.monitor,
							smtp: c.smtp,
							provider: c.provider,
						})),
						agentes: db.agentes.map(({ hash, ...a }) => a),
					});
				}
				case "/oauth":
					return json({
						url: oauth.iniciar(
							z.enum(["google", "microsoft"]).parse(body.provider),
							z.email().parse(body.email),
							tenant,
						),
					});
				case "/conta":
					return json(await add(conta.parse(body)));
				case "/teste":
					return json(
						await query(
							(await repo.read(tenant)).contas.find(
								(c) => c.id === id.parse(body.id),
							),
							"status",
							[],
						),
					);
				case "/agente": {
					const a = agente.parse(body),
						chave = token();
					await change((s) => {
						if (!a.contas.every((i) => s.contas.some((c) => c.id === i)))
							throw Error();
						s.agentes.push({ ...a, id: randomUUID(), hash: hash(chave) });
					});
					return json({ chave });
				}
				case "/remover": {
					const i = id.parse(body.id);
					await change((s) => {
						s.fila = s.fila.filter((d) => d.conta !== i && d.agente !== i);
						s.contas = s.contas.filter((c) => c.id !== i);
						s.agentes = s.agentes
							.filter((a) => a.id !== i)
							.map((a) => ({ ...a, contas: a.contas.filter((x) => x !== i) }))
							.filter((a) => a.contas.length);
					});
					uso.invalidar(i);
					return json({});
				}
				case "/decidir": {
					const i = id.parse(body.id);
					const aprovar = z.boolean().parse(body.aprovar);
					const preview = (await repo.read(tenant)).fila.find(
						(d) => d.id === i,
					);
					if (!preview) throw Error();
					if (aprovar) await uso.consumir("smtp", preview.conta, 10);
					const { draft, c, a } = await change((s) => {
						const draft = s.fila.find((d) => d.id === i);
						if (!draft) throw Error();
						const c = s.contas.find((c) => c.id === draft.conta);
						if (!c) throw Error();
						const a = s.agentes.find(
							(a) =>
								a.id === draft.agente && a.enviar && a.contas.includes(c.id),
						);
						if (!a || !c?.smtp) throw Error();
						s.fila = s.fila.filter((d) => d.id !== i);
						return { draft, c, a };
					});
					const log = (ok: boolean) =>
						repo.log(tenant, {
							quando: new Date().toISOString(),
							agente: a.nome,
							acao: aprovar ? "SMTP" : "recusado",
							conta: c.email,
							ok,
						});
					if (aprovar)
						try {
							const cred = await credencial(c);
							if (
								!(await repo.read(tenant)).agentes.some(
									(x) => x.id === a.id && x.contas.includes(c.id),
								)
							)
								throw Error();
							await send(cred, draft);
						} catch {
							await log(false);
							return json(
								{
									erro: "Envio não confirmado. Confira o provedor antes de repetir.",
								},
								502,
							);
						}
					await log(true);
					return json({});
				}
				default:
					return json({}, 404);
			}
		}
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
