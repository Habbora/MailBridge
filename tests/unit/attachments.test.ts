import { fixture } from "../fixture";
import { repository } from "../../packages/db";
import { drizzle } from "drizzle-orm/pglite";
import { test, expect } from "bun:test";
import { composeEmail } from "../../packages/core/providers";
import { stage, resolveFiles, scopeFor } from "../../apps/api/attachments";
import { attachments } from "../../packages/core/message";
import type { Agent } from "../../packages/core/models";
test("MIME preserva bytes, limita o total codificado e recusa arquivo modificado", async () => {
	const f = await fixture();
	try {
		const tenant = (await f.repo.owners())[0].id;
		const scope = scopeFor(tenant, "user", "box");
		const pdf = Buffer.from("%PDF-1.4\n%teste\n%%EOF");
		const info = await stage(
			f.repo.attachments,
			scope,
			"teste.pdf",
			"application/pdf",
			pdf,
		);
		const restarted = repository(drizzle(f.pg) as any, f.key);
		const resolve = () =>
			resolveFiles(restarted.attachments, scope, [info], {} as Agent);
		const draft = {
			para: "dest@example.org",
			assunto: "PDF",
			texto: "Teste",
			attachments: await resolve(),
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
		await expect(
			restarted.attachments.metadata(scopeFor(tenant, "other", "box"), info.id),
		).rejects.toThrow();
		const row = await f.pg.query<{ payload: string; metadata: string }>(
			"select payload,metadata from temporary_attachments",
		);
		expect(row.rows[0].payload).not.toContain(pdf.toString("base64"));
		expect(row.rows[0].metadata).not.toContain("teste.pdf");
		await f.pg.exec("update temporary_attachments set payload='corrupt'");
		await expect(resolve()).rejects.toThrow();
		await f.pg.exec("update temporary_attachments set expires=0");
		await expect(
			restarted.attachments.metadata(scope, info.id),
		).rejects.toThrow();
		await restarted.attachments.sweep();
		expect(
			(await f.pg.query("select id from temporary_attachments")).rows,
		).toHaveLength(0);
	} finally {
		await f.stop();
	}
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
