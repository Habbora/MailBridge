import { hash } from "../../packages/core/crypto";
import {
	deliveryStatus,
	deliveryTimeline,
} from "../../packages/core/delivery-status";
import type { Agent, Mailbox, SendHistory } from "../../packages/core/models";
import { SearchError } from "../../packages/core/search";
import { foldersFor, permissionsFor } from "./agent-access";

type Filters = {
	id?: string;
	para?: string;
	desde?: string;
	antes?: string;
	replied?: boolean;
	status?: string;
	limite?: number;
	cursor?: string;
};

// Never expose source folders, audit IDs, tracking tokens or IMAP data.
function message(row: SendHistory, state: ReturnType<typeof deliveryStatus>) {
	return {
		id: row.id,
		sentAt: row.quando,
		from: row.conta,
		to: row.para,
		subject: row.assunto,
		mode: row.aprovado ? "approved" : "direct",
		isReply: !!row.resposta,
		...state,
		sentCopy: row.sentCopy,
		trackOpens: !!row.trackOpens,
		timeline: deliveryTimeline(row),
	};
}

export function listSentEmails(
	rows: (SendHistory & { pasta?: string })[],
	box: Mailbox,
	grants: [Agent, Agent, Agent],
	{ id, para, desde, antes, replied, status, limite = 30, cursor }: Filters,
) {
	// A grant can change while the history is read. Intersect its initial,
	// pre-query and post-query permissions before filtering or paginating.
	const access = grants.map((agent) => ({
		permissions: permissionsFor(agent, box.id),
		folders: new Set(foldersFor(agent, box.id)),
	}));
	const visible = rows
		.filter(
			(row) =>
				row.id &&
				row.conta === box.email &&
				access.every(
					({ permissions, folders }) =>
						(row.aprovado ? permissions.enviar : permissions.autoEnviar) &&
						(!row.resposta || !!row.pasta) &&
						(!row.pasta || folders.has(row.pasta)),
				),
		)
		.sort((a, b) => Date.parse(b.quando) - Date.parse(a.quando));
	const to = para?.toLowerCase();
	const start = desde ? Date.parse(desde) : -Infinity;
	const end = antes ? Date.parse(antes) : Infinity;
	if (Number.isNaN(start) || Number.isNaN(end))
		throw new SearchError("Use AAAA-MM-DD ou data e hora ISO com fuso.");
	// Anchor to a submission instead of a page offset. Newer mail and status
	// changes between calls cannot shift the start of the next page.
	const position = (anchor: string | undefined) =>
		hash(
			JSON.stringify([
				grants[0].id,
				box.id,
				id,
				to,
				desde,
				antes,
				replied,
				status,
				anchor,
			]),
		);
	let offset = 0;
	if (cursor) {
		offset = visible.findIndex((row) => position(row.id) === cursor) + 1;
		if (!offset)
			throw new SearchError(
				"Cursor de envios inválido. Reinicie a consulta com os mesmos filtros.",
			);
	}
	const messages: ReturnType<typeof message>[] = [];
	let nextCursor: string | null = null;
	for (const row of visible.slice(offset)) {
		const time = Date.parse(row.quando);
		if (
			!Number.isFinite(time) ||
			time < start ||
			time >= end ||
			(id && row.id !== id) ||
			(to && row.para?.toLowerCase() !== to)
		)
			continue;
		const state = deliveryStatus(row);
		if (replied !== undefined && replied !== state.replied) continue;
		if (status === "opened") {
			if (!state.openSignal) continue;
		} else if (status === "replied") {
			if (!state.replied) continue;
		} else if (status && status !== state.status) continue;
		if (messages.length === limite) {
			nextCursor = position(messages[limite - 1].id);
			break;
		}
		messages.push(message(row, state));
	}
	return { account: box.id, messages, nextCursor };
}
