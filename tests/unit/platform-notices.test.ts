import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { platformService } from "../../apps/api/platform";
import { token } from "../../packages/core/crypto";
import { repository } from "../../packages/db";
import type { WorkerJob } from "../../packages/db/platform-types";

test("login diferente do e-mail exige confirmar avisos em IMAP confiável, inclusive após edição", async () => {
	const pg = new PGlite();
	const hosts = process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS;
	const host = "imap.trusted.example";
	try {
		process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS = host;
		const repo = repository(drizzle(pg) as any, token());
		const { platform } = repo;
		await repo.schema();
		const tenant = crypto.randomUUID();
		await repo.create("Principal", token(), tenant);
		await platform.settings.put("smtp", {
			host: "smtp.example.org",
			port: 587,
			from: "avisos@example.org",
			user: "avisos",
			password: "test-only",
		});
		const sent: WorkerJob[] = [];
		const service = platformService(platform, async (_, job) => {
			sent.push(job);
		});
		const regular = {
			id: crypto.randomUUID(),
			host,
			email: "regular@trusted.example",
		};
		const custom = {
			id: crypto.randomUUID(),
			host,
			email: "financeiro@trusted.example",
			usuario: "operador",
		};
		await repo.change(tenant, (state) => state.contas.push(regular, custom));
		expect(await platform.pending(tenant, tenant)).toEqual([
			{ id: custom.id, email: custom.email },
		]);
		await service.deliver();
		const message = (email: string) =>
			sent.find((job) => job.to === email)!.text;
		expect(message(regular.email)).not.toContain("/api/platform/confirm");
		expect(message(custom.email)).toContain("/api/platform/confirm");
		expect(message(custom.email)).not.toContain(custom.usuario);

		await repo.change(tenant, (state) => {
			state.contas.find((box) => box.id === regular.id)!.usuario = "suporte";
		});
		expect(await platform.pending(tenant, tenant)).toContainEqual({
			id: regular.id,
			email: regular.email,
		});
	} finally {
		if (hosts === undefined) delete process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS;
		else process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS = hosts;
		await pg.close();
	}
}, 20000);
