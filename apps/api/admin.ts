import { randomUUID } from "node:crypto";
import { z } from "zod";

import { token, hash } from "../../packages/core/crypto";
import { disponiveis, type fluxo } from "../../packages/core/providers";
import { conta, agente } from "../../packages/core/schemas";
import { resumo } from "../../packages/core/public";
import type { TenantContext } from "./context";
import type { mailboxes } from "./mailboxes";
import type { decisions } from "./decisions";
import { json } from "./http";
import { savedTemplates, saveTemplate, editAccount } from "./account-settings";
const id = z.uuid();
type Actions = Pick<ReturnType<typeof mailboxes>, "query" | "add"> & {
	decide: ReturnType<typeof decisions>;
};
export function adminRoutes(
	{ repo, tenant, uso }: TenantContext,
	oauth: ReturnType<typeof fluxo>,
	{ query, add, decide }: Actions,
) {
	const change = <T>(fn: (s: import("../../packages/db").State) => T) =>
		repo.change(tenant, fn);
	return async function admin(path: string, body, name: string) {
		switch (path) {
			case "/estado": {
				const db = await repo.read(tenant, true);
				return json({
					name,
					modelos: savedTemplates(db),
					uso: uso.resumo(),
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
			case "/avisos": {
				const { conta, before } = z
					.object({ conta: id, before: z.number().int().positive().optional() })
					.parse(body);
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
					if (!c) throw Error();
					c.avisos = ativo
						? { ...filters, cursor: c.avisos?.cursor }
						: undefined;
				});
				return json({});
			}
			case "/oauth":
				return json({
					url: oauth.iniciar(
						z.enum(["google", "microsoft"]).parse(body.provider),
						z.email().parse(body.email),
						tenant,
					),
				});
			case "/modelo":
			case "/modelo/remover":
				await change((s) => saveTemplate(s, body, path === "/modelo/remover"));
				return json({});
			case "/conta/editar":
				return await editAccount({ repo, tenant, uso }, query, body);
			case "/conta":
				return json(await add(conta.parse(body)));
			case "/teste": {
				const requested = id.parse(body.id);
				const account = (await repo.read(tenant)).contas.find(
					(c) => c.id === requested,
				);
				if (!account) throw Error();
				return json(await query(account, "status", []));
			}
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
				if (!(await decide(i, aprovar)))
					return json(
						{
							erro: "Envio não confirmado. Confira o provedor antes de repetir.",
						},
						502,
					);
				return json({});
			}
			default:
				return json({}, 404);
		}
	};
}
