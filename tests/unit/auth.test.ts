import { test, expect } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Redis from "ioredis-mock";
import { repository, root } from "../../packages/db";
import { app } from "../../apps/api/service";
import { controle } from "../../packages/core/control";
import { hash, token } from "../../packages/core/crypto";
import { panelAuth, panelCookie } from "../../apps/api/users";

const origin = "http://localhost:8787";
async function setup(github = false, publicInstall = false) {
	const pg = new PGlite(),
		redis = new Redis();
	const key = token();
	const repo = repository(drizzle(pg) as any, key);
	await repo.schema();
	const messages: {
		to: string;
		subject: string;
		text: string;
		language?: string;
	}[] = [];
	const mail = { fail: false, ready: true };
	const panel = panelAuth(
		repo,
		redis as any,
		controle(redis as any, key, token()),
		undefined,
		{
			smtpReady: async () => mail.ready,
			sendAuth: async (to, subject, text, language) => {
				messages.push({ to, subject, text, language });
				if (mail.fail) throw Error("SMTP de teste indisponível");
			},
		},
		{
			BETTER_AUTH_URL: origin,
			...(publicInstall ? { PUBLIC_ORIGIN: "https://panel.example.org" } : {}),
			BETTER_AUTH_SECRET: token(),
			MAILBRIDGE_AUTH_GOOGLE_CLIENT_ID: "test",
			MAILBRIDGE_AUTH_GOOGLE_CLIENT_SECRET: "test-secret",
			...(github
				? {
						MAILBRIDGE_AUTH_GITHUB_CLIENT_ID: "test",
						MAILBRIDGE_AUTH_GITHUB_CLIENT_SECRET: "test-secret",
					}
				: {}),
		},
	);
	function req(
		path: string,
		body?: object,
		cookie = "",
		source = origin,
		language?: string,
	) {
		return new Request(origin + "/api/auth/" + path, {
			method: body ? "POST" : "GET",
			headers: {
				"content-type": "application/json",
				"user-agent": "MailBridgeTest",
				"x-mailbridge": "panel",
				...(language ? { "X-MailBridge-Language": language } : {}),
				cookie,
				origin: source,
			},
			body: body ? JSON.stringify(body) : undefined,
		});
	}
	const route = (...args: Parameters<typeof req>) =>
		panel.authRoute(req(...args));
	const code = () => messages.at(-1)?.text.match(/#([a-f0-9]{64})/)?.[1];
	const input = { email: "novo@example.com", password: token() };
	async function login() {
		const result = await panel.login(input, true, req("login", input));
		const cookie = result.headers.get("set-cookie")?.split(";")[0] ?? "";
		expect(result.status).toBe(200);
		expect(cookie).toStartWith("mailbridge-panel=");
		expect(result.headers.getSetCookie()[0]).toContain("Path=/;");
		const bearer = panelCookie(req("", undefined, cookie))!;
		const owner = await panel.identify(bearer);
		expect(owner?.user?.email).toBe(input.email);
		return { cookie, bearer, owner: owner! };
	}
	return {
		repo,
		redis,
		mail,
		pg,
		panel,
		route,
		messages,
		input,
		code,
		login,
		stop: async () => {
			redis.disconnect();
			await pg.close();
		},
	};
}
test("instalação pública sem SMTP exige troca única antes de liberar a sessão web ou Bearer", async () => {
	const s = await setup(false, true);
	try {
		s.mail.ready = false;
		const admin = token();
		await s.repo.create("Equipe", admin);
		const owner = (await s.panel.identify(admin))!;
		const create = (email: string) =>
			s.panel.manage(
				owner,
				"/usuarios/criar",
				{
					email,
					password: s.input.password,
					role: "admin",
				},
				admin,
			);
		expect((await create(s.input.email)).status).toBe(200);
		expect(s.messages).toHaveLength(0);
		for (const browser of [false, true]) {
			const response = await s.panel.login(s.input, browser);
			expect(response.status).toBe(428);
			expect(response.headers.has("set-cookie")).toBe(false);
			const data = await response.json();
			expect(data.changePassword).toBe(true);
			expect(data.session).toBeUndefined();
		}
		const initial = await s.repo.users.byEmail(s.input.email);
		expect(
			await s.repo.auth.sessions(initial.id, initial.revision),
		).toHaveLength(0);
		expect(
			(await s.panel.login({ ...s.input, newPassword: s.input.password }, true))
				.status,
		).toBe(400);
		const next = { ...s.input, newPassword: token() };
		const result = await s.panel.login(next, true);
		expect(result.status).toBe(200);
		const bearer = panelCookie(
			new Request(origin, {
				headers: { cookie: result.headers.getSetCookie()[0].split(";")[0] },
			}),
		);
		expect((await s.panel.identify(bearer!))?.user?.id).toBe(initial.id);
		expect((await s.panel.login(s.input, false)).status).toBe(401);
		expect(
			(
				await s.panel.login(
					{ email: next.email, password: next.newPassword },
					false,
				)
			).status,
		).toBe(200);

		const email = "concurrent@example.org";
		await create(email);
		const results = await Promise.allSettled(
			[token(), token()].map((newPassword) =>
				s.panel.login(
					{ email, password: s.input.password, newPassword },
					false,
				),
			),
		);
		const successes = results.flatMap((r) =>
			r.status === "fulfilled" && r.value.ok ? [r.value] : [],
		);
		expect(successes).toHaveLength(1);
		expect(
			(await s.panel.identify((await successes[0].json()).session))?.user
				?.email,
		).toBe(email);
		expect(
			(await s.panel.login({ email, password: s.input.password }, false))
				.status,
		).toBe(401);
	} finally {
		await s.stop();
	}
}, 30000);

test("convite exige senha definida pelo titular, expira e não equivale a uma sessão", async () => {
	const s = await setup();
	try {
		const admin = token();
		await s.repo.create("Equipe", admin);
		const owner = (await s.panel.identify(admin))!;
		const { email, password } = s.input;
		const invite = (data: object) =>
			s.panel.manage(owner, "/usuarios/criar", data, admin, "en");
		expect((await invite({ email, role: "admin", password })).status).toBe(400);
		expect(await s.repo.users.byEmail(email)).toBeUndefined();
		const response = await invite({ email, role: "admin" });
		expect(response.status).toBe(202);
		expect(await response.json()).toEqual({ pendente: true });
		expect(response.headers.has("set-cookie")).toBe(false);
		expect(s.messages[0].to).toBe(email);
		expect(s.messages[0].subject).toContain("MailBridge invitation");
		expect(s.messages[0].text).toContain("/app?redefinir=1&lang=en#");
		const original = s.code()!;
		const user = await s.repo.users.byEmail(email);
		expect((await s.repo.auth.identity(user.id)).hasPassword).toBe(false);
		expect((await s.panel.login(s.input, true)).status).toBe(401);
		expect((await s.panel.login(s.input)).status).toBe(401);
		expect(
			(await s.route("confirmar", { codigo: original, password })).status,
		).toBe(400);
		const key = "mailbridge:auth:" + hash(original);
		const ttl = await s.redis.ttl(key);
		expect(ttl).toBeGreaterThan(0);
		expect(ttl).toBeLessThanOrEqual(1800);
		await s.redis.expire(key, 0);
		expect(
			(await s.route("redefinir", { codigo: original, password })).status,
		).toBe(400);
		expect(
			(await s.route("recuperar", { email }, "", origin, "es-ES")).status,
		).toBe(202);
		expect(s.messages.at(-1)?.subject).toContain("Invitación a MailBridge");
		const expiredByEdit = s.code();
		await s.panel.manage(
			owner,
			"/usuarios/editar",
			{ id: user.id, role: "operator" },
			admin,
		);
		expect(
			(await s.route("redefinir", { codigo: expiredByEdit, password })).status,
		).toBe(400);
		expect((await s.route("recuperar", { email })).status).toBe(202);
		expect(s.messages.at(-1)?.subject).toContain("Convite para o MailBridge");
		const codigo = s.code();
		expect((await s.route("redefinir", { codigo, password })).status).toBe(200);
		expect(
			(await s.route("redefinir", { codigo, password: token() })).status,
		).toBe(400);
		const active = await s.repo.auth.identity(user.id);
		expect(active.emailVerified).toBe(true);
		expect(active.hasPassword).toBe(true);
		const login = await s.login();
		expect(login.owner.user?.role).toBe("operator");
		expect(
			(
				await s.panel.manage(
					owner,
					"/usuarios/editar",
					{ id: user.id, password: token() },
					admin,
				)
			).status,
		).toBe(403);
		expect((await s.panel.identify(login.bearer))?.user?.id).toBe(user.id);
	} finally {
		await s.stop();
	}
}, 30000);

test("falha de convite invalida o link e permite ao titular solicitar outro", async () => {
	const s = await setup();
	try {
		const admin = token();
		await s.repo.create("Equipe", admin);
		const owner = (await s.panel.identify(admin))!;
		const { email, password } = s.input;
		s.mail.fail = true;
		const invited = await s.panel.manage(
			owner,
			"/usuarios/criar",
			{ email, role: "operator" },
			admin,
		);
		expect(invited.status).toBe(503);
		const failed = s.code();
		expect(
			(await s.route("redefinir", { codigo: failed, password })).status,
		).toBe(400);
		expect((await s.panel.login(s.input, true)).status).toBe(401);
		s.mail.fail = false;
		expect((await s.route("recuperar", { email })).status).toBe(202);
		expect(s.code()).not.toBe(failed);
		expect(
			(await s.route("redefinir", { codigo: s.code(), password })).status,
		).toBe(200);
		await s.login();
	} finally {
		await s.stop();
	}
}, 30000);

test("cadastro verificado e recuperação não concedem sessão antes da confirmação", async () => {
	const s = await setup();
	try {
		const result = await s.panel.register(s.input, "local");
		expect(result.status).toBe(202);
		expect(result.headers.has("set-cookie")).toBe(false);
		expect(await s.repo.owners()).toHaveLength(0);
		expect((await s.panel.login(s.input, true)).status).toBe(401);
		expect(s.messages).toHaveLength(1);
		expect(s.messages[0].subject).toBe("Confirme seu e-mail · MailBridge");
		expect(s.messages[0].text).toContain("/app?confirmar=1&lang=pt-BR#");
		const codigo = s.code(),
			password = s.input.password;
		expect(
			(await s.route("confirmar", { codigo, password: token() })).status,
		).toBe(400);
		const responses = await Promise.all([
			s.route("confirmar", { codigo, password }),
			s.route("confirmar", { codigo, password }),
		]);
		expect(responses.map((r) => r.status).sort()).toEqual([200, 400]);
		expect(await s.repo.owners()).toHaveLength(1);
		const { cookie, bearer } = await s.login();
		const profile = await s.route("seguranca", undefined, cookie);
		expect(profile.ok).toBe(true);
		const data = await profile.json();
		expect(data.verificado).toBe(true);
		expect(data.sessoes[0].atual).toBe(true);
		expect(data.sessoes[0].userAgent).toBe("MailBridgeTest");
		expect(data.sessoes[0].token).toBeUndefined();
		expect(
			(await s.route("recuperar", { email: "inexistente@example.com" })).status,
		).toBe(202);
		expect(s.messages).toHaveLength(1);
		expect((await s.route("recuperar", { email: s.input.email })).status).toBe(
			202,
		);
		expect(s.messages).toHaveLength(2);
		const reset = { password: token(), codigo: s.code() };
		expect((await s.route("redefinir", reset)).status).toBe(200);
		expect((await s.route("redefinir", reset)).status).toBe(400);
		expect(await s.panel.identify(bearer)).toBeUndefined();
		expect((await s.panel.login(s.input, true)).status).toBe(401);
		s.input.password = reset.password;
		await s.login();
	} finally {
		await s.stop();
	}
}, 30000);

test("e-mails de cadastro, verificação e recuperação levam o idioma ao painel e ao rodapé", async () => {
	const s = await setup();
	try {
		const { email, password } = s.input;
		const check = (
			language: string,
			subject: string,
			instruction: string,
			page: string,
		) => {
			const message = s.messages.at(-1)!;
			expect(message.language).toBe(language);
			expect(message.subject).toBe(subject + " · MailBridge");
			expect(message.text).toContain(instruction);
			const [_, url, notice] = message.text.split("\n\n");
			expect(s.code()).toMatch(/^[a-f0-9]{64}$/);
			expect(url).toBe(`${origin}/app?${page}=1&lang=${language}#${s.code()}`);
			expect(notice).toContain(language === "en" ? "30 minutes" : "30 minutos");
		};
		expect((await s.panel.register(s.input, "local", "en")).status).toBe(202);
		check(
			"en",
			"Confirm your email address",
			"the password you chose",
			"confirmar",
		);
		expect(
			(await s.route("confirmar", { codigo: s.code(), password })).status,
		).toBe(200);
		const { cookie } = await s.login();
		expect(
			(await s.route("verificar", {}, cookie, origin, "es-ES")).status,
		).toBe(202);
		check(
			"es-ES",
			"Confirma tu correo electrónico",
			"la contraseña que elegiste",
			"confirmar",
		);
		expect(
			(await s.route("recuperar", { email }, "", origin, "es-ES")).status,
		).toBe(202);
		check(
			"es-ES",
			"Restablece tu contraseña",
			"Crea una nueva contraseña",
			"redefinir",
		);
		expect(
			(await s.route("recuperar", { email }, "", origin, "en")).status,
		).toBe(202);
		check("en", "Reset your password", "Create a new password", "redefinir");
		expect(
			(await s.route("recuperar", { email }, "", origin, "en-US")).status,
		).toBe(202);
		check("pt-BR", "Redefina sua senha", "Crie uma nova senha", "redefinir");
	} finally {
		await s.stop();
	}
}, 30000);

test("migração de usuário, gestão de sessões, passkeys, origem e isolamento do OAuth", async () => {
	const s = await setup();
	try {
		const existing = await s.repo.users.register(
			s.input.email,
			await Bun.password.hash(s.input.password),
		);
		await s.repo.schema();
		expect((await s.repo.auth.identity(existing!.id)).emailVerified).toBe(
			false,
		);
		expect((await s.route("recuperar", { email: s.input.email })).status).toBe(
			202,
		);
		expect(s.messages).toHaveLength(0);
		const a = await s.login(),
			b = await s.login();
		const privateInfo = await (
			await s.route("seguranca", undefined, b.cookie)
		).json();
		expect(privateInfo.sessoes.length).toBe(2);
		await s.route(
			"revogar",
			{ id: privateInfo.sessoes.find((row) => !row.atual).id },
			b.cookie,
		);
		expect(await s.panel.identify(a.bearer)).toBeUndefined();
		expect((await s.route("seguranca", undefined, b.cookie)).ok).toBe(true);
		expect((await s.route("sign-up/email", s.input)).ok).toBe(false);
		expect(
			(
				await s.route(
					"sign-in/social",
					{ provider: "google" },
					"",
					"https://outra.example.com",
				)
			).status,
		).toBe(403);
		expect(
			(await s.route("sign-in/social", { provider: "github" })).status,
		).toBe(400);
		expect(
			(
				await s.route("sign-in/social", {
					provider: "google",
					callbackURL: "https://outra.example.com",
				})
			).status,
		).toBe(400);
		const redirect = await s.route("sign-in/social", { provider: "google" });
		expect(redirect.status).toBe(200);
		expect(
			new URL((await redirect.json()).url).searchParams.get("redirect_uri"),
		).toBe(origin + "/api/auth/callback/google");
		const options = await s.route(
			"passkey/generate-register-options",
			undefined,
			b.cookie,
		);
		expect(options.status).toBe(200);
		expect((await options.json()).rp.id).toBe("localhost");
		expect((await s.route("passkey/generate-register-options")).status).toBe(
			401,
		);
		expect(
			(
				await s.route("passkey/verify-authentication", {
					response: { id: "invalid" },
				})
			).ok,
		).toBe(false);
		expect((await s.panel.manage(b.owner, "/logout", {}, b.bearer)).ok).toBe(
			true,
		);
		expect(await s.panel.identify(b.bearer)).toBeUndefined();
		const c = await s.login();
		await s.repo.users.update(c.owner.id, c.owner.user!.id, { active: false });
		expect(await s.panel.identify(c.bearer)).toBeUndefined();
		expect((await s.route("seguranca", undefined, c.cookie)).status).toBe(401);
	} finally {
		await s.stop();
	}
}, 30000);

test("superadministrador configura SMTP com Better Auth ativo e cadastro público bloqueado", async () => {
	const pg = new PGlite(),
		redis = new Redis(),
		key = token();
	const repo = repository(drizzle(pg) as any, key);
	const env = {
		BETTER_AUTH_URL: origin,
		BETTER_AUTH_SECRET: token(),
		MAILBRIDGE_ADMIN_EMAIL: "admin",
		MAILBRIDGE_ADMIN_PASSWORD: token(),
	};
	const original = Object.entries(env).map(
		([name]) => [name, process.env[name]] as const,
	);
	try {
		await repo.schema();
		await repo.create("Principal", token(), root);
		Object.assign(process.env, env);
		const { api } = app(repo, redis as any, key);
		const post = async (path: string, data = {}, cookie = "") =>
			api.fetch(
				new Request(origin + "/api/" + path, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						"x-mailbridge": "panel",
						origin,
						cookie,
					},
					body: JSON.stringify(data),
				}),
			);
		const opts = await (
			await api.fetch(new Request(origin + "/api/auth/opcoes"))
		).json();
		expect(opts.habilitado).toBe(true);
		expect(opts.smtp).toBe(false);
		expect(opts.local).toBe(false);
		const credentials = { email: "test@example.com", password: token() };
		expect((await post("cadastro", credentials)).status).toBe(503);
		expect(await repo.users.byEmail(credentials.email)).toBeUndefined();
		const login = await post("login", {
			email: env.MAILBRIDGE_ADMIN_EMAIL,
			password: env.MAILBRIDGE_ADMIN_PASSWORD,
		});
		expect((await login.json()).role).toBe("super");
		const cookie = login.headers.get("set-cookie")!.split(";")[0];
		const config = await post("platform/admin", {}, cookie);
		expect(config.status).toBe(200);
		expect((await config.json()).smtp).toBeNull();
		await post("usuarios/criar", { ...credentials, role: "admin" }, cookie);
		const another = await post("login", credentials);
		expect((await another.json()).role).toBe("admin");
		const restricted = another.headers.get("set-cookie")!.split(";")[0];
		expect((await post("platform/admin", {}, restricted)).status).toBe(403);
		expect((await post("platform/smtp", {}, restricted)).status).toBe(403);
		expect((await post("logout", {}, cookie)).ok).toBe(true);
		expect((await post("platform/admin", {}, cookie)).status).toBe(401);
	} finally {
		for (const [name, old] of original)
			if (old === undefined) delete process.env[name];
			else process.env[name] = old;
		redis.disconnect();
		await pg.close();
	}
}, 30000);
test("GitHub com retorno simulado só entra com e-mail verificado e vínculo explícito para contas antigas", async () => {
	const s = await setup(true);
	const realFetch = globalThis.fetch;
	let verified = false,
		id = 1,
		email = s.input.email;
	globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url === "https://github.com/login/oauth/access_token")
			return Response.json({
				access_token: "token-provedor-ficticio",
				token_type: "bearer",
				scope: "read:user,user:email",
			});
		if (url === "https://api.github.com/user")
			return Response.json({ id, email, name: "Teste", login: "teste" });
		if (url === "https://api.github.com/user/emails")
			return Response.json([{ email, primary: true, verified }]);
		throw Error("Unexpected provider");
	}, realFetch) as typeof fetch;
	async function callback(cookie = "") {
		const initial = await s.route(
			cookie ? "link-social" : "sign-in/social",
			{ provider: "github" },
			cookie,
		);
		const state = new URL((await initial.json()).url).searchParams.get("state");
		const cookies = initial.headers.getSetCookie().map((c) => c.split(";")[0]);
		if (cookie) cookies.push(cookie);
		return s.route(
			"callback/github?code=test&state=" + state,
			undefined,
			cookies.join("; "),
		);
	}
	try {
		const failed = await callback();
		expect(failed.headers.get("location")).toContain("erro=1");
		expect(await s.repo.owners()).toHaveLength(0);
		verified = true;
		const created = await callback();
		expect(created.headers.get("location")).toBe(origin + "/app?retorno=1");
		expect(await s.repo.owners()).toHaveLength(1);
		const row = await s.repo.users.byEmail(email);
		expect(row.role).toBe("operator");
		expect((await s.repo.auth.identity(row.id)).hasPassword).toBe(false);
		const accounts = await s.pg.query(
			"SELECT access_token,id_token,refresh_token FROM auth_accounts",
		);
		expect(accounts.rows).toEqual([
			{ access_token: null, id_token: null, refresh_token: null },
		]);
		email = "migrado@example.com";
		id = 2;
		const migrated = await s.repo.users.register(
			email,
			await Bun.password.hash(s.input.password),
		);
		await s.repo.auth.prepare(migrated!, true);
		expect((await callback()).headers.get("location")).toContain("erro=1");
		expect(await s.repo.auth.accounts(migrated!.id)).toHaveLength(0);
		s.input.email = email;
		const { cookie } = await s.login();
		expect((await callback(cookie)).headers.get("location")).toBe(
			origin + "/app?retorno=1",
		);
		expect(await s.repo.auth.accounts(migrated!.id)).toEqual([
			{ provider: "github" },
		]);
		expect((await callback()).headers.get("location")).toBe(
			origin + "/app?retorno=1",
		);
		expect(await s.repo.owners()).toHaveLength(2);
	} finally {
		globalThis.fetch = realFetch;
		await s.stop();
	}
}, 30000);
