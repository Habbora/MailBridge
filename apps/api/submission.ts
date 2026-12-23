import { randomUUID } from "node:crypto";
import { hash, token } from "../../packages/core/crypto";
import type {
	Agent,
	Mailbox,
	DeliveryHeaders,
	SentCopy,
} from "../../packages/core/models";
import { publicOrigin } from "../../packages/core/origin";
import { OrganizationError } from "../../packages/core/organization";
import type { AccountInput, Sender, TenantContext } from "./context";

export class SmtpRejected extends OrganizationError {
	constructor() {
		super("O servidor SMTP recusou o envio.");
	}
}

// Register the correlation keys before contacting SMTP. An immediate reply
// or image request can arrive while the IMAP copy is still being written.
export async function submit(
	{ repo, tenant, uso }: TenantContext,
	agent: Agent,
	box: Mailbox,
	draft: Parameters<Sender>[1],
	credentials: AccountInput,
	send: Sender,
	action: string,
	onAttempt: () => void,
) {
	const ownerId = agent.ownerId ?? tenant;
	const openGeneration = box.trackOpens ? box.openGeneration : undefined;
	const delivery: DeliveryHeaders = {
		messageId: `<${randomUUID()}@${box.email.split("@").at(-1)}>`,
		envelopeId: randomUUID(),
		trackOpens: !!openGeneration,
		pixelToken: openGeneration && publicOrigin ? token() : undefined,
	};
	const seq = await repo.log(tenant, {
		ownerId,
		origem: action === "SMTP" ? "painel" : "agente",
		agentId: agent.id,
		mailboxId: box.id,
		quando: new Date().toISOString(),
		agente: agent.nome,
		acao: action,
		conta: box.email,
		ok: false,
		envio: {
			id: draft.id,
			para: draft.para,
			assunto: draft.assunto,
			resposta: !!draft.pasta,
			pasta: draft.pasta,
			messageId: delivery.messageId,
			envelopeId: delivery.envelopeId,
			openGeneration,
			pixelDigest: delivery.pixelToken && hash(delivery.pixelToken),
			events: [],
		},
	});
	onAttempt();
	let acceptedAt: string | undefined;
	const accepted = async (at: string) => {
		acceptedAt = at;
		const writes = await Promise.allSettled([
			repo.recordSubmission(tenant, ownerId, seq, draft.id, "accepted", at),
			action === "SMTP" && repo.finishProposal(tenant, draft.id, "sent"),
		]);
		if (writes.some((result) => result.status === "rejected"))
			console.error("Falha ao persistir o aceite SMTP", draft.id);
	};
	let copy: SentCopy;
	try {
		copy =
			(await send(credentials, { ...draft, delivery }, true, accepted)) ??
			"unconfirmed";
	} catch (error) {
		// Nodemailer sets responseCode only for a server response. A dropped
		// connection after DATA can leave the outcome unknown.
		const code = (error as { responseCode?: number } | null)?.responseCode;
		if (
			!acceptedAt &&
			typeof code === "number" &&
			Number.isInteger(code) &&
			code >= 400 &&
			code < 600
		) {
			await repo
				.recordSubmission(
					tenant,
					ownerId,
					seq,
					draft.id,
					"rejected",
					new Date().toISOString(),
				)
				.catch(() => console.error("Falha ao registrar recusa SMTP", draft.id));
			throw new SmtpRejected();
		}
		if (!acceptedAt) throw error;
		copy = "unconfirmed";
	}
	// From here on, a failure must never turn an accepted SMTP submission into
	// a request to send again.
	await repo
		.recordSubmission(tenant, ownerId, seq, draft.id, copy, acceptedAt)
		.catch(() =>
			console.error("Falha ao atualizar histórico de envio", draft.id),
		);
	try {
		uso.invalidar(box.id);
	} catch {
		console.error("Falha ao atualizar cache após envio", draft.id);
	}
	return copy;
}
