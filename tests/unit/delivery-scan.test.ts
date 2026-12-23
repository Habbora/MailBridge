import { expect, test } from "bun:test";
import type {
	FetchQueryObject,
	ImapFlow,
	MessageStructureObject,
} from "imapflow";
import { scanDelivery } from "../../packages/core/delivery-scan";

const at = "2026-08-03T15:04:02.000Z";
const messageId = "<AbC-123@example.org>";
const address = "Financeiro@example.org";
const envelopeId = "MB-1-UuId";
const uidValidity = "42";
const reply =
	'From: "Nome, Teste" <' + address + ">\r\nIn-Reply-To: " + messageId;
const dsn =
	"Reporting-MTA: dns; mx.example.org\r\n\r\nFinal-Recipient: rfc822; " +
	address +
	"\r\nAction: failed";
type Row = {
	headers: string;
	bodyStructure?: MessageStructureObject;
	parts?: Record<string, string>;
};

function report(text: string, original?: MessageStructureObject, mdn = false) {
	const kind = mdn ? "disposition-notification" : "delivery-status";
	return {
		headers:
			reply + "\r\nContent-Type: multipart/report;\r\n report-type=" + kind,
		bodyStructure: {
			type: "multipart/report",
			parameters: { "report-type": kind },
			childNodes: [
				{ type: "text/plain", part: "1" },
				{ type: "message/" + kind, part: "2", size: text.length },
				...(original ? [{ ...original, part: "3" }] : []),
			],
		},
		parts: { "2": text } as Record<string, string>,
	} satisfies Row;
}
function inbox(messages: Row[]) {
	const queries: string[] = [];
	const batches: number[][] = [];
	const parts: [number, string][] = [];
	const status = {
		uidValidity,
		uidNext: messages.length + 1,
		total: messages.length,
	};
	const client = {
		mailbox: { readOnly: true, path: "INBOX", uidValidity: 42n },
		messageLimit: 0,
		async search({ uid }: { uid: string }, options: unknown) {
			expect(options).toEqual({ uid: true, strict: true });
			queries.push(uid);
			const [lo, hi] = uid.split(":").map(Number);
			const ids = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
			return [hi + 1, ...ids.reverse(), lo, lo - 1];
		},
		async fetchAll(range: string, fields: FetchQueryObject, options: unknown) {
			expect(options).toEqual({ uid: true });
			expect(fields.source).toBeUndefined();
			expect(fields.envelope).toBeUndefined();
			const ids = range.split(",").map(Number);
			expect(ids.length).toBeLessThanOrEqual(50);
			if (fields.headers) {
				expect(fields.headers).toContain("In-Reply-To");
				expect(fields.headers).toContain("References");
				expect(fields.headers).not.toContain("Subject");
				expect(fields.internalDate).toBeTrue();
				batches.push(ids);
			}
			return [...ids].reverse().map((uid) => {
				const item = messages[uid - 1];
				if (fields.headers)
					return {
						uid,
						headers: Buffer.from(item.headers),
						internalDate: new Date(at),
					};
				if (fields.bodyStructure)
					return { uid, bodyStructure: item.bodyStructure };
				const bodyParts = new Map<string, Buffer>();
				for (const query of fields.bodyParts ?? []) {
					if (typeof query === "string") throw Error("Parte sem limite");
					expect(query.start).toBe(0);
					expect(query.maxLength).toBeLessThanOrEqual(32 * 1024 + 1);
					parts.push([uid, query.key]);
					const text = item.parts?.[query.key];
					if (text !== undefined)
						bodyParts.set(
							query.key,
							Buffer.from(text).subarray(0, query.maxLength),
						);
				}
				return { uid, bodyParts };
			});
		},
	};
	const scan = (cursor?: { uidValidity: string; uid: number }) =>
		scanDelivery(client as unknown as ImapFlow, status, cursor);
	return { scan, queries, batches, parts, status, client };
}

test("DSN correlaciona destinatários por ENVID e Message-ID, sem ler o original inteiro", async () => {
	const text = [
		"Original-Envelope-Id: " +
			envelopeId +
			"\r\nReporting-MTA: dns; mx.example.org",
		"Original-Recipient: RFC822;\r\n " +
			address +
			"\r\nFinal-Recipient: rfc822; outra@example.org\r\nAction: DELIVERED",
		"Final-Recipient: rfc822; bounce@example.org\r\nAction: failed\r\nDiagnostic-Code: smtp; resposta privada",
		"Final-Recipient: rfc822; delay@example.org\r\nAction: delayed",
		"Final-Recipient: rfc822; outro@example.org\r\nAction: relayed",
		"Final-Recipient: rfc822; outro@example.org\r\nAction: expanded",
		"Action: failed",
	].join("\r\n\r\n");
	const { scan, parts } = inbox([
		report(text, {
			type: "message/rfc822",
			size: 9_000_000,
			envelope: { messageId },
		}),
		report(text.split("\r\n\r\n").slice(0, 2).join("\r\n\r\n")),
		report(dsn),
	]);
	expect((await scan()).signals).toEqual([
		{ type: "delivered", at, address, messageId, envelopeId },
		{
			type: "failed",
			at,
			address: "bounce@example.org",
			messageId,
			envelopeId,
		},
		{
			type: "delayed",
			at,
			address: "delay@example.org",
			messageId,
			envelopeId,
		},
		{ type: "delivered", at, address, envelopeId },
	]);
	expect(parts.sort(([a], [b]) => a - b)).toEqual([
		[1, "2"],
		[2, "2"],
		[3, "2"],
	]);
});

test("partes de cabeçalhos e recibo de exibição respeitam ordem de UID, mesmo com FETCH invertido", async () => {
	const embedded = report(dsn, { type: "message/rfc822" });
	embedded.parts["3.header"] = "Message-ID: " + messageId;
	const returned = report(dsn, {
		type: "text/rfc822-headers",
		encoding: "base64",
	});
	returned.parts["3"] = Buffer.from("Message-ID: " + messageId).toString(
		"base64",
	);
	const mdn = [
		"Final-Recipient: rfc822; " + address,
		"Original-Message-ID: " + messageId,
		"Disposition: manual-action/MDN-sent-manually;\r\n displayed",
	].join("\r\n");
	const { scan, parts } = inbox([
		embedded,
		{ headers: reply },
		report(mdn, undefined, true),
		returned,
		report(mdn.replace("displayed", "processed"), undefined, true),
		report(mdn.replace("displayed", "deleted"), undefined, true),
	]);
	expect((await scan()).signals).toEqual(
		(["failed", "replied", "displayed", "failed"] as const).map((type) => ({
			type,
			address,
			at,
			messageId,
		})),
	);
	expect(parts.filter(([, key]) => key !== "2")).toEqual([
		[1, "3.header"],
		[4, "3"],
	]);
});

test("respostas usam In-Reply-To ou último References, ignoram automações e listas", async () => {
	const refs = "\r\nReferences: <old@example.org>\r\n <last@example.org>";
	const { scan, parts } = inbox([
		{ headers: reply + refs + "\r\nAuto-Submitted: no" },
		{ headers: "From: " + address + refs },
		...[
			"Auto-Submitted: auto-replied",
			"Auto-Submitted: auto-generated",
			"Precedence: bulk",
			"List-Id: noticias",
			"X-Autorespond: true",
			"Return-Path: <>",
			"Content-Type: message/delivery-status",
		].map((header) => ({ headers: reply + "\r\n" + header })),
		{ headers: "From: " + address + "\r\nSubject: Re: " + messageId },
		{ headers: reply.replace(address, "mailer-daemon@example.org") },
		{ headers: reply.replace(address, "a@example.org>, <b@example.org") },
	]);
	expect((await scan()).signals).toEqual([
		{ type: "replied", at, address, messageId },
		{ type: "replied", at, address, messageId: "<last@example.org>" },
	]);
	expect(parts).toEqual([]);
});

test("relatórios inválidos, partes enormes e anexos arbitrários não são lidos como devoluções", async () => {
	const oversized = report(dsn.repeat(1024));
	const invalid = report(dsn);
	invalid.bodyStructure.childNodes[1].type = "text/plain";
	const other = report(dsn, { type: "application/pdf", size: 700 });
	const { scan, parts } = inbox([oversized, invalid, other]);
	expect((await scan()).signals).toEqual([]);
	expect(parts).toEqual([[3, "2"]]);
});

test("cursor inicial recente, reset de UIDVALIDITY e paginação não perdem nem repetem UIDs", async () => {
	const { scan, batches, queries, client } = inbox(
		Array.from({ length: 320 }, () => ({ headers: reply })),
	);
	const recent = await scan();
	expect(recent.cursor).toEqual({ uidValidity, uid: 320 });
	expect(recent.signals).toHaveLength(250);
	expect(batches).toHaveLength(5);
	expect((await scan(recent.cursor)).signals).toEqual([]);
	expect((await scan({ uidValidity: "1", uid: 318 })).signals).toHaveLength(
		250,
	);
	const next = await scan({ uidValidity, uid: 3 });
	expect(next.cursor.uid).toBe(253);
	expect((await scan(next.cursor)).signals).toHaveLength(67);
	client.messageLimit = 10;
	expect((await scan({ uidValidity, uid: 300 })).cursor.uid).toBe(310);
	expect(queries).toEqual(["71:320", "71:320", "4:320", "254:320", "301:310"]);
});

test("falhas de leitura não avançam o cursor, nem expõem dados do relatório", async () => {
	const message = report(dsn, { type: "text/rfc822-headers" });
	const { scan, client, queries } = inbox([message]);
	const cursor = { uidValidity, uid: 0 };
	client.mailbox.readOnly = false;
	await expect(scan(cursor)).rejects.toThrow("Referência");
	client.mailbox.readOnly = true;
	client.mailbox.path = "Sent";
	await expect(scan(cursor)).rejects.toThrow("Referência");
	client.mailbox.path = "INBOX";
	await expect(scan(cursor)).rejects.toThrow("Parte IMAP incompleta");
	message.parts["3"] = "Message-ID: " + messageId;
	expect((await scan(cursor)).signals).toHaveLength(1);
	client.fetchAll = async () => [];
	await expect(scan(cursor)).rejects.toThrow("Lote IMAP incompleto");
	expect(queries).toEqual(["1:1", "1:1", "1:1"]);
});

test("caixa vazia e falhas parciais de pesquisa mantêm cursor seguro", async () => {
	const empty = inbox([]);
	expect(await empty.scan()).toEqual({
		cursor: { uidValidity, uid: 0 },
		signals: [],
	});
	expect(empty.queries).toEqual([]);
	const { client, scan } = inbox([{ headers: reply }]);
	client.search = async () => {
		throw Error("informação privada");
	};
	await expect(scan()).rejects.toThrow(/^Pesquisa IMAP incompleta$/);
	client.search = async () => [1];
	client.fetchAll = async () => {
		throw Error("dados do servidor");
	};
	await expect(scan()).rejects.toThrow(/^Lote IMAP incompleto$/);
});
