import { scopeFor, snapshot } from "./attachments";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { token, hash } from "../../packages/core/crypto";
import { disponiveis } from "../../packages/core/providers";
import { publicOrigin } from "../../packages/core/origin";
import { conta, agente } from "../../packages/core/schemas";
import { resumo } from "../../packages/core/public";
import type { DashboardState } from "../../packages/core/models";
import type { TenantContext } from "./context";
import type { mailboxes } from "./mailboxes";
import type { decisions } from "./decisions";
import { json } from "./http";
import { savedTemplates, saveTemplate, editAccount } from "./account-settings";
const id = z.uuid();
type ListedAgent = DashboardState["agentes"][number];
function latestFirst(a: ListedAgent, b: ListedAgent) {
	// A legacy grant's activity does not establish its creation date.
	if (!!a.autorizadoEm !== !!b.autorizadoEm) return a.autorizadoEm ? -1 : 1;
	const first = a.autorizadoEm ?? a.ultimoUsoEm ?? "";
	const second = b.autorizadoEm ?? b.ultimoUsoEm ?? "";
	return second.localeCompare(first) || a.id.localeCompare(b.id);
}
const dashboardScreen = z
	.enum([
		"accounts",
		"agents",
		"consent",
		"approvals",
		"history",
		"alerts",
		"usage",
		"profile",
		"users",
		"platform",
	])
	.optional();
type Actions = Pick<ReturnType<typeof mailboxes>, "query" | "add"> & {
	decide: ReturnType<typeof decisions>;
};
export function adminRoutes(
	{ repo, tenant, uso }: TenantContext,
	{ query, add, decide }: Actions,
) {
	const change = <T>(fn: (s: import("../../packages/db").State) => T) =>
		repo.change(tenant, fn);
	return async function admin(
		path: string,
		body,
		name: string,
		ownerId = tenant,
		language: import("../../packages/core/models").Language = "pt-BR",
	) {
		// Unattributed legacy records remain with the original administrator.
		const mine = (item: { ownerId?: string }) =>
			(item.ownerId ?? tenant) === ownerId;
		switch (path) {
			case "/estado": {
				// Screen selection only reduces the response. Apply the same ownership
				// checks to counts, projections and legacy callers before serializing.
				const screen = dashboardScreen.parse(body?.screen);
				const db = await repo.read(
					tenant,
					(!screen || screen === "history") && {
						ownerId,
						sends: screen === "history",
					},
				);
				db.contas = db.contas.filter(mine);
				const accounts = new Set(db.contas.map((c) => c.id));
				db.agentes = db.agentes.filter(mine).map((agent) => {
					agent.contas = agent.contas.filter((id) => accounts.has(id));
					for (const map of [agent.permissoes, agent.pastas, agent.especiais]) {
						if (map)
							for (const id of Object.keys(map)) {
								if (!agent.contas.includes(id)) delete map[id];
							}
					}
					return agent;
				});
				const agents = new Map(db.agentes.map((a) => [a.id, a]));
				db.fila = db.fila.filter(
					(d) =>
						(d.ownerId === undefined || d.ownerId === ownerId) &&
						agents.get(d.agente)?.contas.includes(d.conta) &&
						(!("operacao" in d) ||
							(d.dados.conta === d.conta && d.previa.conta === d.conta)),
				);
				if (screen) {
					const base = {
						name,
						counts: {
							accounts: db.contas.length,
							agents: db.agentes.length,
							approvals: db.fila.length,
							failures: db.contas.filter((c) => c.monitor?.ok === false).length,
						},
					};
					switch (screen) {
						case "accounts":
							return json({
								...base,
								trackingPixel: !!publicOrigin,
								conexoes: await repo.connectionAttempts(tenant, ownerId),
								modelos: savedTemplates(db, ownerId, tenant).map(
									({ ownerId, ...model }) => model,
								),
								oauth: disponiveis(),
								contas: db.contas.map((c) => ({
									...resumo(c),
									usuario: c.usuario,
									monitor: c.monitor,
									smtp: c.smtp,
									porta: c.porta,
									provider: c.provider,
									trackOpens: !!c.trackOpens,
								})),
							});
						case "agents":
						case "consent": {
							const activity =
								screen === "agents" && db.agentes.length
									? await repo.agentActivity(tenant, ownerId)
									: undefined;
							return json({
								...base,
								contas: db.contas.map(({ id, email, smtp }) => ({
									id,
									email,
									smtpEnabled: !!smtp,
								})),
								...(screen === "agents" && {
									agentes: db.agentes
										.map(({ hash, ownerId, ...agent }) => ({
											...agent,
											...activity?.get(agent.id),
										}))
										.sort(latestFirst),
								}),
							});
						}
						case "approvals": {
							const boxes = new Set(db.fila.map((item) => item.conta));
							const authors = new Set(db.fila.map((item) => item.agente));
							const grants = new Map<string, Set<string>>();
							for (const item of db.fila) {
								if (!("operacao" in item) || !item.autorizarPasta) continue;
								const ids = grants.get(item.agente) ?? new Set<string>();
								ids.add(item.conta);
								grants.set(item.agente, ids);
							}
							return json({
								...base,
								fila: db.fila,
								contas: db.contas
									.filter((c) => boxes.has(c.id))
									.map(({ id, email, smtp, trackOpens }) => ({
										id,
										email,
										smtp,
										...(trackOpens && { trackOpens }),
									})),
								agentes: db.agentes
									.filter((a) => authors.has(a.id))
									.map(({ id, nome, permissoes }) => ({
										id,
										nome,
										...(grants.has(id) &&
											permissoes && {
												permissoes: Object.fromEntries(
													[...grants.get(id)!].map((box) => [
														box,
														permissoes[box],
													]),
												),
											}),
									})),
							});
						}
						case "history":
							return json({
								...base,
								historico: db.historico,
								envios: db.envios ?? [],
							});
						case "alerts":
							return json({
								...base,
								contas: db.contas.map((c) => ({
									...resumo(c),
									avisos: c.avisos,
									monitor: c.monitor && { ok: c.monitor.ok },
								})),
							});
						case "usage":
						case "platform":
							return json({ ...base, uso: uso.resumo(ownerId) });
						case "profile":
						case "users":
							return json(base);
					}
				}
				// Older API clients request the complete workspace without a screen.
				return json({
					name,
					modelos: savedTemplates(db, ownerId, tenant),
					uso: uso.resumo(ownerId),
					oauth: disponiveis(),
					historico: db.historico,
					fila: db.fila,
					contas: db.contas.map((c) => ({
						...resumo(c),
						monitor: c.monitor,
						avisos: c.avisos,
						smtp: c.smtp,
						porta: c.porta,
						provider: c.provider,
					})),
					agentes: db.agentes.map(({ hash, ...a }) => a),
				});
			}
			case "/rastreamento": {
				const { conta, ativo } = z
					.strictObject({ conta: id, ativo: z.boolean() })
					.parse(body);
				await change((state) => {
					const box = state.contas.find((c) => c.id === conta && mine(c));
					if (!box || (ativo && !box.smtp)) throw Error();
					if (ativo) {
						box.trackOpens = true;
						box.openGeneration ??= randomUUID();
					} else {
						delete box.trackOpens;
						delete box.openGeneration;
					}
				});
				return json({});
			}
			case "/avisos": {
				const { conta, before } = z
					.object({ conta: id, before: z.number().int().positive().optional() })
					.parse(body);
				if (
					!(await repo.read(tenant)).contas.some(
						(c) => c.id === conta && mine(c),
					)
				)
					return json({ items: [], more: false });
				return json(await repo.alerts(tenant, conta, before));
			}
			case "/avisos/configurar": {
				const { conta, ativo, ...filters } = z
					.object({
						conta: id,
						ativo: z.boolean(),
						assuntos: z.array(z.string().trim().min(1).max(120)).max(20),
						remetentes: z.array(z.email().max(254)).max(20),
						desde: z.iso.date().optional(),
					})
					.parse(body);
				if (ativo && !filters.assuntos.length && !filters.remetentes.length)
					return json(
						{ erro: "Escolha pelo menos um assunto ou remetente." },
						400,
					);
				await change((s) => {
					const c = s.contas.find((x) => x.id === conta);
					if (!c || !mine(c)) throw Error();
					c.avisos = ativo
						? { ...filters, cursor: c.avisos?.cursor }
						: undefined;
				});
				return json({});
			}
			case "/modelo":
			case "/modelo/remover":
				await change((s) =>
					saveTemplate(s, body, path === "/modelo/remover", ownerId, tenant),
				);
				return json({});
			case "/conta/editar":
				return await editAccount({ repo, tenant, uso }, query, body, ownerId);
			case "/conta":
				return json(await add({ ...conta.parse(body), ownerId, language }));
			case "/pastas": {
				const conta = id.parse(body.conta);
				const c = (await repo.read(tenant)).contas.find((x) => x.id === conta);
				if (!c || !mine(c)) throw Error();
				return json(await query(c, "listar_pastas", [{ conta }]));
			}
			case "/teste": {
				const requested = id.parse(body.id);
				const account = (await repo.read(tenant)).contas.find(
					(c) => c.id === requested,
				);
				if (!account || !mine(account)) throw Error();
				return json(await query(account, "status", [], false, "testar"));
			}
			case "/agente": {
				const a = agente.parse(body),
					chave = token();
				await change((s) => {
					if (
						!a.contas.every((i) =>
							s.contas.some(
								(c) =>
									c.id === i &&
									mine(c) &&
									(!a.permissoes?.[i].autoEnviar || !!c.smtp),
							),
						)
					)
						throw Error();
					s.agentes.push({
						...a,
						ownerId,
						autorizadoEm: new Date().toISOString(),
						origemAutorizacao: "token",
						id: randomUUID(),
						hash: hash(chave),
					});
				});
				return json({ chave });
			}
			case "/remover": {
				const i = id.parse(body.id);
				await change((s) => {
					if (
						[...s.contas, ...s.agentes].some(
							(item) => item.id === i && !mine(item),
						)
					)
						throw Error();
					s.fila = s.fila.filter((d) => d.conta !== i && d.agente !== i);
					s.contas = s.contas.filter((c) => c.id !== i);
					s.agentes = s.agentes
						.filter((a) => a.id !== i)
						.map((a) => {
							if (!mine(a)) return a;
							if (a.permissoes) delete a.permissoes[i];
							if (a.pastas) delete a.pastas[i];
							if (a.especiais) delete a.especiais[i];
							return { ...a, contas: a.contas.filter((x) => x !== i) };
						})
						.filter((a) => !mine(a) || a.contas.length || a.gerenciar);
				});
				uso.invalidar(i);
				return json({});
			}
			case "/anexar": {
				const proposalId = id.parse(body.id);
				const attachmentId = id.parse(body.attachmentId);
				const next = randomUUID();
				const state = await repo.read(tenant);
				const draft = state.fila.find((d) => d.id === proposalId);
				if (
					!draft ||
					"operacao" in draft ||
					!mine(draft) ||
					!state.contas.some((c) => c.id === draft.conta && mine(c))
				)
					throw Error();
				const agent = state.agentes.find(
					(a) =>
						a.id === draft.agente && mine(a) && a.contas.includes(draft.conta),
				);
				if (!agent) throw Error();
				const ids = [...(draft.filesInfo ?? []).map((f) => f.id), attachmentId];
				if (ids.length > 10 || new Set(ids).size !== ids.length) throw Error();
				const filesInfo = (
					await snapshot(
						repo.attachments,
						scopeFor(tenant, ownerId, draft.conta),
						ids,
						agent,
					)
				).filesInfo;
				await repo.change(tenant, (live, _, record) => {
					const current = live.fila.find((d) => d.id === proposalId);
					if (
						!current ||
						"operacao" in current ||
						JSON.stringify(current) !== JSON.stringify(draft) ||
						!live.contas.some((c) => c.id === current.conta && mine(c)) ||
						!live.agentes.some(
							(a) =>
								a.id === agent.id &&
								mine(a) &&
								a.contas.includes(current.conta),
						)
					)
						throw Error();
					current.filesInfo = filesInfo;
					record({
						id: proposalId,
						ownerId,
						agent: agent.id,
						account: draft.conta,
						status: "superseded",
						replacementId: next,
					});
					current.id = next;
				});
				return json({ id: next });
			}
			case "/decidir": {
				const i = id.parse(body.id);
				const state = await repo.read(tenant);
				const pending = state.fila.find((d) => d.id === i);
				if (
					!pending ||
					(pending.ownerId !== undefined && pending.ownerId !== ownerId) ||
					!state.agentes.some(
						(a) =>
							a.id === pending.agente &&
							mine(a) &&
							a.contas.includes(pending.conta),
					) ||
					!state.contas.some((c) => c.id === pending.conta && mine(c))
				)
					throw Error();
				const aprovar = z.boolean().parse(body.aprovar);
				const result = await decide(
					i,
					aprovar,
					z.string().optional().parse(body.operacao),
					ownerId,
					z.literal(true).optional().parse(body.autorizarPasta),
				);
				return json(result, "erro" in result ? 502 : 200);
			}
			default:
				return json({}, 404);
		}
	};
}
