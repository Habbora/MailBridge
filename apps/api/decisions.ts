import type { TenantContext, Sender } from "./context";
import type { mailboxes } from "./mailboxes";
import { checkAccess, virtualKey } from "./agent-access";
import {
	assignedMailbox,
	sameMailbox,
	type Agent,
	type Draft,
	type ImapProposal,
} from "../../packages/core/models";
import { OrganizationError } from "../../packages/core/organization";

function validate(agent: Agent | undefined, draft: Draft | ImapProposal) {
	if ("operacao" in draft) {
		if (
			draft.dados.conta !== draft.conta ||
			draft.previa.conta !== draft.conta ||
			!agent ||
			draft.virtual !== virtualKey(agent, draft.conta)
		)
			throw Error();
		checkAccess(agent, draft.operacao, draft.dados, draft.especiais);
	} else {
		checkAccess(agent, draft.pasta ? "propor_resposta" : "propor_envio", draft);
	}
}

export function decisions(
	{ repo, tenant, uso }: TenantContext,
	credencial: ReturnType<typeof mailboxes>["credencial"],
	send: Sender,
	query: ReturnType<typeof mailboxes>["query"],
) {
	return async function decide(
		i: string,
		aprovar: boolean,
		operacao: string | undefined,
		ownerId: string,
	) {
		const initial = await repo.read(tenant);
		const preview = initial.fila.find((d) => d.id === i);
		if (
			!preview ||
			(preview.ownerId !== undefined && preview.ownerId !== ownerId)
		)
			throw Error();
		const owner = await repo.activeAgent(tenant, preview.agente);
		const account = initial.contas.find((c) => c.id === preview.conta);
		if (!owner || !account || !assignedMailbox(tenant, ownerId, owner, account))
			throw Error();
		if (aprovar) validate(owner, preview);
		if (aprovar && !("operacao" in preview))
			await uso.consumir("smtp", preview.conta, 10, ownerId);
		const imap = "operacao" in preview;
		const finish = await repo.platform.reserve(
			tenant,
			owner.ownerId === tenant ? undefined : owner.ownerId,
			preview.conta,
			!aprovar ? "recusado" : imap ? preview.operacao : "SMTP",
			!aprovar ? undefined : imap ? "alteracoes" : "envios",
		);
		const { draft, c, a } = await repo
			.change(tenant, (s) => {
				const draft = s.fila.find((d) => d.id === i);
				if (!draft || JSON.stringify(draft) !== JSON.stringify(preview))
					throw Error();
				const c = s.contas.find((c) => c.id === draft.conta);
				const a = s.agentes.find((a) => a.id === draft.agente);
				if (!a || !c || !sameMailbox(tenant, ownerId, a, account, [c]))
					throw Error();
				if (aprovar) {
					validate(a, draft);
					// An older panel must never approve an IMAP change as an SMTP send.
					if (
						"operacao" in draft
							? draft.operacao !== operacao
							: operacao || !c.smtp
					)
						throw Error();
				}
				s.fila = s.fila.filter((d) => d.id !== i);
				return { draft, c, a };
			})
			.catch(async (e) => {
				await finish(false);
				throw e;
			});
		const log = async (ok: boolean) => {
			await finish(ok).catch(() => console.error("Falha na contabilização", i));
			return repo
				.log(tenant, {
					ownerId,
					agentId: a.id,
					mailboxId: c.id,
					quando: new Date().toISOString(),
					agente: a.nome,
					acao: aprovar ? (operacao ?? "SMTP") : "recusado",
					conta: c.email,
					ok,
				})
				.catch(() => console.error("Falha de auditoria", i));
		};
		if (!aprovar) {
			await log(true);
			return {};
		}
		const validar = async () => {
			const current = await repo.read(tenant);
			const live = await repo.activeAgent(tenant, a.id);
			if (!live || !sameMailbox(tenant, ownerId, live, c, current.contas))
				throw Error();
			validate(live, draft);
		};
		try {
			await validar();
			if ("operacao" in draft) {
				const result = await query(c, draft.operacao, [
					{
						...draft.dados,
						virtual: draft.virtual,
						especiais: draft.especiais,
						de: c.email,
						previa: draft.previa,
						confirmar: true,
						validar,
					},
				]);
				await log(!result.parcial);
				return { resultado: result };
			}
			const cred = await credencial(c);
			await validar();
			await send(cred, draft);
			await log(true);
			return {};
		} catch (e) {
			await log(false);
			return {
				erro:
					e instanceof OrganizationError
						? e.message
						: "Operação não confirmada. Confira a caixa antes de tentar novamente.",
			};
		} finally {
			if ("operacao" in draft) uso.invalidar(c.id);
		}
	};
}
