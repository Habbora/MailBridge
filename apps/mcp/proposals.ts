import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Repository } from "../../packages/db";
import type { Agent, Mailbox } from "../../packages/core/models";
const id = z.uuid();
interface Context {
	agent: Agent;
	repo: Repository;
	tenant: string;
	query: (c: Mailbox, op: string, args: string[]) => Promise<unknown>;
	tool: (
		name: string,
		description: string,
		schema: z.ZodRawShape,
		run: (args: any, allowed: Mailbox[]) => Promise<unknown>,
		readOnly: boolean,
	) => void;
	msg: z.ZodRawShape;
}
export function registerProposals({
	agent,
	repo,
	tenant,
	query,
	tool,
	msg,
}: Context) {
	const campos = { conta: id, texto: z.string().trim().min(1).max(16000) };
	const destino = {
		para: z.email(),
		assunto: z
			.string()
			.max(200)
			.regex(/^[^\r\n]*$/),
	};
	async function preparar(args, [c]: Mailbox[]) {
		if (!c?.smtp) throw Error();
		const dados = args.uid
			? await query(c, "resposta", [args.uidValidity, String(args.uid)])
			: args;
		const header = z
			.object({
				...destino,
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
				state.fila.length >= 100
			)
				throw Error();
			state.fila.push(draft);
		});
		return { id: draft.id, estado: "Aguardando aprovação no painel" };
	}
	tool(
		"propor_envio",
		"Prepara e-mail para aprovação humana",
		{ ...campos, ...destino },
		preparar,
		false,
	);
	tool(
		"propor_resposta",
		"Prepara resposta ao Reply-To ou remetente para aprovação humana",
		{ ...campos, ...msg },
		preparar,
		false,
	);
}
