import { expect, test } from "bun:test";
import { classifyConnectionError } from "../../apps/api/connection-report";
import { token } from "../../packages/core/crypto";
import { lerCaixa } from "../../packages/core/mail";
import { mailEndpoint } from "../../packages/core/mail-endpoint";
import { conta } from "../../packages/core/schemas";
import { fixture } from "../fixture";

const box = {
	email: "mailbox@example.org",
	host: "imap.example.org",
	usuario: "empresa\\operador",
	senha: "test-password",
};

test("aceita login simples ou com domínio e conserva o e-mail de identificação", () => {
	for (const usuario of [
		"operador",
		"DOMINIO\\operador",
		"user@example.org",
		"",
	]) {
		expect(conta.parse({ ...box, usuario: " " + usuario + " " }).usuario).toBe(
			usuario,
		);
	}
	for (const usuario of ["a\nb", "a\0b", "a\u202eb", "a".repeat(255)])
		expect(conta.safeParse({ ...box, usuario }).success).toBeFalse();
	expect(conta.safeParse({ ...box, email: "operador" }).success).toBeFalse();
});

test("classifica falhas sem usar o texto do servidor", async () => {
	for (const [code, reason] of Object.entries({
		ENOTFOUND: "dns",
		EAI_AGAIN: "dns",
		ECONNREFUSED: "conexao",
		ECONNRESET: "conexao",
		GREETING_TIMEOUT: "timeout",
		CONNECT_TIMEOUT: "timeout",
		ETIMEDOUT: "timeout",
		ERR_TLS_CERT_ALTNAME_INVALID: "tls",
		CERT_HAS_EXPIRED: "tls",
		UNABLE_TO_VERIFY_LEAF_SIGNATURE: "tls",
		unknown: "indisponivel",
	} as const))
		expect(
			classifyConnectionError({ code, message: "AUTHENTICATIONFAILED" }),
		).toBe(reason);
	expect(classifyConnectionError({ authenticationFailed: true }, true)).toBe(
		"oauth",
	);
	expect(classifyConnectionError({ authenticationFailed: true })).toBe(
		"autenticacao",
	);
	expect(classifyConnectionError({ tlsFailed: true })).toBe("tls");
	expect(classifyConnectionError(Error("AUTHENTICATIONFAILED"))).toBe(
		"indisponivel",
	);
	const denied = await mailEndpoint(box.host, async () => [
		{ address: "127.0.0.1", family: 4 },
	]).catch((e) => e);
	expect(classifyConnectionError(denied)).toBe("bloqueado");
	const fake = {
		connect: async () => {},
		logout: async () => {},
		getMailboxLock: async () => {
			throw Error("secret");
		},
	};
	expect(
		classifyConnectionError(await lerCaixa(fake, "status").catch((e) => e)),
	).toBe("inbox");
});

test("tentativas isoladas por titular antes de salvar, com dados mínimos e retenção de 50", async () => {
	const s = await fixture(async (c) => {
		throw Object.assign(Error("server-secret " + c.usuario + " " + c.senha), {
			authenticationFailed: true,
		});
	});
	try {
		const owner = (await s.repo.tenant(s.admin))!.id;
		const email = "operator@example.org",
			password = token();
		await s.repo.users.create(
			owner,
			email,
			await Bun.password.hash(password),
			"operator",
		);
		const operator = (await s.repo.users.byEmail(email)).id;
		let cookie = "";
		const post = (path: string, body: unknown, key = "") =>
			fetch(new URL("/api/" + path, s.url), {
				method: "POST",
				headers: key
					? { authorization: "Bearer " + key }
					: { "x-mailbridge": "panel", cookie },
				body: JSON.stringify(body),
			});
		const login = await post("login", { email, password });
		cookie = login.headers.get("set-cookie")!.split(";")[0];
		const state = async (key = "", screen = "accounts") =>
			(await post("estado", { screen, ownerId: operator }, key)).json();
		const bad = await post("conta", { ...box, usuario: "unsafe\n" });
		expect((await bad.json()).motivo).toBe("configuracao");
		expect((await state()).conexoes).toEqual([]);
		const failed = await post("conta", { ...box, ownerId: owner });
		expect(failed.status).toBe(400);
		const result = await failed.json();
		expect(result.motivo).toBe("autenticacao");
		const data = await state();
		expect(data.contas).toEqual([]);
		expect(data.conexoes).toHaveLength(1);
		const entry = data.conexoes[0];
		expect(entry).toMatchObject({
			acao: "adicionar",
			email: box.email,
			host: box.host,
			ok: false,
			motivo: "autenticacao",
			usuarioPersonalizado: true,
		});
		expect(entry.duracaoMs).toBeGreaterThanOrEqual(0);
		expect(JSON.stringify([result, data])).not.toMatch(
			/server-secret|operador|test-password/,
		);
		expect((await state(s.admin)).conexoes).toEqual([]);
		expect((await state(s.other)).conexoes).toEqual([]);
		expect(await state("", "consent")).not.toHaveProperty("conexoes");
		const raw = await s.pg.query("select payload from connection_attempts");
		expect(JSON.stringify(raw.rows)).not.toMatch(
			/mailbox@|imap\.example|autenticacao|operador|test-password|server-secret/,
		);
		await s.repo.recordConnection(owner, owner, entry);
		for (let i = 1; i <= 51; i++)
			await s.repo.recordConnection(owner, operator, {
				...entry,
				duracaoMs: i,
			});
		const latest = (await state()).conexoes;
		expect(latest).toHaveLength(50);
		expect(latest[0].duracaoMs).toBe(51);
		expect(latest.at(-1).duracaoMs).toBe(2);
		expect((await state(s.admin)).conexoes).toHaveLength(1);
		expect(
			(await s.pg.query("select seq from connection_attempts")).rows,
		).toHaveLength(51);
	} finally {
		await s.stop();
	}
});

test("editar preserva o login omitido, exige senha para trocá-lo e não substitui a caixa se falhar", async () => {
	let fail = false;
	const logins: (string | undefined)[] = [];
	const s = await fixture(async (c) => {
		logins.push(c.usuario);
		if (fail) throw Object.assign(Error("secret"), { code: "ECONNREFUSED" });
		return { total: 0, uidValidity: "1", uidNext: 1 };
	});
	try {
		const post = (path: string, body: unknown, key = s.admin) =>
			fetch(new URL("/api/" + path, s.url), {
				method: "POST",
				headers: { authorization: "Bearer " + key },
				body: JSON.stringify(body),
			});
		const state = async (screen = "accounts") =>
			(await post("estado", { screen })).json();
		expect((await post("conta", box)).ok).toBeTrue();
		const [{ id, usuario }] = (await state()).contas;
		expect(usuario).toBe(box.usuario);
		expect(JSON.stringify(await state("consent"))).not.toContain("operador");
		const original = { id, email: box.email, host: box.host };
		expect((await post("conta/editar", original)).ok).toBeTrue();
		expect(logins).toEqual([box.usuario, box.usuario]);
		expect(
			(await post("conta/editar", { ...original, usuario: "" })).status,
		).toBe(400);
		expect((await post("teste", { id }, s.other)).ok).toBeFalse();
		expect(logins).toHaveLength(2);
		fail = true;
		const edit = await post("conta/editar", { ...box, id, usuario: "outro" });
		expect((await edit.json()).motivo).toBe("conexao");
		expect((await state()).contas[0].usuario).toBe(box.usuario);
		await s.monitor();
		await s.monitor();
		fail = false;
		await s.monitor();
		await s.monitor();
		expect(
			(await post("conta/editar", { ...box, id, usuario: "" })).ok,
		).toBeTrue();
		expect((await state()).contas[0].usuario).toBeUndefined();
		expect((await post("teste", { id })).ok).toBeTrue();
		expect(logins.at(-1)).toBeUndefined();
		const events = (await state()).conexoes;
		expect(events.map((e) => [e.acao, e.ok])).toEqual([
			["testar", true],
			["editar", true],
			["monitor", true],
			["monitor", false],
			["editar", false],
			["editar", true],
			["adicionar", true],
		]);
		expect(events[0]).toMatchObject({ total: 0, usuarioPersonalizado: false });
		expect(events[3].motivo).toBe("conexao");
	} finally {
		await s.stop();
	}
});
