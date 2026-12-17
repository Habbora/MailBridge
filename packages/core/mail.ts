import { ImapFlow } from "imapflow";
import { scanInbox } from "./alerts";
import { attachments, readText, address } from "./message";
export async function consultar(
	{ host, email, senha, access_token }: any,
	op,
	args,
) {
	const client = new ImapFlow({
		host,
		port: 993,
		secure: true,
		tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
		auth: access_token
			? { user: email, accessToken: access_token }
			: { user: email, pass: senha },
		logger: false,
		disableAutoIdle: true,
		connectionTimeout: 15000,
		greetingTimeout: 15000,
		socketTimeout: 30000,
	});
	client.on("error", () => {});
	try {
		return await lerCaixa(client, op, args);
	} finally {
		client.close();
	}
}

const CAP = 16384;
const endereco = (items) =>
	(items ?? [])
		.slice(0, 3)
		.map((x) => x.address)
		.filter(Boolean);
function parteTexto(node) {
	if (
		!node ||
		node.disposition === "attachment" ||
		node.dispositionParameters?.filename ||
		node.parameters?.name
	)
		return null;
	if (node.type?.toLowerCase() === "text/plain") return node;
	if (!node.type?.toLowerCase().startsWith("multipart/")) return null;
	for (const child of node.childNodes ?? []) {
		const found = parteTexto(child);
		if (found) return found;
	}
	return null;
}
export async function lerCaixa(client, action, args: any[] = []) {
	const allowed = [
		"status",
		"monitor",
		"listar",
		"ler",
		"buscar",
		"anexos",
		"baixar",
		"resposta",
	];
	if (!allowed.includes(action)) throw Error("comando inválido");
	if (
		["ler", "anexos", "baixar", "resposta"].includes(action) &&
		(args.length < 2 ||
			args.slice(0, 2).some((x) => !/^[1-9][0-9]{0,19}$/.test(x)) ||
			Number(args[1]) > 4294967295)
	)
		throw Error("use ler UIDVALIDITY UID");
	await client.connect();
	try {
		const lock = await client.getMailboxLock("INBOX", { readOnly: true });
		try {
			if (!client.mailbox?.readOnly)
				throw Error("abertura somente leitura não confirmada");
			const box = client.mailbox;
			const status = {
				total: box.exists,
				uidValidity: String(box.uidValidity),
				uidNext: Number(box.uidNext),
			};
			if (action === "status") return status;
			if (action === "monitor")
				return await scanInbox(client, status, args[0], args[1]);
			if (action === "buscar") {
				const { de, assunto, texto, desde, antes, naoLidas } = args[0];
				const ids = await client.search(
					{
						...(de && { from: de }),
						...(assunto && { subject: assunto }),
						...(texto && { body: texto }),
						...(desde && { since: new Date(desde) }),
						...(antes && { before: new Date(antes) }),
						...(naoLidas && { seen: false }),
						all: true,
					},
					{ uid: true },
				);
				const rows = ids?.length
					? await client.fetchAll(
							ids.slice(-30).join(","),
							{ envelope: true, internalDate: true },
							{ uid: true },
						)
					: [];
				return {
					...status,
					encontradas: ids.length || 0,
					mensagens: rows.reverse().map((m) => ({
						uid: m.uid,
						recebido: m.internalDate,
						de: address(m.envelope?.from),
						assunto: m.envelope?.subject?.slice(0, 200),
					})),
				};
			}
			if (action === "listar") {
				if (!box.exists) return { ...status, mensagens: [] };
				const rows = await client.fetchAll(
					`${Math.max(1, box.exists - 9)}:${box.exists}`,
					{ envelope: true, internalDate: true },
				);
				return {
					...status,
					mensagens: rows.reverse().map((m) => ({
						uid: m.uid,
						recebido: m.internalDate,
						de: address(m.envelope?.from),
						assunto: m.envelope?.subject?.slice(0, 200),
					})),
				};
			}
			if (args[0] !== status.uidValidity)
				throw Error("UIDVALIDITY mudou; execute listar de novo");
			const msg = await client.fetchOne(
				Number(args[1]),
				{ envelope: true, bodyStructure: true },
				{ uid: true },
			);
			if (!msg || msg.uid !== Number(args[1]))
				throw Error("mensagem não encontrada");
			if (action === "resposta") {
				const e = msg.envelope;
				return {
					para: (e.replyTo?.[0] ?? e.from?.[0])?.address,
					assunto: "Re: " + (e.subject ?? "").slice(0, 190),
					referencia: e.messageId,
				};
			}
			if (action === "anexos" || action === "baixar")
				return await attachments(client, msg, action, args[2]);
			return await readText(client, msg);
		} finally {
			lock.release();
		}
	} finally {
		try {
			await client.logout();
		} catch {
			client.close();
		}
	}
}
