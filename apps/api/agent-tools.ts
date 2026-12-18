import { randomUUID } from "node:crypto";
import {
	catalog,
	directNames,
	managerNames,
	isChange,
	recipient,
	type Change,
} from "../../packages/core/tools";
import { z } from "zod";
import { Limite } from "../../packages/core/control";
import {
	assignedMailbox,
	sameMailbox,
	type Agent,
	type Mailbox,
	type ImapProposal,
} from "../../packages/core/models";
import { SearchError } from "../../packages/core/search";
import {
	OrganizationError,
	type OrganizationPreview,
} from "../../packages/core/organization";
import {
	checkAccess,
	foldersFor,
	permissionsFor,
	virtualKey,
} from "./agent-access";

import { resumo } from "../../packages/core/public";
import type { mailboxes } from "./mailboxes";
import type { TenantContext, Sender } from "./context";

// Only queue proposals whose visible preview covers every requested change.
function verifyPreview(
	dados: ImapProposal["dados"],
	previa: OrganizationPreview,
	virtual?: string,
) {
	const ids = dados.uids ?? (dados.uid ? [dados.uid] : []);
	const messages = previa?.mensagens ?? [];
	if (
		!previa ||
		previa.conta !== dados.conta ||
		previa.pasta !== dados.pasta ||
		previa.destino !== dados.destino ||
		(dados.destino &&
			!previa.destinoUidValidity &&
			!(virtual && dados.destino === "Lixeira")) ||
		previa.para !== dados.para ||
		previa.assunto !== dados.assunto ||
		(dados.texto && !previa.uidValidity) ||
		(dados.uidValidity && previa.uidValidity !== dados.uidValidity) ||
		ids.length !== messages.length ||
		messages.some(
			(m, index) =>
				m.uid !== ids[index] ||
				m.conta !== dados.conta ||
				m.pasta !== dados.pasta ||
				m.uidValidity !== dados.uidValidity ||
				!Array.isArray(m.de),
		)
	)
		throw new OrganizationError(
			"A prévia não corresponde à operação solicitada. Refaça a consulta.",
		);
}

export function toolsFor(
	agent: Agent,
	{ repo, tenant, uso }: TenantContext,
	query: ReturnType<typeof mailboxes>["query"],
	extras?: {
		credencial: ReturnType<typeof mailboxes>["credencial"];
		send: Sender;
		manager: ReturnType<typeof import("./manager").manager>;
	},
) {
	const permissions = permissionsFor(agent);
	const tools = catalog(permissions);
	const ownerId = agent.ownerId ?? tenant;
	function registrar(acao: string, mailbox: Mailbox | undefined, ok: boolean) {
		const event = {
			ownerId,
			agentId: agent.id,
			quando: new Date().toISOString(),
			agente: agent.nome,
			acao,
			ok,
		};
		return repo.log(
			tenant,
			mailbox
				? { ...event, mailboxId: mailbox.id, conta: mailbox.email }
				: event,
		);
	}

	async function preparar(name: string, args, [c]: Mailbox[]) {
		if (!c?.smtp) throw Error();
		const virtual = virtualKey(agent, c.id);
		const dados = args.uid
			? await query(c, "resposta", [
					args.uidValidity,
					String(args.uid),
					undefined,
					args.pasta ?? "INBOX",
					c.id,
					...(virtual ? [{ virtual, especiais: agent.especiais?.[c.id] }] : []),
				])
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
			ownerId,
			agente: agent.id,
			conta: c.id,
			texto: await repo.platform.decorate(args.texto),
			...(args.uid ? { pasta: args.pasta ?? "INBOX" } : {}),
			...header,
		};
		if (directNames.has(name)) {
			if (!extras) throw Error();
			await uso.consumir("smtp", c.id, 10, ownerId);
			const credentials = await extras.credencial(c);
			const state = await repo.read(tenant);
			const live = await repo.activeAgent(tenant, agent.id);
			checkAccess(live, name, args);
			if (
				virtualKey(live, c.id) !== virtual ||
				!sameMailbox(tenant, ownerId, live, c, state.contas)
			)
				throw Error();
			try {
				await extras.send(credentials, draft);
			} catch {
				throw new OrganizationError(
					"Envio SMTP não confirmado. Confira a caixa antes de repetir. Não reenvie automaticamente.",
				);
			}
			return { id: draft.id, estado: "Envio aceito pelo servidor SMTP" };
		}
		await repo.change(tenant, (state) => {
			const live = state.agentes.find((a) => a.id === agent.id);
			checkAccess(live, args.uid ? "propor_resposta" : "propor_envio", args);
			if (
				!sameMailbox(tenant, ownerId, live, c, state.contas) ||
				virtualKey(live, c.id) !== virtual ||
				state.fila.length >= 100
			)
				throw Error();
			state.fila.push(draft);
		});
		return { id: draft.id, estado: "Aguardando aprovação no painel" };
	}
	async function proposeChange(
		operacao: Change,
		dados: ImapProposal["dados"],
		c: Mailbox,
	) {
		if (dados.uids && new Set(dados.uids).size !== dados.uids.length)
			throw Error();
		if (dados.pasta === dados.destino) throw Error();
		const especiais = agent.especiais?.[c.id];
		const virtual = virtualKey(agent, c.id);
		const previa = await query(c, operacao, [
			{ ...dados, especiais, virtual, de: c.email, confirmar: false },
		]);
		verifyPreview(dados, previa, virtual);
		const proposal: ImapProposal = {
			id: randomUUID(),
			ownerId,
			agente: agent.id,
			conta: c.id,
			operacao,
			virtual,
			especiais,
			dados,
			previa,
		};
		await repo.change(tenant, (state) => {
			const live = state.agentes.find((a) => a.id === agent.id);
			checkAccess(live, operacao, dados, especiais);
			if (
				state.fila.length >= 100 ||
				virtualKey(live, c.id) !== virtual ||
				!sameMailbox(tenant, ownerId, live, c, state.contas)
			)
				throw Error();
			state.fila.push(proposal);
		});
		return {
			id: proposal.id,
			estado: "Aguardando aprovação no painel",
			operacao,
			previa,
		};
	}
	async function run(name: string, args: any, allowed: Mailbox[]) {
		if (managerNames.has(name)) {
			if (!extras) throw Error();
			return extras.manager.execute(agent, name, args);
		}
		if (name === "contas")
			return allowed.map((c) => ({
				...resumo(c),
				...(agent.permissoes && {
					permissoes: Object.entries(permissionsFor(agent, c.id))
						.filter(([key, enabled]) => enabled && key !== "gerenciar")
						.map(([key]) => key),
				}),
			}));
		if (
			name === "propor_envio" ||
			name === "propor_resposta" ||
			directNames.has(name)
		)
			return preparar(name, args, allowed);
		const [c] = allowed;
		if (!c) throw Error();
		const virtual = virtualKey(agent, c.id);
		const scope = virtual
			? { virtual, especiais: agent.especiais?.[c.id] }
			: undefined;
		if (isChange(name)) return proposeChange(name, args, c);
		if (name === "listar_pastas") {
			const pastas = foldersFor(agent, c.id);
			const result = await query(c, name, [
				{ conta: c.id, pastas, virtual, especiais: agent.especiais?.[c.id] },
			]);
			return {
				conta: c.id,
				pastas: result.pastas.filter((f) => pastas.includes(f.pasta)),
			};
		}
		if (name === "buscar")
			return query(
				c,
				name,
				[{ ...args, ...scope, pasta: args.pasta ?? "INBOX" }],
				!args.cursor && !args.uidValidity,
			);
		const params = [
			args.uidValidity,
			args.uid ? String(args.uid) : undefined,
			args.parte,
			args.pasta ?? "INBOX",
			c.id,
			...(scope ? [scope] : []),
		];
		return query(c, name, params, true);
	}
	async function execute(name: string, input: unknown) {
		const spec = tools.get(name);
		let mailbox: Mailbox | undefined;
		let finish: ((success: boolean) => Promise<unknown>) | undefined;
		try {
			await uso.consumir("agente", agent.id, undefined, ownerId);
			if (!spec) throw Error();
			if (!spec.readOnly)
				await uso.consumir("proposta", agent.id, undefined, ownerId);
			const args: any = z.object(spec.shape).strict().parse(input);
			const especiais = agent.especiais?.[args.conta];
			const fresh = await repo.activeAgent(tenant, agent.id);
			checkAccess(fresh, name, args, especiais);
			if ((fresh.ownerId ?? tenant) !== ownerId) throw Error();
			if (
				args.conta &&
				virtualKey(fresh, args.conta) !== virtualKey(agent, args.conta)
			)
				throw Error();
			const allowed = managerNames.has(name)
				? []
				: await repo.authorizedMailboxes(tenant, agent.id, args.conta);
			if (allowed.some((box) => !assignedMailbox(tenant, ownerId, fresh, box)))
				throw Error();
			if (args.conta) {
				if (allowed.length !== 1 || allowed[0].id !== args.conta) throw Error();
				mailbox = allowed[0];
				const category = directNames.has(name)
					? "envios"
					: spec.readOnly && name !== "listar_pastas"
						? "consultas"
						: undefined;
				finish = await repo.platform.reserve(
					tenant,
					agent.ownerId === tenant ? undefined : agent.ownerId,
					args.conta,
					isChange(name) ? "proposta_" + name : name,
					category,
				);
			}
			const data = await run(name, args, allowed);
			if (directNames.has(name)) {
				// SMTP acceptance cannot be undone by a later audit or authorization error.
				await finish?.(true).catch(() =>
					console.error("Erro ao contabilizar envio", data.id),
				);
				await registrar(name, mailbox, true).catch(() =>
					console.error("Erro ao registrar envio", data.id),
				);
				return {
					content: [{ type: "text" as const, text: JSON.stringify(data) }],
				};
			}
			const current = await repo.activeAgent(tenant, agent.id);
			checkAccess(current, name, args, especiais);
			if ((current.ownerId ?? tenant) !== ownerId) throw Error();
			const visible = allowed.length
				? await repo.authorizedMailboxes(tenant, agent.id, args.conta)
				: [];
			if (
				allowed.some(
					(c) =>
						!sameMailbox(tenant, ownerId, current, c, visible) ||
						virtualKey(current, c.id) !== virtualKey(agent, c.id),
				) ||
				(name === "listar_pastas" &&
					data.pastas.some(
						(f) => !foldersFor(current, args.conta).includes(f.pasta),
					))
			)
				throw Error();
			await finish?.(true);
			finish = undefined;
			await registrar(name, mailbox, true);
			return {
				content: [{ type: "text" as const, text: JSON.stringify(data) }],
			};
		} catch (e) {
			await finish?.(false).catch(() => {});
			if (!(e instanceof Limite))
				await registrar(name, mailbox, false).catch(() => {});
			return {
				isError: true,
				content: [
					{
						type: "text" as const,
						text:
							e instanceof Limite ||
							e instanceof SearchError ||
							e instanceof OrganizationError
								? e.message
								: "Confira a permissão para a conta e as pastas, a conexão e os identificadores da mensagem.",
					},
				],
			};
		}
	}
	return { permissions, execute };
}
