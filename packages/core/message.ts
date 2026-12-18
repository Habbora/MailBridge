import type { MessageStructureObject } from "imapflow";

const CAP = 16 * 1024;
// Allow markup and long style sheets before the visible text, still bounded.
const HTML_CAP = 128 * 1024;
export const address = (items) =>
	(items ?? [])
		.slice(0, 3)
		.map((x) => x.address)
		.filter(Boolean);
function parteTexto(
	node: MessageStructureObject | undefined,
	mime: string,
): MessageStructureObject | null {
	if (
		!node ||
		node.disposition?.toLowerCase() === "attachment" ||
		node.dispositionParameters?.filename ||
		node.parameters?.name
	)
		return null;
	if (node.type?.toLowerCase() === mime) return node;
	if (!node.type?.toLowerCase().startsWith("multipart/")) return null;
	for (const child of node.childNodes ?? []) {
		const found = parteTexto(child, mime);
		if (found) return found;
	}
	return null;
}
export async function attachments(
	client,
	msg,
	action: string,
	part?: string,
	temporary = false,
) {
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
	const max = (temporary ? 16 : 2) * 1024 * 1024;
	const { content } = await client.download(msg.uid, arquivo.parte, {
		uid: true,
		maxBytes: max + 1,
		decodeText: false,
	});
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of content) {
		size += chunk.length;
		if (size > max) throw Error("anexo excede limite");
		chunks.push(Buffer.from(chunk));
	}
	if (temporary) return { ...arquivo, content: Buffer.concat(chunks) };
	return { ...arquivo, base64: Buffer.concat(chunks).toString("base64") };
}

function visibleText(html: string) {
	const chunks: string[] = [];
	let hidden = false;
	const line = () => {
		chunks.push("\n");
	};
	// Collect text nodes only. No browser, external requests or URL attributes.
	new HTMLRewriter()
		.on("*", {
			element(el) {
				if (hidden) return;
				if (
					/^(head|title|script|style|template|noscript|iframe|object|svg|canvas)$/.test(
						el.tagName,
					) ||
					el.hasAttribute("hidden") ||
					el.getAttribute("aria-hidden")?.toLowerCase() === "true" ||
					/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(
						el.getAttribute("style") ?? "",
					)
				) {
					if (el.canHaveContent) {
						hidden = true;
						el.onEndTag(() => {
							hidden = false;
						});
					}
					return;
				}
				if (
					/^(br|hr|div|p|h[1-6]|li|tr|td|th|section|article|blockquote|pre)$/.test(
						el.tagName,
					)
				) {
					line();
					if (el.canHaveContent) el.onEndTag(line);
				}
			},
		})
		.onDocument({
			text(chunk) {
				if (!hidden && chunk.text) chunks.push(chunk.text.replace(/\s+/g, " "));
			},
		})
		.transform(html);
	return (
		chunks
			.join("")
			// Decode only single HTML entities, never parse the message as Markdown.
			.replace(
				/&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z0-9]{1,31});/gi,
				(entity) => Bun.markdown.render(entity),
			)
			.split("\n")
			.map((line) => line.trim().replace(/\s+/g, " "))
			.filter(Boolean)
			.join("\n")
	);
}

async function readPart(
	client,
	uid: number,
	part: MessageStructureObject,
	limit: number,
) {
	const result = await client.download(uid, part.part || "1", {
		uid: true,
		maxBytes: limit,
		chunkSize: Math.min(limit, 64 * 1024),
		decodeText: true,
	});
	if (!result.content) return null;
	const chunks: Buffer[] = [];
	let bytes = 0;
	for await (const chunk of result.content) {
		const b = Buffer.from(chunk).subarray(0, limit - bytes);
		chunks.push(b);
		bytes += b.length;
		if (bytes === limit) break;
	}
	// ImapFlow reports UTF-8 after converting a MIME charset.
	let decoder: TextDecoder;
	try {
		decoder = new TextDecoder(
			result.meta?.charset || part.parameters?.charset || "utf-8",
		);
	} catch {
		decoder = new TextDecoder();
	}
	const truncated = bytes === limit;
	return {
		text: decoder.decode(Buffer.concat(chunks), { stream: truncated }),
		truncated,
	};
}

export async function readText(client, msg) {
	const base = {
		uid: msg.uid,
		de: address(msg.envelope?.from),
		assunto: msg.envelope?.subject?.slice(0, 200),
	};
	let truncado = false;
	for (const mime of ["text/plain", "text/html"]) {
		const part = parteTexto(msg.bodyStructure, mime);
		if (!part) continue;
		const html = mime === "text/html";
		const body = await readPart(client, msg.uid, part, html ? HTML_CAP : CAP);
		if (!body) continue;
		truncado = body.truncated;
		let trecho = html ? visibleText(body.text) : body.text;
		if (!trecho.trim()) continue;
		if (Buffer.byteLength(trecho) > CAP) {
			trecho = new TextDecoder().decode(Buffer.from(trecho).subarray(0, CAP), {
				stream: true,
			});
			truncado = true;
		}
		return { ...base, trecho, truncado, ...(html && { formato: mime }) };
	}
	return {
		...base,
		trecho: null,
		truncado,
		motivo: "Nenhum texto legível no corpo da mensagem.",
	};
}
