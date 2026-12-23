import type {
	FetchQueryObject,
	ImapFlow,
	MessageStructureObject,
} from "imapflow";
import addressParser from "nodemailer/lib/addressparser";
import type { DeliverySignal } from "./models";

type Cursor = { uidValidity: string; uid: number };
type Fields = Map<string, string>;
const maxPart = 32 * 1024;
const automatic = [
	"List-Id",
	"List-Post",
	"List-Unsubscribe",
	"X-Autoreply",
	"X-Autorespond",
	"X-Autoresponder",
	"X-Auto-Response-Suppress",
	"X-Failed-Recipients",
];
const headers = [
	"Content-Type",
	"From",
	"In-Reply-To",
	"References",
	"Return-Path",
	"Auto-Submitted",
	"Precedence",
	...automatic,
];

// Only the first header block is meaningful. Never interpret diagnostic text,
// quoted replies or the attached message body as fields of the report.
function fields(block: string): Fields {
	const map = new Map<string, string>();
	for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
		if (!line) break;
		const colon = line.indexOf(":");
		if (colon <= 0) continue;
		const key = line.slice(0, colon).toLowerCase();
		map.set(key, map.has(key) ? "" : line.slice(colon + 1).trim());
	}
	return map;
}

function messageId(value?: string) {
	if (value && /^<[^<>\s@]{1,255}@[^<>\s@]{1,255}>$/.test(value)) return value;
}
function email(value?: string) {
	if (value && value.length <= 320 && /^[^\s<>;,@]+@[^\s<>;,@]+$/.test(value))
		return value;
}

function reply(h: Fields, at: string): DeliverySignal[] {
	if (
		automatic.some((name) => h.has(name.toLowerCase())) ||
		!/^no(?:[ \t]*;|$)/i.test(h.get("auto-submitted") ?? "no") ||
		/^(?:list|bulk|junk|auto[-_]?reply)\b/i.test(h.get("precedence") ?? "") ||
		h.get("return-path") === "<>"
	)
		return [];
	const refs = h.get("in-reply-to") ?? h.get("references");
	const id = messageId(refs?.match(/<[^<>\s]+>/g)?.at(-1));
	const from = h.get("from");
	if (!id || !from || from.length > 1024) return [];
	const senders = addressParser(from);
	const address = senders.length === 1 && email(senders[0].address);
	if (
		!address ||
		/^(?:mailer-daemon|postmaster|no-?reply)(?:\+[^@]*)?@/i.test(address)
	)
		return [];
	return [{ type: "replied", at, messageId: id, address }];
}

function recipient(h: Fields) {
	const value = h.get("original-recipient") ?? h.get("final-recipient");
	const match = value?.match(/^(?:rfc822|utf-8)\s*;\s*(.+)$/i);
	if (!match) return;
	return email(match[1].replace(/^<([^<>]+)>$/, "$1"));
}

function disposition(text: string, at: string): DeliverySignal[] {
	const h = fields(text);
	const id = messageId(h.get("original-message-id"));
	const address = recipient(h);
	if (
		!id ||
		!address ||
		!/^(?:manual|automatic)-action\/mdn-sent-(?:manually|automatically)\s*;\s*displayed(?:\s*\/[\w,-]+)?$/i.test(
			h.get("disposition") ?? "",
		)
	)
		return [];
	return [{ type: "displayed", at, messageId: id, address }];
}

function delivery(text: string, at: string, id?: string): DeliverySignal[] {
	const [summary, ...recipients] = text.split(/\r?\n\r?\n/);
	const envelope = fields(summary).get("original-envelope-id");
	const envelopeId =
		envelope && /^[!-~]{1,100}$/.test(envelope) ? envelope : undefined;
	if (!id && !envelopeId) return [];
	const result: DeliverySignal[] = [];
	for (const block of recipients) {
		const h = fields(block);
		const address = recipient(h);
		const type = h.get("action")?.toLowerCase();
		if (
			!address ||
			(type !== "failed" && type !== "delivered" && type !== "delayed")
		)
			continue;
		result.push({
			type,
			at,
			address,
			...(id && { messageId: id }),
			...(envelopeId && { envelopeId }),
		});
	}
	return result;
}

async function fetchRows(
	client: ImapFlow,
	ids: number[],
	query: FetchQueryObject,
) {
	if (!ids.length) return [];
	const rows = await client
		.fetchAll(ids.join(","), query, { uid: true })
		.catch(() => {
			throw Error("Lote IMAP incompleto");
		});
	const byId = new Map(rows.map((row) => [row.uid, row]));
	return ids.map((uid) => {
		const row = byId.get(uid);
		if (!row) throw Error("Lote IMAP incompleto");
		return row;
	});
}

// RFC 6522: the second part is machine-readable. The optional third
// part is either just the original headers or an encapsulated message.
function reportParts(root?: MessageStructureObject) {
	if (root?.type.toLowerCase() !== "multipart/report") return;
	const [, machine, original] = root.childNodes ?? [];
	if (machine?.part !== "2" || (machine.size ?? 0) > maxPart) return;
	const kind = machine.type.toLowerCase();
	if (
		!/^message\/(?:global-)?(?:delivery-status|disposition-notification)$/.test(
			kind,
		)
	)
		return;
	const declared = root.parameters?.["report-type"]?.toLowerCase();
	if (declared && kind !== "message/" + declared) return;
	const mdn = kind.endsWith("disposition-notification");
	let third = "";
	let id: string | undefined;
	if (!mdn && original?.part === "3") {
		switch (original.type.toLowerCase()) {
			case "message/global":
			case "message/rfc822":
				id = messageId(original.envelope?.messageId);
				if (!id) third = "3.header";
				break;
			case "text/rfc822-headers":
			case "message/global-headers":
				if ((original.size ?? 0) <= maxPart) third = "3";
		}
	}
	return {
		encoding: machine.encoding,
		thirdEncoding: third === "3" ? original?.encoding : undefined,
		mdn,
		third,
		id,
	};
}

function decode(raw?: Buffer, encoding?: string) {
	if (!raw) throw Error("Parte IMAP incompleta");
	if (raw.length > maxPart) return "";
	switch (encoding?.toLowerCase()) {
		case "base64":
			return Buffer.from(raw.toString("ascii"), "base64").toString();
		case "quoted-printable":
			return Buffer.from(
				raw
					.toString("latin1")
					.replace(/=\r?\n/g, "")
					.replace(/=([\da-f]{2})/gi, (_, hex) =>
						String.fromCharCode(parseInt(hex, 16)),
					),
				"latin1",
			).toString();
		default:
			return raw.toString();
	}
}

async function reports(
	client: ImapFlow,
	dates: Map<number, string>,
	signals: Map<number, DeliverySignal[]>,
) {
	const rows = await fetchRows(client, [...dates.keys()], {
		bodyStructure: true,
	});
	const plans = new Map<number, ReturnType<typeof reportParts>>();
	const groups = new Map<string, number[]>();
	for (const { uid, bodyStructure } of rows) {
		const plan = reportParts(bodyStructure);
		if (!plan) continue;
		plans.set(uid, plan);
		const group = groups.get(plan.third) ?? [];
		group.push(uid);
		groups.set(plan.third, group);
	}
	for (const [third, ids] of groups) {
		// Fixed BODY.PEEK selectors. Never fetch the human-readable first part,
		// an entire returned message, or a section supplied by the sender.
		const bodyParts = (third ? ["2", third] : ["2"]).map((key) => ({
			key,
			start: 0,
			maxLength: maxPart + 1,
		}));
		for (const { uid, bodyParts: parts } of await fetchRows(client, ids, {
			bodyParts,
		})) {
			const plan = plans.get(uid);
			const at = dates.get(uid);
			if (!plan || !at) throw Error("Lote IMAP incompleto");
			const { encoding, thirdEncoding, mdn, id } = plan;
			const text = decode(parts?.get("2"), encoding);
			if (mdn) {
				signals.set(uid, disposition(text, at));
				continue;
			}
			const originalId = third
				? messageId(
						fields(decode(parts?.get(third), thirdEncoding)).get("message-id"),
					)
				: id;
			signals.set(uid, delivery(text, at, originalId));
		}
	}
}

export async function scanDelivery(
	client: ImapFlow,
	status: { uidValidity: string; uidNext: number; total: number },
	cursor?: Cursor,
) {
	const { uidValidity, uidNext, total } = status;
	const end = uidNext - 1;
	const box = client.mailbox || undefined;
	if (
		!box?.readOnly ||
		(box.path !== undefined && box.path !== "INBOX") ||
		(box.uidValidity !== undefined &&
			String(box.uidValidity) !== uidValidity) ||
		!/^[1-9]\d*$/.test(uidValidity) ||
		!Number.isSafeInteger(end) ||
		end < 0 ||
		end > 4294967295
	)
		throw Error("Referência IMAP inválida");
	const signals: DeliverySignal[] = [];
	const result = (uid: number) => ({ cursor: { uidValidity, uid }, signals });
	const start =
		cursor?.uidValidity === uidValidity &&
		Number.isSafeInteger(cursor.uid) &&
		cursor.uid >= 0 &&
		cursor.uid <= end
			? cursor.uid + 1
			: Math.max(1, end - 249);
	if (total === 0 || start > end) return result(end);
	const limit = Math.min(client.messageLimit || 10_000, 10_000);
	const upper = Math.min(end, start + limit - 1);
	const ids = await client
		.search({ uid: start + ":" + upper }, { uid: true, strict: true })
		.catch(() => false);
	if (!Array.isArray(ids)) throw Error("Pesquisa IMAP incompleta");
	const pending = [...new Set(ids)]
		.filter((uid) => Number.isInteger(uid) && uid >= start && uid <= upper)
		.sort((a, b) => a - b);
	const batch = pending.slice(0, 250);
	const size = Math.min(50, limit);
	for (let i = 0; i < batch.length; i += size) {
		const group = batch.slice(i, i + size);
		const rows = await fetchRows(client, group, {
			headers,
			internalDate: true,
		});
		const dates = new Map<number, string>();
		const byUid = new Map<number, DeliverySignal[]>();
		for (const { uid, headers: raw, internalDate } of rows) {
			if (!raw || !internalDate) throw Error("Lote IMAP incompleto");
			if (raw.length > maxPart) continue;
			const at = new Date(internalDate).toISOString();
			const h = fields(raw.toString());
			const mime = h.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
			if (mime === "multipart/report") dates.set(uid, at);
			else if (mime !== "" && !mime?.startsWith("message/"))
				byUid.set(uid, reply(h, at));
		}
		await reports(client, dates, byUid);
		for (const uid of group) signals.push(...(byUid.get(uid) ?? []));
	}
	return result(
		batch.length < pending.length ? batch[batch.length - 1] : upper,
	);
}
