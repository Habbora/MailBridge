import { test, expect } from "bun:test";
import { composeEmail } from "../../packages/core/providers";
import { stage, resolveFiles, scopeFor } from "../../apps/api/attachments";
import { attachments } from "../../packages/core/message";
import type { Agent } from "../../packages/core/models";
test("MIME preserva bytes, limita o total codificado e recusa arquivo modificado", async () => {
	const scope = scopeFor("org", "user", "box");
	const pdf = Buffer.from("%PDF-1.4\n%teste\n%%EOF");
	const info = stage(scope, "teste.pdf", "application/pdf", pdf);
	const resolve = () => resolveFiles(scope, [info], {} as Agent);
	const draft = {
		para: "dest@example.org",
		assunto: "PDF",
		texto: "Teste",
		attachments: resolve(),
	};
	const raw = await composeEmail("sender@example.org", draft, 10000);
	const part = raw
		.toString()
		.split("Content-Disposition: attachment")[1]
		.split("\r\n\r\n")[1]
		.split("\r\n--")[0];
	expect(Buffer.from(part, "base64").equals(pdf)).toBeTrue();
	await expect(
		composeEmail("sender@example.org", draft, pdf.length + 5),
	).rejects.toThrow();
	pdf[0] = 0;
	expect(resolve).toThrow();
});
test("IMAP acima de 2 MiB só passa pelo modo temporário", async () => {
	const data = Buffer.alloc(2 * 1024 ** 2 + 1);
	const client = { download: async () => ({ content: [data] }) };
	const msg = {
		uid: 1,
		bodyStructure: { disposition: "attachment", type: "application/pdf" },
	};
	await expect(attachments(client, msg, "baixar", "1")).rejects.toThrow();
	const file = await attachments(client, msg, "baixar", "1", true);
	expect(file.content.equals(data)).toBeTrue();
	expect(file.base64).toBeUndefined();
});
