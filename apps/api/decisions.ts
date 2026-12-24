import { resolveFiles, scopeFor } from "./attachments";
import type { TenantContext, Sender } from "./context";
import { SmtpRejected, submit } from "./submission";
import type { mailboxes } from "./mailboxes";
import {
	automaticChange,
	checkAccess,
	needsFolderGrant,
	virtualKey,
} from "./agent-access";
import {
	assignedMailbox,
	sameMailbox,
	type Agent,
	type SentCopy,
	type Mailbox,
	type Draft,
	type ImapProposal,
} from "../../packages/core/models";
import { OrganizationError } from "../../packages/core/organization";

async function approvedFiles(...args: Parameters<typeof resolveFiles>) {
	try {
		return await resolveFiles(...args);
	} catch {
		throw new OrganizationError(
			"Anexo expirado, alterado ou indisponível. Prepare uma nova proposta para aprovação.",
		);
	}
}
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
		if (draft.autorizarPasta && draft.operacao !== "criar_pasta") throw Error();
		if (
			draft.operacao === "criar_pasta" &&
			(draft.dados.pasta !== draft.previa.pasta ||
				!!draft.autorizarPasta !==
					needsFolderGrant(agent, draft.conta, draft.dados.pasta))
		)
			throw Error();
	} else {
		checkAccess(agent, draft.pasta ? "propor_resposta" : "propor_envio", draft);
	}
}

// Recheck the exact grant and mailbox both before opening IMAP and at the
// write boundary. A previous approval or a preview never grants future access.
export async function applyImapChange(
	{ repo, tenant, uso }: TenantContext,
	query: ReturnType<typeof mailboxes>["query"],
	draft: ImapProposal,
	c: Mailbox,
	ownerId: string,
	mode: "approved" | "automatic",
) {
	const validar = async () => {
		const current = await repo.read(tenant);
		const live = await repo.activeAgent(tenant, draft.agente);
		if (
			!live ||
			!sameMailbox(tenant, ownerId, live, c, current.contas) ||
			draft.conta !== c.id ||
			(mode === "automatic" && !automaticChange(live, draft.operacao, c.id))
		)
			throw Error();
		validate(live, draft);
		return approvedFiles(
			repo.attachments,
			scopeFor(tenant, ownerId, c.id),
			draft.filesInfo,
			live,
		);
	};
	const attachments = await validar();
	try {
		const result = await query(c, draft.operacao, [
			{
				...draft.dados,
				getAttachments: () => attachments,
				virtual: draft.virtual,
				especiais: draft.especiais,
				de: c.email,
				previa: draft.previa,
				confirmar: true,
				validar: async () => {
					await validar();
				},
			},
		]);
		if (
			draft.operacao === "criar_pasta" &&
			(result?.estado !== "Pasta criada." ||
				result.conta !== c.id ||
				result.pasta !== draft.dados.pasta ||
				result.parcial)
		)
			throw new OrganizationError(
				"Criação não confirmada. Consulte listar_pastas.",
				"OPERATION_UNCONFIRMED",
			);
		return result;
	} finally {
		uso.invalidar(c.id);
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
		autorizarPasta?: true,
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
		if (aprovar) {
			validate(owner, preview);
			// A client that only knows how to approve CREATE cannot extend a grant.
			if (
				autorizarPasta !==
				("operacao" in preview ? preview.autorizarPasta : undefined)
			)
				throw Error();
		}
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
			.change(tenant, (s, _, record) => {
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
				if (!("operacao" in draft))
					record({
						id: i,
						ownerId,
						agent: a.id,
						account: c.id,
						status: aprovar ? "sending" : "rejected",
					});
				s.fila = s.fila.filter((d) => d.id !== i);
				return { draft, c, a };
			})
			.catch(async (e) => {
				await finish(false);
				throw e;
			});
		let attempted = false;
		let sentCopy: SentCopy | undefined;
		const log = async (ok: boolean) => {
			await finish(ok).catch(() => console.error("Falha na contabilização", i));
			if (attempted) return;
			return repo
				.log(tenant, {
					ownerId,
					origem: "painel",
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
		const complete = async (
			status: "sent" | "unknown" | "failed" | "expired",
		) =>
			repo
				.finishProposal(tenant, i, status, sentCopy)
				.catch(() => console.error("Falha ao registrar estado SMTP", i));
		try {
			if ("operacao" in draft) {
				const result = await applyImapChange(
					{ repo, tenant, uso },
					query,
					draft,
					c,
					ownerId,
					"approved",
				);
				if (draft.autorizarPasta) {
					// IMAP and the grant store cannot share a transaction. Only a
					// confirmed CREATE can reach this point. Fail closed on revocation.
					try {
						await repo.change(tenant, (state) => {
							const live = state.agentes.find(
								(agent) => agent.id === draft.agente,
							);
							if (!live || !sameMailbox(tenant, ownerId, live, c, state.contas))
								throw Error();
							validate(live, draft);
							live.pastas ??= {};
							live.pastas[c.id] ??= ["INBOX"];
							live.pastas[c.id].push(draft.dados.pasta);
						});
					} catch {
						throw new OrganizationError(
							"Pasta criada no servidor. Confira o acesso no painel antes de tentar novamente.",
						);
					}
				}
				await log(!result.parcial);
				return { resultado: result };
			}
			const validar = async () => {
				const current = await repo.read(tenant);
				const live = await repo.activeAgent(tenant, a.id);
				if (!live || !sameMailbox(tenant, ownerId, live, c, current.contas))
					throw Error();
				validate(live, draft);
				return approvedFiles(
					repo.attachments,
					scopeFor(tenant, ownerId, c.id),
					draft.filesInfo,
					live,
				);
			};
			await validar();
			const cred = await credencial(c);
			const ready = { ...draft, attachments: await validar() };
			sentCopy = await submit(
				{ tenant, repo, uso },
				a,
				c,
				ready,
				cred,
				send,
				"SMTP",
				() => {
					attempted = true;
				},
			);
			await complete("sent");
			await log(true);
			return { sentCopy };
		} catch (e) {
			if (!imap)
				await complete(
					attempted && !(e instanceof SmtpRejected)
						? "unknown"
						: draft.filesInfo?.some((f) => f.expires <= Date.now())
							? "expired"
							: "failed",
				);
			await log(false);
			return {
				erro:
					e instanceof OrganizationError
						? e.message
						: "Operação não confirmada. Confira a caixa antes de tentar novamente.",
			};
		}
	};
}
