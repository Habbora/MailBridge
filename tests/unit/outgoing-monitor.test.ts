import { expect, test } from "bun:test";
import type { FetchQueryObject } from "imapflow";
import { submit } from "../../apps/api/submission";
import { controle } from "../../packages/core/control";
import { hash, token } from "../../packages/core/crypto";
import { deliveryStatus } from "../../packages/core/delivery-status";
import { lerCaixa } from "../../packages/core/mail";
import type {
	DeliveryEvent,
	DeliveryHeaders,
	Mailbox,
} from "../../packages/core/models";
import { fixture } from "../fixture";

const recipient = "cliente@example.org";
type Row = {
	headers: string;
	subject?: string;
	report?: string;
	messageId?: string;
	disposition?: boolean;
};

function dsn(
	action: "delayed" | "delivered" | "failed",
	{ messageId, envelopeId }: Partial<DeliveryHeaders>,
	to = recipient,
): Row {
	return {
		headers: "Content-Type: multipart/report; report-type=delivery-status",
		messageId,
		report: [
			"Reporting-MTA: dns; mx.example.org",
			...(envelopeId ? ["Original-Envelope-Id: " + envelopeId] : []),
			"",
			"Final-Recipient: rfc822; " + to,
			"Action: " + action,
			"Diagnostic-Code: smtp; diagnóstico privado",
		].join("\r\n"),
	};
}

function mdn({ messageId }: DeliveryHeaders, to = recipient): Row {
	return {
		headers:
			"Content-Type: multipart/report; report-type=disposition-notification",
		disposition: true,
		report: [
			"Original-Message-ID: " + messageId,
			"Final-Recipient: rfc822; " + to,
			"Disposition: manual-action/MDN-sent-manually; displayed",
		].join("\r\n"),
	};
}

function reply({ messageId }: DeliveryHeaders, from = recipient): Row {
	return { headers: "From: " + from + "\r\nIn-Reply-To: " + messageId };
}

function inbox() {
	const rows: Row[] = [];
	const deliveryRanges: string[] = [];
	const start = Date.now() + 60_000;
	const date = (uid: number) => new Date(start + uid * 1000).toISOString();
	return {
		rows,
		deliveryRanges,
		date,
		incomplete: false,
		validity: 15n,
		get mailbox() {
			return {
				path: "INBOX",
				readOnly: true,
				uidValidity: this.validity,
				uidNext: rows.length + 1,
				exists: rows.length,
			};
		},
		async connect() {},
		async logout() {},
		async getMailboxLock(path: string, options: object) {
			expect(path).toBe("INBOX");
			expect(options).toEqual({ readOnly: true });
			return { release() {} };
		},
		async search({ uid }: { uid: string }, options: { strict?: boolean }) {
			if (options.strict) deliveryRanges.push(uid);
			const [lo, hi] = uid.split(":").map(Number);
			return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
		},
		async fetchAll(range: string, query: FetchQueryObject) {
			return range
				.split(",")
				.map(Number)
				.map((uid) => {
					const row = rows[uid - 1];
					const internalDate = new Date(date(uid));
					if (query.envelope)
						return {
							uid,
							internalDate,
							envelope: {
								subject: row.subject,
								from: [{ address: recipient }],
							},
						};
					if (query.headers)
						return { uid, internalDate, headers: Buffer.from(row.headers) };
					if (query.bodyStructure)
						return {
							uid,
							bodyStructure: {
								type: "multipart/report",
								childNodes: [
									{ part: "1", type: "text/plain" },
									{
										part: "2",
										type: row.disposition
											? "message/disposition-notification"
											: "message/delivery-status",
									},
									...(row.messageId
										? [
												{
													part: "3",
													type: "message/rfc822",
													envelope: { messageId: row.messageId },
												},
											]
										: []),
								],
							},
						};
					const bodyParts = new Map<string, Buffer>();
					if (!this.incomplete && row.report)
						bodyParts.set("2", Buffer.from(row.report));
					return { uid, bodyParts };
				});
		},
	};
}

test("o monitor associa entrega, devolução e resposta à caixa e ao destinatário do envio, sem duplicar avisos", async () => {
	const a = inbox(),
		b = inbox();
	const first: Mailbox = {
		id: crypto.randomUUID(),
		email: "suporte@example.org",
		host: "imap.example.org",
		smtp: "smtp.example.org",
		trackOpens: true,
		openGeneration: crypto.randomUUID(),
		avisos: { assuntos: ["pagamento"], remetentes: [recipient] },
	};
	const second: Mailbox = {
		id: crypto.randomUUID(),
		email: "contato@example.org",
		host: first.host,
		smtp: first.smtp,
	};
	const agent = {
		id: crypto.randomUUID(),
		nome: "Assistente",
		hash: hash(token()),
		contas: [first.id, second.id],
		ler: false,
		enviar: true,
	};
	const s = await fixture((box, op, args) =>
		lerCaixa(box.id === first.id ? a : b, op, args),
	);
	try {
		const tenant = (await s.repo.tenant(s.admin))!.id;
		const ctx = { tenant, repo: s.repo, uso: controle(s.redis, s.key, tenant) };
		await s.repo.change(tenant, (state) => {
			state.contas.push(first, second);
			state.agentes.push(agent);
		});
		const current = async (box: Mailbox) =>
			(await s.repo.read(tenant)).contas.find((item) => item.id === box.id)!;
		const alerts = async () => (await s.repo.alerts(tenant, first.id)).items;
		async function send(box: Mailbox) {
			const id = crypto.randomUUID();
			let delivery: DeliveryHeaders;
			await submit(
				ctx,
				agent,
				box,
				{
					id,
					agente: agent.id,
					conta: box.id,
					para: recipient,
					assunto: "Pedido",
					texto: "Mensagem de teste",
				},
				box,
				async (_, draft) => {
					delivery = draft.delivery!;
					return "saved";
				},
				"SMTP",
				() => {},
			);
			const history = async () =>
				(await s.repo.agentSends(tenant, tenant, agent.id, box.id)).find(
					(m) => m.id === id,
				)!;
			return { ...delivery!, history };
		}

		// Before any send, establish the alert cursor without scanning headers.
		await s.monitor();
		expect((await current(first)).avisos?.cursor?.uid).toBe(0);
		expect((await current(first)).deliveryCursor).toBeUndefined();
		const success = await send(first);
		const bounced = await send(first);
		const untracked = await send(second);
		expect(success.trackOpens).toBeTrue();
		expect(untracked.trackOpens).toBeFalse();

		a.rows.push(
			dsn("delayed", { envelopeId: success.envelopeId }),
			dsn("delayed", { messageId: bounced.messageId }),
			dsn("failed", {
				messageId: success.messageId,
				envelopeId: bounced.envelopeId,
			}),
			dsn("failed", success, "outro@example.org"),
			reply(success, "outro@example.org"),
			mdn(success, "outro@example.org"),
			dsn("failed", untracked),
		);
		b.rows.push(mdn(untracked), reply(untracked), dsn("failed", success));
		// A concurrent status-only check can already have seen these UIDs.
		// It cannot advance the independent first scan for delivery events.
		await s.repo.change(tenant, (state) => {
			const monitor = state.contas.find((c) => c.id === second.id)!.monitor!;
			monitor.total = b.rows.length;
			monitor.uidNext = b.rows.length + 1;
		});
		await s.monitor();
		expect((await success.history()).events).toEqual([
			{ type: "delayed", at: a.date(1) },
		]);
		expect((await bounced.history()).events).toEqual([
			{ type: "delayed", at: a.date(2) },
		]);
		expect((await untracked.history()).events).toEqual([
			{ type: "replied", at: b.date(2) },
		]);
		expect((await current(first)).deliveryCursor).toEqual({
			uidValidity: "15",
			uid: 7,
		});
		expect((await current(second)).deliveryCursor).toEqual({
			uidValidity: "15",
			uid: 3,
		});

		a.rows.push(
			dsn("delivered", success, recipient.toUpperCase()),
			dsn("failed", bounced),
			mdn(success),
			{ ...reply(success), subject: "Pagamento recebido" },
		);
		a.incomplete = true;
		await s.monitor();
		const partial = await current(first);
		expect(partial.deliveryCursor?.uid).toBe(7);
		expect(partial.monitor).toMatchObject({ ok: true, deliveryOk: false });
		expect(partial.avisos?.cursor?.uid).toBe(11);
		expect((await alerts()).map((item) => item.uid)).toEqual([11]);
		expect((await success.history()).events).toHaveLength(1);
		a.incomplete = false;
		await s.monitor();
		expect((await current(first)).monitor?.deliveryOk).toBeTrue();
		const events: DeliveryEvent[] = [
			{ type: "delayed", at: a.date(1) },
			{ type: "delivered", at: a.date(8) },
			{ type: "displayed", at: a.date(10) },
			{ type: "replied", at: a.date(11) },
		];
		expect((await success.history()).events).toEqual(events);
		expect(deliveryStatus(await success.history())).toMatchObject({
			status: "delivered",
			openSignal: true,
			replied: true,
		});
		expect((await bounced.history()).events).toEqual([
			{ type: "delayed", at: a.date(2) },
			{ type: "failed", at: a.date(9) },
		]);
		expect((await current(first)).avisos?.cursor?.uid).toBe(11);
		expect((await alerts()).map((item) => item.uid)).toEqual([11]);
		await s.monitor();
		expect(a.deliveryRanges).toEqual(["1:7", "8:11", "8:11"]);
		expect(b.deliveryRanges).toEqual(["1:3"]);

		a.rows.push(mdn(success), reply(success), dsn("delivered", success));
		await s.monitor();
		expect((await current(first)).deliveryCursor?.uid).toBe(14);
		a.validity++;
		await s.monitor();
		expect((await current(first)).deliveryCursor).toEqual({
			uidValidity: "16",
			uid: 14,
		});
		expect((await success.history()).events).toEqual(events);
		expect(await alerts()).toHaveLength(1);
		expect(JSON.stringify(await current(first))).not.toMatch(
			/delivery-status|signals|diagnóstico privado|messageId|envelopeId/,
		);
	} finally {
		await s.stop();
	}
}, 30000);
