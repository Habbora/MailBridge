import { expect, test } from "bun:test";
import type { MessageStructureObject } from "imapflow";
import { readText } from "../../packages/core/message";

const html = { type: "text/html", part: "1" };
const alternative = {
	type: "multipart/alternative",
	childNodes: [html, { type: "text/plain", part: "2" }],
};

async function read(
	bodyStructure: MessageStructureObject,
	parts: Record<string, string | Buffer>,
	charset?: string,
) {
	const requested: string[] = [];
	const client = {
		async download(uid, part, options) {
			requested.push(part);
			expect(uid).toBe(17);
			expect(options.uid).toBe(true);
			expect(options.decodeText).toBe(true);
			expect(options.maxBytes).toBe(part === "2" ? 16384 : 131072);
			const data = Buffer.from(parts[part]);
			return {
				meta: { charset },
				content: [data.subarray(0, 9), data.subarray(9)],
			};
		},
	};
	const result = await readText(client, { uid: 17, bodyStructure });
	return { result, requested };
}

test("prefere texto puro e só baixa HTML quando a alternativa está vazia", async () => {
	const plain = await read(alternative, { "2": "Oi, <equipe>!" });
	expect(plain.requested).toEqual(["2"]);
	expect(plain.result.trecho).toBe("Oi, <equipe>!");
	const fallback = await read(alternative, {
		"1": "<p>Oi!</p>",
		"2": " \r\n ",
	});
	expect(fallback.requested).toEqual(["2", "1"]);
	expect(fallback.result).toMatchObject({
		trecho: "Oi!",
		formato: "text/html",
		truncado: false,
	});
});

test("extrai texto e entidades de HTML sem scripts, metadados ou recursos externos", async () => {
	const { result } = await read(
		{ type: "TEXT/HTML" },
		{
			"1": `<!doctype html><html><head><title>Privado</title></head>
				<body onload="evento()"><script>executar()</script>
				<p>Ol&aacute;, <b>Jo&#227;o</b> &amp; Maria!<br>Valor&nbsp; &#x20ac; 10</p>
				<!-- não mostrar --><style>body { color: red; }</style>
				<img src="https://tracker.example.com/" alt="rastreador">
				<iframe src="https://frame.example.com/">oculto</iframe>
				<div hidden>segredo <span>interno</span></div>
				<span style="color:red; display: none !important">ignorar</span>
				<a href="https://link.example.com/">Ver detalhes</a>
				</body></html>`,
		},
	);
	expect(result.trecho).toBe("Olá, João & Maria!\nValor € 10\nVer detalhes");
});

test("ignora anexos HTML, partes nomeadas e mensagens encaminhadas como arquivo", async () => {
	const { result, requested } = await read(
		{
			type: "multipart/mixed",
			childNodes: [
				{ ...html, disposition: "ATTACHMENT" },
				{ ...html, part: "2", parameters: { name: "arquivo.html" } },
				{ type: "message/rfc822", childNodes: [html] },
				{
					type: "multipart/related",
					childNodes: [
						{ ...html, part: "4.1", disposition: "inline" },
						{ type: "image/jpeg", part: "4.2" },
					],
				},
			],
		},
		{ "4.1": "<p>Texto</p>" },
	);
	expect(requested).toEqual(["4.1"]);
	expect(result.trecho).toBe("Texto");
	const onlyFile = await read(
		{ ...html, dispositionParameters: { filename: "anexo.html" } },
		{},
	);
	expect(onlyFile.requested).toEqual([]);
	expect(onlyFile.result.trecho).toBeNull();
});

test("respeita o charset MIME e evita dupla conversão após o ImapFlow", async () => {
	const part = { ...html, parameters: { charset: "iso-8859-1" } };
	const text = "<p>Ação às três</p>";
	const raw = await read(part, { "1": Buffer.from(text, "latin1") });
	const decoded = await read(part, { "1": text }, "utf-8");
	expect(raw.result.trecho).toBe("Ação às três");
	expect(decoded.result.trecho).toBe(raw.result.trecho);
});

test("limita HTML a 128 KiB e texto a 16 KiB sem dividir caracteres UTF-8", async () => {
	const start = "<style>" + " ".repeat(20000) + "</style>";
	const visible = "a".repeat(16383);
	const output = await read(html, { "1": start + "<p>" + visible + "📨</p>" });
	expect(output.result.trecho).toBe(visible);
	expect(output.result.truncado).toBe(true);
	const input = await read(html, {
		"1": "<p>Início</p><script>" + "x".repeat(131072) + "</script>Fim",
	});
	expect(input.result.trecho).toBe("Início");
	expect(input.result.truncado).toBe(true);
});
