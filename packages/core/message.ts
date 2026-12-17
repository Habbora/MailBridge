const CAP = 16384;
export const address = (items) =>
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
export async function attachments(client, msg, action: string, part?: string) {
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
	const arquivo = arquivos.find((a) => a.parte === part);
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
export async function readText(client, msg) {
	const part = parteTexto(msg.bodyStructure);
	const base = {
		uid: msg.uid,
		de: address(msg.envelope?.from),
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
}
