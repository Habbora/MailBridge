import { expect, test } from "bun:test";
import { token } from "../../packages/core/crypto";
import { fixture } from "../fixture";

test("cadastro no painel cria sessão de operador em espaço isolado", async () => {
	const s = await fixture();
	try {
		const post = (path: string, data = {}, cookie = "") =>
			fetch(new URL("/api/" + path, s.url), {
				method: "POST",
				headers: { "x-mailbridge": "panel", cookie },
				body: JSON.stringify(data),
			});
		const original = (await s.repo.tenant(s.admin))!;
		await s.repo.change(original.id, (state) => {
			state.contas.push({
				id: crypto.randomUUID(),
				email: "privado@example.com",
				host: "imap.example.com",
			});
		});
		const input = { email: " Usuario@Example.COM ", password: token() };
		for (const patch of [
			{ role: "admin" },
			{ tenant: original.id },
			{ email: "admin" },
			{ password: "curta" },
		]) {
			expect((await post("cadastro", { ...input, ...patch })).status).toBe(400);
		}
		const raw = await fetch(new URL("/api/cadastro", s.url), {
			method: "POST",
			body: JSON.stringify(input),
		});
		expect(raw.ok).toBe(false);
		expect(await s.repo.owners()).toHaveLength(2);

		const first = await post("cadastro", input);
		expect(first.status).toBe(200);
		const header = first.headers.get("set-cookie")!;
		expect(header).toContain("HttpOnly");
		expect(header).toContain("SameSite=Strict");
		const cookie = header.split(";")[0];
		const identity = await first.json();
		expect(identity).toEqual({
			id: expect.any(String),
			email: "usuario@example.com",
			role: "operator",
		});
		const user = await s.repo.users.byId(identity.id);
		expect(user.tenant).not.toBe(original.id);
		expect(user.password).toStartWith("$argon2id$");
		expect(await (await post("sessao", {}, cookie)).json()).toEqual(identity);
		const state = await (await post("estado", {}, cookie)).json();
		expect(state.contas).toEqual([]);
		expect(state.name).toBe(identity.email);
		expect((await post("usuarios", {}, cookie)).status).toBe(403);
		expect((await post("logout", {}, cookie)).ok).toBe(true);
		expect((await post("sessao", {}, cookie)).status).toBe(401);
		expect(await (await post("login", input)).json()).toEqual(identity);
	} finally {
		await s.stop();
	}
}, 20000);

test("cadastros concorrentes não deixam espaços órfãos, reservam o administrador e respeitam a cota", async () => {
	const oldEmail = process.env.MAILBRIDGE_ADMIN_EMAIL;
	const oldPassword = process.env.MAILBRIDGE_ADMIN_PASSWORD;
	const reserved = "reservado@example.com";
	process.env.MAILBRIDGE_ADMIN_EMAIL = reserved;
	process.env.MAILBRIDGE_ADMIN_PASSWORD = token();
	const s = await fixture(undefined, true).finally(() => {
		if (oldEmail === undefined) delete process.env.MAILBRIDGE_ADMIN_EMAIL;
		else process.env.MAILBRIDGE_ADMIN_EMAIL = oldEmail;
		if (oldPassword === undefined) delete process.env.MAILBRIDGE_ADMIN_PASSWORD;
		else process.env.MAILBRIDGE_ADMIN_PASSWORD = oldPassword;
	});
	try {
		const signup = (email: string) =>
			fetch(new URL("/api/cadastro", s.url), {
				method: "POST",
				headers: { "x-mailbridge": "panel" },
				body: JSON.stringify({ email, password: token() }),
			});
		const responses = await Promise.all([
			signup("pessoa@example.com"),
			signup(" Pessoa@example.com "),
		]);
		expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
		const duplicate = responses.find((r) => !r.ok)!;
		expect(duplicate.headers.has("set-cookie")).toBe(false);
		const rejected = await signup(reserved);
		expect(rejected.status).toBe(409);
		expect(await rejected.json()).toEqual(await duplicate.json());
		await signup(reserved);
		await signup(reserved);
		const throttled = await signup("other@example.com");
		expect(throttled.status).toBe(429);
		expect(throttled.headers.has("retry-after")).toBe(true);
		expect(await s.repo.owners()).toHaveLength(3);
	} finally {
		await s.stop();
	}
}, 20000);
