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
			(
				await post("usuarios/editar", session, {
					id: u.id,
					password: token(),
					role: "admin",
					active: false,
				})
			).status,
		).toBe(403);
		expect((await post("usuarios/editar", session, { id: u.id })).status).toBe(
			400,
		);
		expect(
			(
				await post("usuarios/criar", session, {
					...input,
					email: input.email.toUpperCase(),
					password: token(),
				})
			).ok,
		).toBe(false);
		expect((await post("estado", op)).ok).toBe(true);
		expect(
			(await post("usuarios/editar", session, { id: u.id, role: "admin" })).ok,
		).toBe(true);
		expect((await post("estado", op)).status).toBe(401);
		const admin = await login();
		expect((await post("usuarios", admin)).ok).toBe(true);
		const peer = {
			email: "peer@example.com",
			password: token(),
			role: "admin",
		};
		expect((await post("usuarios/criar", session, peer)).ok).toBe(true);
		const peerSession = (await (await post("login", "", peer)).json()).session;
		expect(
			(
				await post("usuarios/editar", peerSession, {
					id: u.id,
					password: peer.password,
					active: false,
				})
			).status,
		).toBe(403);
		expect(
			(
				await post("senha", peerSession, {
					id: u.id,
					current: peer.password,
					password: token(),
				})
			).status,
		).toBe(400);
		expect((await post("usuarios", admin)).ok).toBe(true);
		const ownPassword = token();
		expect(
			(
				await post("senha", admin, {
					current: input.password,
					password: ownPassword,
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
			).status,
		).toBe(403);
		input.password = ownPassword;
		const fresh = await login();
		expect((await post("usuarios", fresh)).ok).toBe(true);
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
