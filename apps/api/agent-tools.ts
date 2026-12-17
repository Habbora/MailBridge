import { randomUUID } from "node:crypto";
import { catalog, recipient } from "../../packages/core/tools";
import { z } from "zod";
import { Limite } from "../../packages/core/control";
import type { Repository } from "../../packages/db";
import type { Agent, Mailbox } from "../../packages/core/models";

import { resumo } from "../../packages/core/public";
import type { mailboxes } from "./mailboxes";
import type { TenantContext } from "./context";
export function toolsFor(
	agent: Agent,
	{ repo, tenant, uso }: TenantContext,
	query: ReturnType<typeof mailboxes>["query"],
) {
	const permissions = {
		ler: !!agent.ler,
		anexos: !!agent.anexos,
		enviar: !!agent.enviar,
	};
	const tools = catalog(permissions);
	const registrar = (agente, acao, conta, ok) =>
		repo.log(tenant, {
			quando: new Date().toISOString(),
			agente,
			acao,
			conta,
			ok,
		});

	async function preparar(args, [c]: Mailbox[]) {
		if (!c?.smtp) throw Error();
		const dados = args.uid
			? await query(c, "resposta", [args.uidValidity, String(args.uid)])
			: args;
		const header = z
			.object({
				...recipient,
				referencia: z
					.string()
					.max(500)
					.regex(/^[^\r\n]+$/)
					.optional(),
			})
			.parse(dados);
		const draft = {
			id: randomUUID(),
			agente: agent.id,
			conta: c.id,
			texto: args.texto,
			...header,
		};
		await repo.change(tenant, (state) => {
			if (
				!state.agentes.some(
					(a) => a.id === agent.id && a.enviar && a.contas.includes(c.id),
				) ||
				!state.contas.some(
					(item) =>
						item.id === c.id &&
						item.email === c.email &&
						item.host === c.host &&
						item.smtp === c.smtp,
				) ||
				state.fila.length >= 100
			)
				throw Error();
			state.fila.push(draft);
		});
		return { id: draft.id, estado: "Aguardando aprovação no painel" };
	}
	async function run(name: string, args: any, allowed: Mailbox[]) {
		if (name === "contas") return allowed.map(resumo);
		if (name === "propor_envio" || name === "propor_resposta")
			return preparar(args, allowed);
		const [c] = allowed;
		if (!c) throw Error();
		if (name === "buscar")
			return query(
				c,
				name,
				[{ ...args, texto: agent.ler ? args.texto : undefined }],
				true,
			);
		const params = args.uid ? [args.uidValidity, String(args.uid)] : [];
		if (args.parte) params.push(args.parte);
		return query(c, name, params, true);
	}
	async function execute(name: string, input: unknown) {
		const spec = tools.get(name);
		let email: string | undefined;
		try {
			await uso.consumir("agente", agent.id);
			if (!spec) throw Error();
			if (!spec.readOnly) await uso.consumir("proposta", agent.id);
			const args: any = z.object(spec.shape).strict().parse(input);
			const allowed = await repo.authorizedMailboxes(
				tenant,
				agent.id,
				args.conta,
			);
			if (args.conta && !allowed.length) throw Error();
			if (args.conta) email = allowed[0].email;
			const data = await run(name, args, allowed);
			const current = await repo.activeAgent(tenant, agent.id);
			if (!current || allowed.some((c) => !current.contas.includes(c.id)))
				throw Error();
			await registrar(agent.nome, name, email, true);
			return {
				content: [{ type: "text" as const, text: JSON.stringify(data) }],
			};
		} catch (e) {
			if (e instanceof Limite)
				return {
					isError: true,
					content: [{ type: "text" as const, text: e.message }],
				};
			await registrar(agent.nome, name, email, false);
			return {
				isError: true,
				content: [
					{
						type: "text" as const,
						text: "Confira permissão, conexão e identificadores da mensagem.",
					},
				],
			};
		}
	}
	return { permissions, execute };
}
