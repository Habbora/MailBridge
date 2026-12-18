import type { FetchMessageObject, ImapFlow } from "imapflow";
import { z } from "zod";
import { hash } from "./crypto";
import { address } from "./message";
import { isoTime } from "./tools";

// Somente mensagens fixas desta classe podem ser apresentadas ao agente.
export class SearchError extends Error {}

type Folder = { conta?: string; pasta: string; uidValidity: string };
type Filters = {
	de?: string;
	assunto?: string;
	texto?: string;
	desde?: string;
	antes?: string;
	naoLidas?: boolean;
	uid?: number;
	aposUid?: number;
	uidValidity?: string;
	cursor?: string;
	limite?: number;
};

export function envelope(row: FetchMessageObject, folder: Folder) {
	return {
		...folder,
		uid: row.uid,
		recebido: row.internalDate,
		de: address(row.envelope?.from),
		assunto: row.envelope?.subject?.slice(0, 200),
	};
}

// SINCE/BEFORE comparam dias sem compensar o fuso de INTERNALDATE. Para
// instantes, inclua os dias vizinhos e confira o horário depois do FETCH.
function boundary(value: string | undefined, before: boolean) {
	if (value === undefined) return {};
	if (z.iso.date().safeParse(value).success) return { day: new Date(value) };
	const time = Date.parse(value);
	if (!isoTime.safeParse(value).success || !Number.isFinite(time))
		throw new SearchError("Use AAAA-MM-DD ou data e hora ISO com fuso.");
	const day = new Date(time);
	day.setUTCHours(0, 0, 0, 0);
	day.setUTCDate(day.getUTCDate() + (before ? 2 : -1));
	return { day, time };
}

const maxUid = 4294967295;
// Keep the IMAP response bounded even when the server has no MESSAGELIMIT.
const maxCandidates = 10_000;
export async function search(
	client: ImapFlow,
	folder: Folder,
	filters: Filters,
) {
	const {
		de,
		assunto,
		texto,
		desde,
		antes,
		naoLidas = false,
		uid,
		aposUid = 0,
		uidValidity,
		cursor,
		limite = 30,
	} = filters;
	if (!Number.isInteger(limite) || limite < 1 || limite > 100)
		throw new SearchError("Use um limite entre 1 e 100.");
	if (
		!Number.isInteger(aposUid) ||
		aposUid < 0 ||
		aposUid > maxUid ||
		(uid !== undefined && (!Number.isInteger(uid) || uid < 1 || uid > maxUid))
	)
		throw new SearchError("UID inválido.");
	if (
		cursor === undefined &&
		(uid !== undefined || aposUid > 0) &&
		!uidValidity
	)
		throw new SearchError(
			"Informe o uidValidity da pasta para pesquisar por UID.",
		);
	if (
		!/^[1-9]\d*$/.test(folder.uidValidity) ||
		(uidValidity !== undefined && uidValidity !== folder.uidValidity)
	)
		throw new SearchError("UIDVALIDITY mudou. Consulte a pasta novamente.");

	// O cursor é um marcador de posição, nunca uma autorização. A conta e
	// a pasta são revalidadas a cada chamada. O tamanho da página pode variar.
	const position = (last: number) =>
		last +
		"." +
		hash(
			JSON.stringify([
				folder.conta,
				folder.pasta,
				folder.uidValidity,
				de,
				assunto,
				texto,
				desde,
				antes,
				naoLidas,
				uid,
				aposUid,
				last,
			]),
		);
	let upper = maxUid;
	if (cursor !== undefined) {
		const last =
			typeof cursor === "string" ? Number(cursor.split(".", 1)[0]) : NaN;
		if (
			!Number.isInteger(last) ||
			last < 1 ||
			last > maxUid ||
			cursor !== position(last)
		)
			throw new SearchError(
				"Cursor inválido ou UIDVALIDITY alterado. Reinicie a busca na mesma conta e pasta com os mesmos filtros.",
			);
		upper = last - 1;
	}
	const start = boundary(desde, false);
	const end = boundary(antes, true);
	const timed = start.time !== undefined || end.time !== undefined;
	if (
		aposUid >= upper ||
		(uid !== undefined && (uid <= aposUid || uid > upper))
	)
		return { encontradas: 0, mensagens: [], proximoCursor: null };

	// MESSAGELIMIT (RFC 9738) pode truncar SEARCH e FETCH silenciosamente.
	// Restrinja a janela de UIDs e permita continuar mesmo se houver lacunas.
	let lower = aposUid + 1;
	const window = client.messageLimit
		? Math.min(client.messageLimit, maxCandidates)
		: client.mailbox && client.mailbox.exists > maxCandidates
			? maxCandidates
			: undefined;
	if (uid === undefined && window) {
		const next = client.mailbox && client.mailbox.uidNext;
		if (!next) throw Error("UIDNEXT ausente");
		upper = Math.min(upper, next - 1);
		if (upper < lower)
			return { encontradas: 0, mensagens: [], proximoCursor: null };
		lower = Math.max(lower, upper - window + 1);
	}
	const limited = lower > aposUid + 1;
	const range =
		uid !== undefined
			? String(uid)
			: aposUid || cursor || window
				? `${lower}:${upper}`
				: undefined;
	const results = await client
		.search(
			{
				all: true,
				...(range && { uid: range }),
				...(de && { from: de }),
				...(assunto && { subject: assunto }),
				...(texto && { body: texto }),
				...(start.day && { since: start.day }),
				...(end.day && { before: end.day }),
				...(naoLidas && { seen: false }),
			},
			{ uid: true, strict: true },
		)
		.catch(() => false);
	if (!Array.isArray(results))
		throw new SearchError(
			"Busca IMAP incompleta. Repita a mesma página antes de avançar o UID.",
		);
	// Um filtro por horário pode descartar todos os candidatos. Limite o
	// trabalho por chamada e avance pelo último UID examinado, mesmo nesse caso.
	const budget = timed ? 100 : limite;
	// O ImapFlow já ordena os UIDs. Evite duplicar uma lista potencialmente
	// muito grande para buscar apenas uma página.
	if (results.some((id, i) => id < results[i - 1]))
		results.sort((a, b) => a - b);
	const ids: number[] = [];
	let total = 0;
	for (let i = results.length - 1; i >= 0; i--) {
		const n = results[i];
		if (
			!Number.isInteger(n) ||
			n < lower ||
			n > upper ||
			n === results[i + 1] ||
			(uid !== undefined && n !== uid)
		)
			continue;
		total++;
		if (ids.length < budget) ids.push(n);
	}
	const mensagens: ReturnType<typeof envelope>[] = [];
	let checked = 0;
	while (checked < ids.length && mensagens.length < limite) {
		const batch = ids.slice(checked, checked + Math.max(limite, 30));
		const rows = await client.fetchAll(
			[...batch].reverse().join(","),
			{ envelope: true, internalDate: true },
			{ uid: true },
		);
		const byUid = new Map(rows.map((row) => [row.uid, row]));
		for (const id of batch) {
			checked++;
			const row = byUid.get(id);
			// A missing row may be an expunge or an incomplete FETCH. A retry
			// runs SEARCH again, without skipping any still-present UID.
			if (!row)
				throw new SearchError(
					"Lote IMAP incompleto. Repita a mesma página antes de avançar o UID.",
				);
			if (timed) {
				const time = new Date(row.internalDate ?? "").getTime();
				if (!Number.isFinite(time)) throw Error("INTERNALDATE inválida");
				if (
					(start.time !== undefined && time < start.time) ||
					(end.time !== undefined && time >= end.time)
				)
					continue;
			}
			mensagens.push(envelope(row, folder));
			if (mensagens.length === limite) break;
		}
	}
	const proximoCursor =
		checked < total
			? position(ids[checked - 1])
			: limited
				? position(lower)
				: null;
	return {
		...(!timed && !limited
			? { encontradas: total }
			: !proximoCursor
				? { encontradas: mensagens.length }
				: {}),
		mensagens,
		proximoCursor,
	};
}
