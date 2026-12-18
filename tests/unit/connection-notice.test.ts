import { expect, test } from "bun:test";
import Redis from "ioredis-mock";
import type { Sender } from "../../apps/api/context";
import { connectionNotices } from "../../apps/api/connection-notice";
import { mailboxes } from "../../apps/api/mailboxes";
import { controle } from "../../packages/core/control";
import { fixture } from "../fixture";

test("o remetente da instalação exige servidor IMAP confiável e login da própria caixa", async () => {
	const s = await fixture();
	const redis = new Redis();
	try {
		const { repo } = s;
		const { id: tenant } = await repo.tenant(s.admin);
		const uso = controle(redis, s.key, tenant);
		const sent: Parameters<Sender>[] = [];
		const env = {
			MAILBRIDGE_NOTICE_IMAP_HOSTS:
				"imap.empresa.example, imap.trusted.example",
			MAILBRIDGE_NOTICE_SMTP_HOST: "smtp.mailbridge.example",
			MAILBRIDGE_NOTICE_EMAIL: "avisos@mailbridge.example",
			MAILBRIDGE_NOTICE_PASSWORD: "platform-test-only",
		};
		const notify = connectionNotices(
			async (from, draft) => {
				sent.push([from, draft]);
			},
			uso,
			env,
		);
		const { add } = mailboxes(
			{ repo, uso, tenant },
			async () => ({ total: 0, uidValidity: "1", uidNext: 1 }),
			notify,
		);
		const account = {
			host: "IMAP.TRUSTED.EXAMPLE",
			email: "owner@trusted.example",
			senha: "imap-test-only",
		};
		const result = await add(account);
		expect(result.avisoConexao).toBe("enviado");
		expect(sent[0][0]).toMatchObject({
			smtp: env.MAILBRIDGE_NOTICE_SMTP_HOST,
			porta: 587,
			email: env.MAILBRIDGE_NOTICE_EMAIL,
			senha: env.MAILBRIDGE_NOTICE_PASSWORD,
		});
		expect(sent[0][1].para).toBe(account.email);
		expect(JSON.stringify(sent)).not.toContain(account.senha);
		const denied = await add({
			...account,
			host: "other.imap.trusted.example",
			email: "other@example.com",
		});
		expect(denied.avisoConexao).toBe("sem_smtp");
		const custom = {
			...account,
			usuario: "DOMINIO\\operador",
			email: "financeiro@trusted.example",
		};
		expect((await add(custom)).avisoConexao).toBe("sem_smtp");
		expect(sent).toHaveLength(1);
		const ownSmtp = {
			...custom,
			email: "suporte@trusted.example",
			smtp: "smtp.trusted.example",
			porta: 465,
		};
		expect((await add(ownSmtp)).avisoConexao).toBe("enviado");
		expect(sent).toHaveLength(2);
		const [from, notice] = sent[1];
		expect(from).toMatchObject(ownSmtp);
		expect(notice.para).toBe(ownSmtp.email);
		expect(JSON.stringify(notice)).not.toContain("operador");
		expect(JSON.stringify(notice)).not.toContain(ownSmtp.senha);
		expect(
			JSON.stringify([await repo.read(tenant, true), result, sent[0][1]]),
		).not.toContain(env.MAILBRIDGE_NOTICE_PASSWORD);
	} finally {
		redis.disconnect();
		await s.stop();
	}
}, 20000);

test("aviso de conexão usa apenas a caixa salva e trata falhas sem repetir o cadastro", async () => {
	const s = await fixture();
	const redis = new Redis();
	try {
		const { repo } = s;
		const { id: tenant } = await repo.tenant(s.admin);
		const uso = controle(redis, s.key, tenant);
		const attempts: Parameters<Sender>[] = [];
		const committed: boolean[] = [];
		const { add, query } = mailboxes(
			{ repo, uso, tenant },
			async (account) => {
				if (account.senha === "invalid") throw Error("IMAP");
				return { total: 3, uidValidity: "1", uidNext: 4 };
			},
			connectionNotices(
				async (account, notice) => {
					attempts.push([account, notice]);
					committed.push(
						(await repo.read(tenant)).contas.some((c) => c.id === account.id),
					);
					if (account.email === "blocked@example.com")
						throw Error("smtp-secret");
				},
				uso,
				{},
			),
		);
		const box = {
			host: "imap.example.com",
			email: "owner@example.com",
			smtp: "smtp.example.com",
			porta: 465,
			senha: "app-secret",
		};
		await expect(add({ ...box, senha: "invalid" })).rejects.toThrow();
		expect(attempts.length).toBe(0);
		const connected = await add(box);
		expect(connected).toMatchObject({ total: 3, avisoConexao: "enviado" });
		const [from, notice] = attempts[0];
		expect(from.senha).toBe(box.senha);
		expect(notice.para).toBe(box.email);
		expect(notice.conta).toBe(from.id!);
		expect(notice.assunto).toContain("conectada ao MailBridge");
		expect(notice.texto).toContain("Se não reconhecer");
		expect(notice.texto).toContain("Troque a senha");
		expect(JSON.stringify([notice, connected])).not.toContain(box.senha);
		await query(from, "status", []);
		await expect(
			add({ ...box, email: box.email.toUpperCase() }),
		).rejects.toThrow();
		expect(
			(await add({ ...box, email: "imap@example.com", smtp: "" })).avisoConexao,
		).toBe("sem_smtp");
		expect(attempts.length).toBe(1);
		const oauth = {
			host: "imap.gmail.com",
			smtp: "smtp.gmail.com",
			email: "oauth@example.com",
			porta: 587,
			provider: "google" as const,
			refresh_token: "private-refresh",
		};
		expect((await add(oauth, "private-access")).avisoConexao).toBe("enviado");
		expect((await add(oauth, "another-access")).avisoConexao).toBe(
			"ja_conectada",
		);
		expect(attempts.length).toBe(2);
		expect(attempts[1][0].access_token).toBe("private-access");
		expect(attempts[1][0].refresh_token).toBeUndefined();
		expect(attempts[1][1].para).toBe(oauth.email);
		expect(JSON.stringify(attempts[1][1])).not.toContain("private-");
		const failed = await add({ ...box, email: "blocked@example.com" });
		expect(failed.avisoConexao).toBe("falha");
		const state = await repo.read(tenant, true);
		expect(state.contas).toHaveLength(4);
		expect(state.fila).toHaveLength(0);
		expect(committed).toEqual([true, true, true]);
		expect(
			state.historico.find((entry) => entry.conta === "blocked@example.com")
				?.ok,
		).toBe(false);
		expect(JSON.stringify([state.historico, failed])).not.toContain(
			"smtp-secret",
		);
		const result = await fetch(new URL("/api/conta", s.url), {
			method: "POST",
			headers: { authorization: "Bearer " + s.other },
			body: JSON.stringify({
				...box,
				para: "third-party@example.com",
				assunto: "subject-override",
				texto: "body-override",
			}),
		});
		expect((await result.json()).avisoConexao).toBe("enviado");
		expect(s.avisosConexao).toHaveLength(1);
		expect(s.avisosConexao[0].para).toBe(box.email);
		expect(JSON.stringify(s.avisosConexao)).not.toContain("-override");
		expect(s.enviados).toHaveLength(0);
	} finally {
		redis.disconnect();
		await s.stop();
	}
});
