import { expect, test } from "bun:test";
import { token } from "../../packages/core/crypto";
import { root } from "../../packages/db";
import { authProvider } from "../../apps/api/auth-provider";
import { fixture } from "../fixture";

function browser(url: URL) {
	return (path: string, body = {}, cookie = "") =>
		fetch(new URL("/api/" + path, url), {
			method: "POST",
			headers: {
				"x-mailbridge": "panel",
				"content-type": "application/json",
				cookie,
			},
			body: JSON.stringify(body),
		});
}
function readCookie(response: Response) {
	const header = response.headers
		.getSetCookie()
		.find((entry) => entry.startsWith("mailbridge-panel="));
	expect(response.status).toBe(200);
	expect(header).toContain("HttpOnly");
	expect(header).toContain("Path=/;");
	return header!.split(";")[0];
}

test("auth_request exige sessão do navegador, aplica o perfil atual e não renova a sessão", async () => {
	const env = {
		MAILBRIDGE_ADMIN_EMAIL: "admin",
		MAILBRIDGE_ADMIN_PASSWORD: token(),
		BETTER_AUTH_URL: "http://localhost:8787",
		BETTER_AUTH_SECRET: token(),
	};
	const old = Object.keys(env).map((k) => [k, process.env[k]] as const);
	Object.assign(process.env, env);
	const s = await fixture(undefined, true).finally(() => {
		for (const [k, v] of old)
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
	});
	const post = browser(s.url);
	const check = async (
		role: string,
		cookie: string,
		status: number,
		headers: Record<string, string> = {},
		method = "GET",
	) => {
		const res = await fetch(new URL("/internal/frontend/" + role, s.url), {
			headers: { cookie, ...headers },
			method,
		});
		expect(res.status).toBe(status);
		expect(res.headers.get("cache-control")).toContain("no-store");
		expect(res.headers.getSetCookie()).toHaveLength(0);
		expect(await res.text()).toBe("");
	};
	try {
		await s.repo.create("Principal", token(), root);
		const superUser = {
			email: "admin",
			password: env.MAILBRIDGE_ADMIN_PASSWORD,
		};
		const admin = readCookie(await post("login", superUser));
		for (const scope of ["session", "admin", "super"]) {
			await check(scope, "", 401);
			await check(scope, admin, 204);
		}
		await check("unknown", admin, 404);
		await check("session", admin, 403, { origin: s.url.origin });
		await check("session", admin, 403, {}, "POST");
		await check("session", admin + "; " + admin, 401);
		const raw = await fetch(new URL("/api/login", s.url), {
			method: "POST",
			body: JSON.stringify(superUser),
		});
		const { session } = await raw.json();
		expect(session).toBeString();
		for (const key of [s.admin, session, "access_" + token()]) {
			await check("session", "", 401, { authorization: "Bearer " + key });
			await check("session", "mailbridge-panel=" + key, 401);
		}
		const operator = { email: "operator@example.com", password: token() };
		expect(
			(await post("usuarios/criar", { ...operator, role: "operator" }, admin))
				.ok,
		).toBe(true);
		const limited = readCookie(await post("login", operator));
		await check("session", limited, 204);
		await check("admin", limited, 403, { "x-role": "super" });
		await check("super", limited, 403);
		const legacy = limited.replace("mailbridge-panel=", "mailbridge=");
		await check("session", legacy, 401);
		expect(
			(await post("sessao", {}, legacy + "; mailbridge-panel=invalid")).status,
		).toBe(401);
		const promoted = await post("sessao", {}, legacy);
		expect(readCookie(promoted)).toBe(limited);
		expect(
			promoted.headers
				.getSetCookie()
				.some(
					(c) =>
						c.startsWith("mailbridge=; Path=/api/;") && c.includes("Max-Age=0"),
				),
		).toBe(true);
		const id = (await promoted.json()).id;
		expect(
			(await post("usuarios/editar", { id, role: "admin" }, admin)).ok,
		).toBe(true);
		await check("session", limited, 401);
		expect((await post("sessao", {}, legacy)).status).toBe(401);
		const elevated = readCookie(await post("login", operator));
		await check("admin", elevated, 204);
		await check("super", elevated, 403);
		expect((await post("logout", {}, elevated)).ok).toBe(true);
		await check("session", elevated, 401);
		expect((await post("logout", {}, admin)).ok).toBe(true);
		await check("super", admin, 401);
	} finally {
		await s.stop();
	}
}, 30000);

test("servidor integrado redireciona só páginas privadas e protege os arquivos com a mesma sessão", async () => {
	const s = await fixture();
	const get = (path: string, cookie = "", method = "GET") =>
		fetch(new URL(path, s.url), {
			headers: { cookie },
			redirect: "manual",
			method,
		});
	try {
		expect((await get("/internal/frontend/session")).status).toBe(404);
		const response = await get(
			"/app/agents?lang=en&mcp=abc&next=platform&token=secret",
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			"/app?next=agents&mcp=abc&lang=en",
		);
		expect(response.headers.get("cache-control")).toContain("no-store");
		expect(response.headers.get("referrer-policy")).toBe("no-referrer");
		const post = browser(s.url);
		const cookie = readCookie(
			await post("cadastro", {
				email: "operator@example.com",
				password: token(),
			}),
		);
		for (const path of [
			"/private/Dashboard.js",
			"/admin/Users.js",
			"/super/SuperAdmin.js",
		]) {
			const rejected = await get(path);
			expect(rejected.status).toBe(401);
			expect(rejected.headers.has("location")).toBe(false);
			expect(rejected.headers.get("cache-control")).toContain("no-store");
			expect(await rejected.text()).toBe("");
			expect((await get(path, "", "HEAD")).status).toBe(401);
		}
		for (const path of [
			"/app/users",
			"/app/platform",
			"/admin/Users.js",
			"/super/Admin.js",
		]) {
			expect((await get(path, cookie)).status).toBe(403);
		}
		expect((await get("/private/missing-module.js", cookie)).status).toBe(404);
		expect((await get("/app/unknown", cookie)).status).toBe(404);
		expect((await post("logout", {}, cookie)).ok).toBe(true);
		expect((await get("/app/accounts", cookie)).status).toBe(302);
	} finally {
		await s.stop();
	}
}, 30000);

test("Better Auth HTTPS mantém o cookie __Host- na raiz, Secure e HttpOnly", async () => {
	const s = await fixture();
	try {
		const user = await s.repo.users.register("cookie@example.com", token());
		await s.repo.auth.prepare(user!, true);
		const provider = authProvider(
			s.repo,
			"https://mail.example.org",
			token(),
			{},
		);
		const result = await provider.api.panelLogin({
			body: { id: user!.id, revision: user!.revision },
			asResponse: true,
		});
		const cookie = result.headers
			.getSetCookie()
			.find((c) => c.startsWith("__Host-mailbridge="));
		expect(cookie).toContain("Path=/;");
		expect(cookie).toContain("; Secure");
		expect(cookie).toContain("HttpOnly");
		expect(cookie).not.toInclude("Domain=");
		const session = await provider.api.getSession({
			headers: new Headers({ cookie: cookie!.split(";")[0] }),
		});
		expect(session?.user.id).toBe(user!.id);
	} finally {
		await s.stop();
	}
}, 30000);
