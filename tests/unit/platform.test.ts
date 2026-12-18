import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { platformService } from "../../apps/api/platform";
import { token, vault } from "../../packages/core/crypto";
import { repository } from "../../packages/db";
import { platformStore } from "../../packages/db/platform";
import { calendar, defaultFooter } from "../../packages/db/platform-common";
import { freePlan, type WorkerJob } from "../../packages/db/platform-types";

const smtp = {
	from: "sender@example.org",
	user: "smtp-user",
	host: "smtp.example.org",
	password: "write-only-secret",
	port: 587 as const,
};
async function setup() {
	const pg = new PGlite();
	const db = drizzle(pg) as any,
		key = token(),
		repo = repository(db, key);
	await repo.schema();
	const tenant = crypto.randomUUID();
	await repo.create("Principal", token(), tenant);
	await repo.users.create(tenant, "subscriber@example.org", "fake", "operator");
	const user = (await repo.users.list(tenant))[0].id;
	await repo.auth.prepare({ id: user, email: "subscriber@example.org" }, true);
	const mailbox = crypto.randomUUID();
	const actor = { tenant, user, super: false };
	const admin = { tenant, super: true };
	const clock = { now: new Date("2026-01-07T15:00:00Z") };
	const store = platformStore(db, key, () => clock.now);
	await store.settings.put("smtp", smtp);
	const sent: WorkerJob[] = [];
	const service = platformService(store, async (_, job) => {
		sent.push(job);
	});
	return {
		key,
		tenant,
		user,
		mailbox,
		pg,
		clock,
		store,
		service,
		actor,
		admin,
		sent,
		db,
		repo,
	};
}

test("assinatura individual e reservas independentes com concorrência, falhas, renovação e avisos de 80% e 100%", async () => {
	const {
		tenant,
		user,
		mailbox,
		pg,
		clock,
		store,
		service,
		actor,
		admin,
		sent,
		repo,
	} = await setup();
	try {
		expect((await service.route("/platform/admin", {}, actor)).status).toBe(
			403,
		);
		expect((await service.route("/platform/plan", {}, actor)).status).toBe(403);
		const plan = {
			id: crypto.randomUUID(),
			name: "Teste",
			consultas: 5,
			alteracoes: 0,
			envios: 1,
			priceCents: 1234,
		};
		await service.route("/platform/plan", plan, admin);
		await service.route("/platform/assign", { id: user, plan: plan.id }, admin);
		expect((await service.plans()).status).toBe(200);
		expect((await store.summary(tenant, user)).plan).toEqual(plan);
		expect((await store.summary(tenant)).plan.id).toBe(freePlan);
		const read = () => store.reserve(tenant, user, mailbox, "ler", "consultas");
		const pending = await Promise.all([read(), read(), read(), read(), read()]);
		await expect(read()).rejects.toThrow(/operações em andamento/);
		for (const finish of pending.slice(0, 4))
			await Promise.all([finish(true), finish(true)]);
		await pending[4](false);
		expect((await store.summary(tenant, user)).used.consultas).toBe(4);
		await (await read())(true);
		await expect(read()).rejects.toThrow(/Franquia/);
		await expect(
			store.reserve(tenant, user, mailbox, "restaurar", "alteracoes"),
		).rejects.toThrow(/Franquia/);
		await (await store.reserve(tenant, user, mailbox, "propor_envio"))(true);
		expect((await store.summary(tenant, user)).used.envios).toBe(0);
		await (
			await store.reserve(tenant, user, mailbox, "enviar_email", "envios")
		)(true);
		await service.deliver();
		expect(sent.map((s) => s.subject)).toEqual([
			"MailBridge · 80% da franquia de consultas",
			"MailBridge · 100% da franquia de consultas",
			"MailBridge · 100% da franquia de envios",
		]);
		expect((await store.users("subscriber", 0))[0].used).toEqual({
			consultas: 5,
			alteracoes: 0,
			envios: 1,
		});
		await repo.users.create(tenant, "other@example.org", "fake", "operator");
		const other = await repo.users.byEmail("other@example.org");
		expect((await store.summary(tenant, other.id)).used.consultas).toBe(0);
		await store.assign(user, freePlan);
		expect((await store.summary(tenant, user)).used.consultas).toBe(5);
		clock.now = new Date("2026-02-01T03:00:00Z");
		expect((await store.summary(tenant, user)).used.consultas).toBe(0);
		await store.setActive(user, false);
		await expect(read()).rejects.toThrow("Usuário indisponível");
	} finally {
		await pg.close();
	}
}, 30000);

test("SMTP, confirmação de caixa com IMAP personalizado, resumo semanal acima de 500 eventos e remoção sem credenciais", async () => {
	const {
		tenant,
		user,
		mailbox,
		pg,
		clock,
		store,
		service,
		admin,
		actor,
		sent,
		db,
	} = await setup();
	try {
		const box = {
			id: mailbox,
			ownerId: user,
			email: "inbox@example.org",
			host: "imap.example.org",
			senha: "private-mailbox-password",
		};
		await db.transaction((tx) => store.mailboxChanges(tx, tenant, [], [box]));
		const storage = JSON.stringify(
			(await pg.query("SELECT * FROM platform_queue")).rows,
		);
		expect(storage).not.toContain(box.senha);
		expect(storage).not.toContain(box.email);
		const adminData = await (
			await service.route("/platform/admin", {}, admin)
		).text();
		expect(adminData).not.toContain(smtp.password);
		expect(adminData).toContain("smtp.example.org");
		await service.deliver();
		expect(sent.length).toBe(1);
		expect(sent[0].to).toBe(box.email);
		expect(sent[0].kind).toBe("connection");
		const link = sent[0].text
			.split("\n")
			.find((l) => l.includes("/api/platform/confirm"))!;
		const ticket = new URL(link).searchParams.get("ticket")!;
		expect((await service.confirm(new Request(link))).status).toBe(200);
		const confirm = () =>
			service.confirm(
				new Request(link, {
					method: "POST",
					body: new URLSearchParams({ ticket }),
				}),
			);
		expect((await confirm()).status).toBe(200);
		expect((await confirm()).status).toBe(400);
		await (await store.reserve(tenant, user, mailbox, "buscar", "consultas"))(
			true,
		);
		await (await store.reserve(tenant, user, mailbox, "ler", "consultas"))(
			false,
		);
		await pg.query(
			"UPDATE platform_events SET total=735 WHERE action='buscar'",
		);
		clock.now = new Date("2026-01-12T11:59:59Z");
		await store.notices.weekly();
		await service.deliver();
		expect(sent.length).toBe(1);
		clock.now = new Date("2026-01-12T12:00:00Z");
		await store.notices.weekly();
		await store.notices.weekly();
		await service.deliver();
		expect(sent.length).toBe(2);
		expect(sent[1].text).toContain("Pesquisas — 735");
		expect(sent[1].text).toContain("Falhas em leituras — 1");
		expect(sent[1].text).toContain("05/01/2026 a 11/01/2026");
		await db.transaction((tx) => store.mailboxChanges(tx, tenant, [box], []));
		await service.deliver();
		expect(sent[2].kind).toBe("removal");
		expect(sent[2].to).toBe(box.email);
		expect(sent[2].text).not.toContain(box.senha);
		expect(
			(
				await platformService(store).route(
					"/platform/verify",
					{ id: mailbox },
					actor,
				)
			).status,
		).toBe(403);
		expect(
			(await pg.query("SELECT * FROM platform_queue WHERE payload IS NOT NULL"))
				.rows,
		).toHaveLength(0);
	} finally {
		await pg.close();
	}
}, 30000);

test("avisos em inglês e espanhol mantêm o idioma da caixa da confirmação à remoção", async () => {
	const { tenant, user, pg, clock, store, service, sent, db, key } =
		await setup();
	try {
		const boxes = (["en", "es-ES"] as const).map((language) => ({
			id: crypto.randomUUID(),
			ownerId: user,
			email: language + "@example.org",
			host: "custom.example.org",
			language,
		}));
		await db.transaction((tx) => store.mailboxChanges(tx, tenant, [], boxes));
		await service.deliver();
		for (const box of boxes) {
			const en = box.language === "en";
			const connection = sent.find((job) => job.to === box.email)!;
			expect(connection.subject).toContain(
				en ? "Your mailbox was connected" : "Tu buzón se ha conectado",
			);
			expect(connection.text).toContain(
				en ? "Email sent by MailBridge" : "Correo enviado por MailBridge",
			);
			const { rows } = await pg.query<{ payload: string }>(
				"SELECT payload FROM platform_contacts WHERE tenant=$1 AND mailbox=$2",
				[tenant, box.id],
			);
			expect(
				vault(key).open(rows[0].payload, "platform:contact:" + tenant + box.id),
			).toEqual({ email: box.email, language: box.language });
			expect(await store.notices.requestVerification(tenant, box.id)).toBe(
				true,
			);
			await service.deliver();
			const resend = sent.at(-1)!;
			expect(resend.subject).toContain(
				en ? "Confirm MailBridge" : "Confirma los avisos",
			);
			const link = new URL(resend.text.split("\n")[1]);
			expect(link.searchParams.get("lang")).toBe(box.language);
			const response = await service.confirm(new Request(link));
			const form = await response.text();
			expect(response.headers.get("Content-Language")).toBe(box.language);
			expect(form).toContain(
				en ? "Confirm email address" : "Confirmar dirección",
			);
			expect(form).toContain(
				`name="lang" type="hidden" value="${box.language}"`,
			);
			const post = () =>
				service.confirm(
					new Request(new URL(link.pathname, link), {
						method: "POST",
						body: new URLSearchParams(link.searchParams),
					}),
				);
			expect(await (await post()).text()).toContain(
				en ? "Email address confirmed" : "Dirección confirmada",
			);
			expect(await (await post()).text()).toContain(
				en ? "has expired" : "ha caducado",
			);
		}
		const badLang = await service.confirm(
			new Request("https://example.org/api/platform/confirm?lang=%3Cscript%3E"),
		);
		expect(badLang.status).toBe(400);
		expect(await badLang.text()).toContain('<html lang="pt-BR">');
		await store.savePlan({
			id: freePlan,
			name: "Inicial",
			consultas: 5,
			envios: 0,
			alteracoes: 0,
			priceCents: 0,
		});
		for (const box of boxes) {
			await (await store.reserve(tenant, user, box.id, "ler", "consultas"))(
				false,
			);
			for (let n = 0; n < (box.language === "en" ? 4 : 1); n++)
				await (
					await store.reserve(tenant, user, box.id, "buscar", "consultas")
				)(true);
		}
		clock.now = new Date("2026-01-12T12:00:00Z");
		await store.notices.weekly();
		await service.deliver();
		const notices = sent.filter((job) => job.kind === "threshold");
		expect(notices.map((job) => job.to)).toEqual([
			"subscriber@example.org",
			"subscriber@example.org",
		]);
		expect(notices[0].text).toContain("80% of your monthly allowance");
		expect(notices[1].subject).toContain("100 % de la cuota de consultas");
		await db.transaction((tx) => store.mailboxChanges(tx, tenant, boxes, []));
		await service.deliver();
		for (const box of boxes) {
			const en = box.language === "en";
			const messages = sent.filter((job) => job.to === box.email);
			const weekly = messages.find((job) => job.kind === "weekly")!;
			expect(weekly.text).toContain(en ? "Searches — 4" : "Búsquedas — 1");
			expect(weekly.text).toContain(
				en ? "Failed message reads — 1" : "Errores en lecturas — 1",
			);
			expect(messages.find((job) => job.kind === "removal")?.subject).toContain(
				en ? "Your mailbox was disconnected" : "Tu buzón se ha desconectado",
			);
		}
	} finally {
		await pg.close();
	}
}, 30000);

test("contatos antigos cifrados só com o endereço continuam recebendo avisos em português", async () => {
	const { tenant, mailbox, key, db, store, service, sent, pg } = await setup();
	try {
		const box = {
			id: mailbox,
			email: "old@example.org",
			host: "custom.example.org",
		};
		await db.transaction((tx) => store.mailboxChanges(tx, tenant, [], [box]));
		const previous = vault(key).seal(
			box.email,
			"platform:contact:" + tenant + mailbox,
		);
		await pg.query(
			"UPDATE platform_contacts SET payload=$1,verified=true WHERE tenant=$2 AND mailbox=$3",
			[previous, tenant, mailbox],
		);
		await db.transaction((tx) => store.mailboxChanges(tx, tenant, [box], []));
		await service.deliver();
		expect(sent.find((job) => job.kind === "removal")).toMatchObject({
			to: box.email,
			subject: "Sua caixa foi desconectada do MailBridge",
		});
	} finally {
		await pg.close();
	}
}, 30000);

test("rodapés independentes, fila criptografada, tentativas e entrega exclusiva", async () => {
	const { pg, store, service, admin, sent } = await setup();
	try {
		expect(await store.decorate("Texto")).toBe("Texto");
		await service.route(
			"/platform/footers",
			{
				platform: { ...defaultFooter.platform, enabled: false },
				customer: { text: "Via MailBridge", enabled: true },
			},
			admin,
		);
		const text = await store.decorate("Texto");
		expect(text).toContain("Via MailBridge");
		expect(await store.decorate(text)).toBe(text);
		expect(await store.decorate("Texto", "platform")).toBe("Texto");
		const mail = {
			to: "inbox@example.org",
			subject: "Boas-vindas",
			text: "Link confidencial",
		};
		expect(await store.notices.auth(mail)).toBe(true);
		expect(await store.notices.auth(mail)).toBe(false);
		const broken = platformService(store, async () => {
			throw Error("Falha simulada.");
		});
		await broken.deliver();
		expect((await store.notices.stats()).waiting).toBe(1);
		await pg.query("UPDATE platform_queue SET run_at=now()");
		await Promise.all([
			service.deliver(),
			platformService(store, async (_, job) => {
				sent.push(job);
			}).deliver(),
		]);
		expect(sent.length).toBe(1);
		expect(sent[0].tries).toBe(2);
		expect(sent[0].text).toBe(mail.text);
		expect((await store.notices.stats()).sent).toBe(1);
		await store.notices.cleanup();
	} finally {
		await pg.close();
	}
}, 30000);
test("virada da franquia respeita o fuso de Fortaleza", () => {
	expect(calendar(new Date("2026-01-01T02:59:59Z")).period).toBe("2025-12");
	expect(calendar(new Date("2026-01-01T03:00:00Z")).period).toBe("2026-01");
});

test("configurar SMTP não envia avisos antigos, resumos ou limites sem confirmação", async () => {
	const originalHosts = process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS;
	const originalSmtp = process.env.MAILBRIDGE_NOTICE_SMTP_HOST;
	process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS = "trusted.example.org";
	process.env.MAILBRIDGE_NOTICE_SMTP_HOST = "";
	try {
		const { tenant, user, pg, clock, store, service, sent, db, repo } =
			await setup();
		try {
			const legacyTenant = crypto.randomUUID();
			const legacyBox = {
				id: crypto.randomUUID(),
				email: "old@example.org",
				host: "trusted.example.org",
			};
			const offlineBox = {
				id: crypto.randomUUID(),
				email: "offline@example.org",
				host: "trusted.example.org",
				ownerId: user,
			};
			const customBox = {
				id: crypto.randomUUID(),
				email: "custom@example.org",
				host: "custom.example.org",
				ownerId: user,
			};
			await store.settings.put("smtp", null);
			await repo.create("Legado", token(), legacyTenant, {
				contas: [legacyBox],
				agentes: [],
				fila: [],
				historico: [],
			});
			await store.schema();
			await db.transaction((tx) =>
				store.mailboxChanges(tx, tenant, [], [offlineBox]),
			);
			await store.settings.put("smtp", smtp);
			await store.schema();
			clock.now = new Date("2026-01-12T12:00:00Z");
			await store.notices.weekly();
			await db.transaction((tx) =>
				store.mailboxChanges(tx, tenant, [offlineBox], []),
			);
			await service.deliver();
			expect(sent).toHaveLength(0);
			await db.transaction((tx) =>
				store.mailboxChanges(tx, tenant, [], [customBox]),
			);
			await service.deliver();
			expect(sent.map((s) => s.kind)).toEqual(["connection"]);
			clock.now = new Date("2026-01-19T12:00:00Z");
			await store.notices.weekly();
			await db.transaction((tx) =>
				store.mailboxChanges(tx, tenant, [customBox], []),
			);
			await repo.users.create(
				tenant,
				"unverified@example.org",
				"fake",
				"operator",
			);
			const unverified = await repo.users.byEmail("unverified@example.org");
			await store.savePlan({
				id: freePlan,
				name: "Inicial",
				consultas: 1,
				envios: 0,
				alteracoes: 0,
				priceCents: 0,
			});
			await (
				await store.reserve(
					tenant,
					unverified.id,
					customBox.id,
					"ler",
					"consultas",
				)
			)(true);
			await service.deliver();
			expect(sent).toHaveLength(1);
		} finally {
			await pg.close();
		}
	} finally {
		if (originalHosts === undefined)
			delete process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS;
		else process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS = originalHosts;
		if (originalSmtp === undefined)
			delete process.env.MAILBRIDGE_NOTICE_SMTP_HOST;
		else process.env.MAILBRIDGE_NOTICE_SMTP_HOST = originalSmtp;
	}
}, 30000);
