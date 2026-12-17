import type { AlertSettings, MailAlert } from "./models";
import { address } from "./message";
const normalize = (s: string) =>
	s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
function matches(settings: AlertSettings, msg: MailAlert) {
	if (settings.desde && msg.recebido.slice(0, 10) < settings.desde)
		return false;
	if (
		settings.remetentes.length &&
		!settings.remetentes.some((email) =>
			msg.de.some((from) => from.toLowerCase() === email.toLowerCase()),
		)
	)
		return false;
	return (
		!settings.assuntos.length ||
		settings.assuntos.some((term) =>
			normalize(msg.assunto).includes(normalize(term)),
		)
	);
}
export async function scanInbox(
	client,
	status: { uidValidity: string; uidNext: number; total: number },
	conta: string,
	settings: AlertSettings,
) {
	const { uidValidity, uidNext } = status;
	const end = uidNext - 1;
	if (
		!/^[1-9]\d*$/.test(uidValidity) ||
		!Number.isSafeInteger(end) ||
		end < 0 ||
		end > 4294967295
	)
		throw Error("Referência IMAP inválida");
	const alerts: MailAlert[] = [];
	const previous = settings.cursor;
	const result = (uid: number) => ({
		...status,
		cursor: { uidValidity, uid },
		alerts,
	});
	if (!previous || previous.uidValidity !== uidValidity) return result(end);
	if (previous.uid >= end) return result(previous.uid);
	const ids = await client.search(
		{ uid: previous.uid + 1 + ":" + end },
		{ uid: true },
	);
	if (!Array.isArray(ids)) throw Error("Pesquisa IMAP incompleta");
	const pending = [...new Set<number>(ids)]
		.filter((id) => id > previous.uid && id <= end)
		.sort((a, b) => a - b);
	const batch = pending.slice(0, 250);
	for (let i = 0; i < batch.length; i += 50) {
		const group = batch.slice(i, i + 50);
		const rows = await client.fetchAll(
			group.join(","),
			{ envelope: true, internalDate: true },
			{ uid: true },
		);
		const byUid = new Map<number, any>(rows.map((r) => [r.uid, r]));
		for (const uid of group) {
			const row = byUid.get(uid);
			if (!row?.envelope || !row.internalDate)
				throw Error("Lote IMAP incompleto");
			const msg: MailAlert = {
				conta,
				uidValidity,
				uid,
				de: address(row.envelope.from).map((s) => s.slice(0, 320)),
				assunto: row.envelope.subject ?? "",
				recebido: new Date(row.internalDate).toISOString(),
			};
			if (matches(settings, msg))
				alerts.push({ ...msg, assunto: msg.assunto.slice(0, 300) });
		}
	}
	return result(pending.length > batch.length ? batch[batch.length - 1] : end);
}
