import { test, expect } from "bun:test";
import { fixture } from "../fixture";
import { root } from "../../packages/db";
import { token } from "../../packages/core/crypto";
test("superadministrador dos envs, isolamento, perfis e revogação", async () => {
	const email = "admin",
		password = token();
	const before = [
		process.env.MAILBRIDGE_ADMIN_EMAIL,
		process.env.MAILBRIDGE_ADMIN_PASSWORD,
	];
	process.env.MAILBRIDGE_ADMIN_EMAIL = email;
	process.env.MAILBRIDGE_ADMIN_PASSWORD = password;
	const s = await fixture(undefined, true).finally(() => {
		for (const [i, k] of [
			"MAILBRIDGE_ADMIN_EMAIL",
			"MAILBRIDGE_ADMIN_PASSWORD",
		].entries()) {
			if (before[i] === undefined) delete process.env[k];
			else process.env[k] = before[i];
		}
	});
	const post = (path: string, key = "", data = {}) =>
		fetch(new URL("/api/" + path, s.url), {
			method: "POST",
			headers: { authorization: "Bearer " + key },
			body: JSON.stringify(data),
		});
	try {
		const legacy = token();
		await s.repo.create("Principal", legacy, root);
		expect((await post("estado", legacy)).status).toBe(401);
		expect((await post("login", "", { email, password: token() })).status).toBe(
			401,
		);
		const { session } = await (
			await post("login", "", { email, password })
		).json();
		expect((await post("estado", session)).ok).toBe(true);
		const input = {
			email: "user@example.com",
			password: token(),
			role: "operator",
		};
		expect((await post("usuarios/criar", session, input)).ok).toBe(true);
		const [u] = await (await post("usuarios", session)).json();
		expect(u.password).toBeUndefined();
		expect(await (await post("usuarios", s.other)).json()).toEqual([]);
		expect(
			(await post("usuarios/editar", s.other, { id: u.id, active: false })).ok,
		).toBe(false);
		const login = async () =>
			(await (await post("login", "", input)).json()).session;
		const op = await login();
		expect((await post("usuarios", op)).status).toBe(403);
		expect((await post("estado", op)).ok).toBe(true);
		expect(
			(await post("usuarios/editar", session, { id: u.id, role: "admin" })).ok,
		).toBe(true);
		expect((await post("estado", op)).status).toBe(401);
		const admin = await login();
		expect((await post("usuarios", admin)).ok).toBe(true);
		expect(
			(
				await post("senha", admin, {
					current: input.password,
					password: token(),
				})
			).ok,
		).toBe(true);
		expect((await post("estado", admin)).status).toBe(401);
		expect((await post("login", "", input)).status).toBe(401);
		expect(
			(
				await post("usuarios/editar", session, {
					id: u.id,
					password: input.password,
				})
			).ok,
		).toBe(true);
		const fresh = await login();
		expect(
			(await post("usuarios/editar", session, { id: u.id, active: false })).ok,
		).toBe(true);
		expect((await post("estado", fresh)).status).toBe(401);
		expect((await post("login", "", input)).status).toBe(401);
		await post("logout", session);
		expect((await post("estado", session)).status).toBe(401);
	} finally {
		await s.stop();
	}
}, 20000);
