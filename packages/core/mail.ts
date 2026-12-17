import { ImapFlow } from "imapflow";
import { z } from "zod";
const id = z.uuid();
export const conta = z.object({
	email: z.email(),
	host: z.hostname().refine((h) => h.includes(".")),
	smtp: z.union([z.hostname(), z.literal("")]).optional(),
	porta: z.coerce
		.number()
		.refine((n) => [465, 587].includes(n))
		.default(587),
	senha: z.string().min(1).max(2048),
});
export const agente = z.object({
	nome: z.string().trim().min(1).max(80),
	contas: z.array(id).min(1),
	ler: z.boolean(),
	anexos: z.boolean().default(false),
	enviar: z.boolean().default(false),
});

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
						de: endereco(m.envelope?.from),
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
						de: endereco(m.envelope?.from),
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
			if (action === "anexos" || action === "baixar") {
				const arquivos: any[] = [];
				function visitar(n) {
					if (!n) return;
					const nome = n.dispositionParameters?.filename || n.parameters?.name;
					if (n.disposition === "attachment" || nome) {
						arquivos.push({
							parte: n.part || "1",
							nome: nome || "anexo",
							tipo: n.type,
							bytesMime: n.size,
						});
					} else n.childNodes?.forEach(visitar);
				}
				visitar(msg.bodyStructure);
				if (action === "anexos") return arquivos;
				const arquivo = arquivos.find((a) => a.parte === args[2]);
				if (!arquivo) throw Error("anexo ausente");
				const max = 2 * 1024 * 1024;
				const { content } = await client.download(msg.uid, arquivo.parte, {
					uid: true,
					maxBytes: max + 1,
					decodeText: false,
				});
				const chunks: Buffer[] = [];
				let size = 0;
				for await (const chunk of content) {
					size += chunk.length;
					if (size > max) throw Error("anexo excede 2 MiB");
					chunks.push(Buffer.from(chunk));
				}
				return { ...arquivo, base64: Buffer.concat(chunks).toString("base64") };
			}
			const part = parteTexto(msg.bodyStructure);
			const base = {
				uid: msg.uid,
				de: endereco(msg.envelope?.from),
				assunto: msg.envelope?.subject?.slice(0, 200),
			};
			if (!part)
				return {
					...base,
					trecho: null,
					motivo:
						"mensagem sem corpo text/plain disponível; HTML e anexos não foram lidos",
				};
			const result = await client.download(msg.uid, part.part || "1", {
				uid: true,
				maxBytes: CAP,
				decodeText: true,
			});
			if (!result.content) return { ...base, trecho: null };
			const chunks: Buffer[] = [];
			let bytes = 0;
			for await (const chunk of result.content) {
				const b = Buffer.from(chunk);
				chunks.push(b.subarray(0, CAP - bytes));
				bytes += Math.min(b.length, CAP - bytes);
				if (bytes === CAP) break;
			}
			return {
				...base,
				trecho: Buffer.concat(chunks).toString("utf8"),
				truncado: bytes === CAP,
			};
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
