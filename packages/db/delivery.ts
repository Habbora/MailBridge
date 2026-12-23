import { and, desc, eq, isNotNull } from "drizzle-orm";
import { pgTable, uuid, text, bigserial, boolean } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { hash, type vault } from "../core/crypto";
import type {
	AuditEvent,
	DeliveryEvent,
	DeliverySignal,
	Mailbox,
	SendHistory,
	SentCopy,
} from "../core/models";

// Correlation IDs and the timeline stay inside the encrypted audit payload.
// Removing an audit row also expires its public image link.
export const audit = pgTable("audit", {
	seq: bigserial({ mode: "number" }).primaryKey(),
	tenant: uuid().notNull(),
	ownerId: uuid("owner_id"),
	isSend: boolean("is_send").notNull().default(false),
	trackingBox: uuid("tracking_box"),
	openDigest: text("open_digest"),
	payload: text().notNull(),
});
export const auditContext = (tenant: string, ownerId: string) =>
	"audit:" + tenant + ":" + ownerId;
export const sendLimit = 500;

export function sendHistory(events: AuditEvent[], includeFolder = false) {
	const items: (SendHistory & { pasta?: string })[] = [];
	for (const { quando, agente, acao, conta, ok, envio } of events) {
		if (!conta) continue;
		const aprovado = acao === "SMTP";
		const reply = acao === "responder_email";
		if (!aprovado && !reply && acao !== "enviar_email") continue;
		if (!ok && !envio) continue;
		items.push({
			quando,
			agente,
			conta,
			ok,
			aprovado,
			para: envio?.para,
			assunto: envio?.assunto,
			resposta: envio?.resposta ?? (aprovado ? undefined : reply),
			sentCopy: envio?.sentCopy,
			...(envio?.id && {
				id: envio.id,
				trackOpens: !!envio.openGeneration,
				...(envio.smtpRejected && { smtpRejected: true }),
				sentCopyAt: envio.sentCopyAt,
				events: envio.events ?? [],
				...(includeFolder && { pasta: envio.pasta }),
			}),
		});
		if (items.length === sendLimit) break;
	}
	return items;
}

type Transaction = Pick<PostgresJsDatabase, "select" | "update">;
type Row = typeof audit.$inferSelect;
type Send = NonNullable<AuditEvent["envio"]>;
function record(send: Send, { type, at }: DeliveryEvent) {
	const events = (send.events ??= []);
	// Keep the first observation of each kind. A delayed report arriving
	// after a final notification cannot move delivery back to pending.
	if (events.some((e) => e.type === type)) return false;
	if (
		type === "delayed" &&
		events.some(
			(e) => (e.type === "delivered" || e.type === "failed") && e.at <= at,
		)
	)
		return false;
	events.push({ type, at });
	events.sort((a, b) => a.at.localeCompare(b.at));
	return true;
}

export function deliveryStore(
	db: PostgresJsDatabase,
	{ seal, open }: ReturnType<typeof vault>,
) {
	function unpack(row: Row) {
		if (!row.ownerId) throw Error("Evento sem titular");
		const event: AuditEvent = open(
			row.payload,
			auditContext(row.tenant, row.ownerId),
		);
		if (
			event.ownerId !== row.ownerId ||
			!event.envio?.id ||
			(row.trackingBox && event.mailboxId !== row.trackingBox)
		)
			throw Error("Registro de envio incompatível");
		return { event, send: event.envio };
	}
	function write(tx: Transaction, row: Row, event: AuditEvent) {
		return tx
			.update(audit)
			.set({
				payload: seal(event, auditContext(row.tenant, event.ownerId)),
			})
			.where(eq(audit.seq, row.seq));
	}
	async function recordSubmission(
		tenant: string,
		ownerId: string,
		seq: number,
		id: string,
		result: "accepted" | "rejected" | SentCopy,
		at?: string,
	) {
		await db.transaction(async (tx) => {
			const [row] = await tx
				.select()
				.from(audit)
				.where(
					and(
						eq(audit.tenant, tenant),
						eq(audit.ownerId, ownerId),
						eq(audit.seq, seq),
					),
				)
				.for("update");
			const { event, send } = unpack(row);
			if (
				send.id !== id ||
				send.smtpRejected ||
				(event.ok && result === "rejected")
			)
				throw Error("Envio incompatível");
			event.ok = result !== "rejected";
			if (at) event.quando = at;
			if (result === "rejected") {
				send.smtpRejected = true;
				delete send.pixelDigest;
				send.events = [];
				await tx
					.update(audit)
					.set({ openDigest: null })
					.where(eq(audit.seq, row.seq));
			} else if (result !== "accepted") {
				send.sentCopy = result;
				send.sentCopyAt = new Date().toISOString();
			}
			await write(tx, row, event);
		});
	}
	async function recordOpen(token: string) {
		const digest = hash(token);
		await db.transaction(async (tx) => {
			const [row] = await tx
				.select()
				.from(audit)
				.where(eq(audit.openDigest, digest))
				.for("update");
			if (!row?.trackingBox) return;
			const { event, send } = unpack(row);
			if (!send.openGeneration || send.pixelDigest !== digest) return;
			if (record(send, { type: "opened", at: new Date().toISOString() }))
				await write(tx, row, event);
		});
	}
	async function monitoredBoxes(tenant: string) {
		const rows = await db
			.selectDistinct({ id: audit.trackingBox })
			.from(audit)
			.where(and(eq(audit.tenant, tenant), isNotNull(audit.trackingBox)));
		return new Set(rows.map((r) => r.id));
	}
	async function agentSends(
		tenant: string,
		ownerId: string,
		agentId: string,
		mailboxId: string,
	) {
		const rows = await db
			.select()
			.from(audit)
			.where(
				and(
					eq(audit.tenant, tenant),
					eq(audit.ownerId, ownerId),
					eq(audit.trackingBox, mailboxId),
				),
			)
			.orderBy(desc(audit.seq))
			.limit(sendLimit);
		return sendHistory(
			rows.map((row) => unpack(row).event).filter((e) => e.agentId === agentId),
			true,
		);
	}
	async function applySignals(
		tx: Transaction,
		tenant: string,
		box: Mailbox,
		signals: DeliverySignal[],
	) {
		if (!signals.length) return;
		const ownerId = box.ownerId ?? tenant;
		const rows = await tx
			.select()
			.from(audit)
			.where(
				and(
					eq(audit.tenant, tenant),
					eq(audit.ownerId, ownerId),
					eq(audit.trackingBox, box.id),
				),
			)
			.orderBy(desc(audit.seq))
			.limit(sendLimit)
			.for("update");
		const byId = new Map<string, DeliverySignal[]>();
		for (const s of signals) {
			const id = s.messageId ?? s.envelopeId;
			if (!id || !s.address || !Number.isFinite(Date.parse(s.at))) continue;
			const group = byId.get(id) ?? [];
			group.push(s);
			byId.set(id, group);
		}
		for (const row of rows) {
			const { event, send } = unpack(row);
			if (
				send.smtpRejected ||
				!send.messageId ||
				!send.envelopeId ||
				event.conta !== box.email
			)
				continue;
			const candidates = [
				...(byId.get(send.messageId) ?? []),
				...(byId.get(send.envelopeId) ?? []),
			];
			let changed = false;
			for (const s of candidates) {
				if (
					(s.messageId && s.messageId !== send.messageId) ||
					(s.envelopeId && s.envelopeId !== send.envelopeId) ||
					s.address.toLowerCase() !== send.para.toLowerCase()
				)
					continue;
				if (
					s.type === "displayed" &&
					(!box.trackOpens ||
						!send.openGeneration ||
						send.openGeneration !== box.openGeneration)
				)
					continue;
				if (record(send, s)) changed = true;
			}
			if (changed) await write(tx, row, event);
		}
	}
	return {
		recordSubmission,
		recordOpen,
		monitoredBoxes,
		applySignals,
		agentSends,
	};
}
