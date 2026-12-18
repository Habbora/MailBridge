import { z } from "zod";
import type Redis from "ioredis";
import { root, type Repository } from "../../packages/db";
import { token, hash } from "../../packages/core/crypto";
import type { controle } from "../../packages/core/control";
import { json } from "./http";
import { publicOrigin } from "../../packages/core/origin";
import { authentication, type AuthMail } from "./auth";
import { sessionCookieName } from "./auth-provider";
const ttl = 28800;
const cookieName = sessionCookieName(!!publicOrigin);
const oldName = publicOrigin ? "__Secure-mailbridge" : "mailbridge";
const secure = publicOrigin ? "; Secure" : "";
function cookies(req: Request, name: string) {
	return (
		req.headers
			.get("cookie")
			?.split(";")
			.map((v) => v.trim())
			.filter((v) => v.startsWith(name + "=")) ?? []
	);
}
export function panelCookie(req: Request, legacy = false) {
	if (legacy && cookies(req, cookieName).length) return;
	const name = legacy ? oldName : cookieName;
	const matches = cookies(req, name);
	if (matches.length !== 1) return;
	const value = matches[0].slice(name.length + 1);
	if (/^mbs_[a-f0-9]{64}$/.test(value)) return value;
	// Only a signed Better Auth cookie may reach the Better Auth verifier.
	if (
		value.length < 256 &&
		/^[a-zA-Z0-9_%+./=-]+$/.test(value) &&
		value.includes(".")
	)
		return "ba:" + value;
}
function clearLegacy(response: Response) {
	response.headers.append(
		"Set-Cookie",
		oldName + "=; Path=/api/; HttpOnly; SameSite=Strict; Max-Age=0" + secure,
	);
	return response;
}
export function withCookie(response: Response, session = "") {
	const modern = session.startsWith("ba:");
	response.headers.set(
		"Set-Cookie",
		cookieName +
			"=" +
			(modern ? session.slice(3) : session) +
			"; Path=/; HttpOnly; SameSite=" +
			(modern ? "Lax" : "Strict") +
			"; Max-Age=" +
			(session ? ttl : 0) +
			secure,
	);
	return clearLegacy(response);
}
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const identifier = z
	.string()
	.trim()
	.toLowerCase()
	.pipe(z.union([z.literal("admin"), email]));
const password = z.string().min(12).max(256);
// An initial credential can authorize just one conditional password change.
// Existing password hashes and self-registered accounts keep their usual flow.
const initialMarker = "mailbridge:initial:";
const role = z.enum(["admin", "operator"]);
const encode = (value: string) =>
	Bun.password.hash(value, {
		algorithm: "argon2id",
		memoryCost: 19456,
		timeCost: 2,
	});
export function superAdmin(
	env: Record<string, string | undefined> = process.env,
) {
	const { MAILBRIDGE_ADMIN_EMAIL: address, MAILBRIDGE_ADMIN_PASSWORD: secret } =
		env;
	if (address === undefined && secret === undefined) return;
	const parsed = identifier.safeParse(address);
	if (!parsed.success || !password.safeParse(secret).success || !secret)
		throw Error(
			"Configure MAILBRIDGE_ADMIN_EMAIL e MAILBRIDGE_ADMIN_PASSWORD (12 a 256 caracteres)",
		);
	return {
		email: parsed.data,
		digest: encode(secret),
		revision: hash(token()),
	};
}
export function panelAuth(
	repo: Repository,
	redis: Redis,
	common: ReturnType<typeof controle>,
	superuser = superAdmin(),
	mail?: AuthMail,
	env: Record<string, string | undefined> = process.env,
) {
	const users = repo.users;
	const modern = authentication(
		repo,
		redis,
		common,
		encode,
		cookieName,
		mail,
		superuser?.email,
		env,
	);
	const sessionKey = (value: string) => "mailbridge:panel:" + hash(value);
	const denied = () => json({ erro: "E-mail ou senha inválidos." }, 401);
	let dummy: Promise<string> | undefined;
	async function issue(value: string, identity: object, browser: boolean) {
		const session = (browser ? "mbs_" : "mbt_") + token();
		await redis.set(sessionKey(session), value, "EX", ttl);
		return browser
			? withCookie(json(identity), session)
			: json({ session, ...identity });
	}
	async function exchange(bearer: string) {
		if (/^(ba:|mb[st]_)/.test(bearer)) return denied();
		const owner = await identify(bearer);
		if (!owner) return denied();
		return issue("legacy:" + hash(bearer), { role: "admin" }, true);
	}
	function userSession(
		user: { id: string; email: string; role: string; revision: string },
		browser: boolean,
	) {
		return issue(
			user.id + ":" + user.revision,
			{ role: user.role, email: user.email, id: user.id },
			browser,
		);
	}
	async function register(
		body: unknown,
		address: string,
		language?: string | null,
	) {
		const input = z.strictObject({ email, password }).parse(body);
		await common.consumir("cadastro", hash(address), 5);
		await common.consumir("cadastro", "global", 30);
		const digest = await encode(input.password);
		if (!modern.local) return modern.register(input.email, digest, language);
		const user =
			input.email === superuser?.email
				? undefined
				: await users.register(input.email, digest);
		if (!user)
			return json(
				{ erro: "Este e-mail não está disponível para cadastro." },
				409,
			);
		return userSession(user, true);
	}
	async function login(body: unknown, browser = false, req?: Request) {
		const input = z
			.object({
				email: identifier,
				password: z.string().min(1).max(256),
				newPassword: password.optional(),
			})
			.parse(body);
		await common.consumir("login", "global", 60);
		await common.consumir("login", hash(input.email), 6);
		if (superuser && input.email === superuser.email) {
			if (!(await Bun.password.verify(input.password, await superuser.digest)))
				return denied();
			if (input.newPassword !== undefined) return json({}, 400);
			return issue(
				"super:" + superuser.revision,
				{ role: "super", email: superuser.email },
				browser,
			);
		}
		let user = await users.byEmail(input.email);
		const initial = user?.password.startsWith(initialMarker);
		const digest = initial
			? user.password.slice(initialMarker.length)
			: user?.password;
		const ok = await Bun.password.verify(
			input.password,
			digest ?? (await (dummy ??= encode(token()))),
		);
		if (!ok || !user?.active) return denied();
		if (initial) {
			if (!input.newPassword)
				return json(
					{
						changePassword: true,
						erro: "Troque a senha inicial antes de entrar.",
					},
					428,
				);
			if (input.newPassword === input.password)
				return json(
					{ erro: "A nova senha deve ser diferente da senha inicial." },
					400,
				);
			const replacement = await encode(input.newPassword);
			// Reject concurrent reuse or a role/activation change between the
			// password check and this write. Never issue a session for the old hash.
			await users.update(
				user.tenant,
				user.id,
				{ password: replacement },
				user.revision,
			);
			user = await users.byId(user.id);
			if (!user?.active || user.password !== replacement) return denied();
		} else if (input.newPassword !== undefined) return json({}, 400);
		if (browser && modern.enabled) {
			const response = await modern.login(user, req);
			return response.ok ? clearLegacy(response) : response;
		}
		return userSession(user, browser);
	}
	async function identify(bearer: string) {
		if (bearer.startsWith("ba:")) {
			const user = await modern.identify(bearer);
			if (user && !user.password.startsWith(initialMarker))
				return {
					id: user.tenant,
					name: user.name,
					admin: user.role === "admin",
					user,
				};
			return;
		}
		if (!/^mb[st]_/.test(bearer)) {
			const owner = await repo.tenant(bearer);
			if (owner && !(superuser && owner.id === root))
				return { id: owner.id, name: owner.name, admin: true, user: undefined };
			return;
		}
		const value = await redis.get(sessionKey(bearer));
		if (!value) return;
		const [id, revision] = value.split(":");
		if (id === "legacy") {
			const owner = await repo.tenantByDigest(revision);
			if (owner && !(superuser && owner.id === root))
				return { id: owner.id, name: owner.name, admin: true, user: undefined };
			return;
		}
		if (id === "super")
			return superuser && revision === superuser.revision
				? { id: root, name: "Principal", admin: true, user: undefined }
				: undefined;
		const user = await users.byId(id);
		if (
			user?.email !== superuser?.email &&
			user?.active &&
			!user.password.startsWith(initialMarker) &&
			user.revision === revision
		)
			return {
				id: user.tenant,
				name: user.name,
				admin: user.role === "admin",
				user,
			};
	}
	async function manage(
		owner: NonNullable<Awaited<ReturnType<typeof identify>>>,
		path: string,
		body: unknown,
		bearer: string,
		language?: string,
	) {
		if (path === "/logout") {
			if (bearer.startsWith("ba:")) await modern.logout(bearer);
			else await redis.del(sessionKey(bearer));
			return json({});
		}
		if (path === "/senha" && owner.user) {
			const input = z
				.strictObject({ current: z.string().max(256), password })
				.parse(body);
			if (!(await Bun.password.verify(input.current, owner.user.password)))
				return denied();
			await users.update(
				owner.id,
				owner.user.id,
				{ password: await encode(input.password) },
				owner.user.revision,
			);
			await repo.auth.revoke(owner.user.id);
			await repo.auth.passwordSet(owner.user.id);
			return json({});
		}
		if (!owner.admin) return json({}, 403);
		if (path === "/usuarios") return json(await users.list(owner.id));
		if (path === "/usuarios/criar") {
			const input = z
				.strictObject({ email, password: password.optional(), role })
				.parse(body);
			if (input.email === superuser?.email)
				return json({ erro: "E-mail reservado." }, 409);
			if (await modern.ready()) {
				if (input.password !== undefined) return json({}, 400);
				return modern.invite(owner.id, input.email, input.role, language);
			}
			// Offline bootstrap is insert-only. A duplicate address must never
			// replace an existing password or be redirected to the edit path.
			if (!input.password) return json({}, 400);
			await users.create(
				owner.id,
				input.email,
				(publicOrigin || env.PUBLIC_ORIGIN ? initialMarker : "") +
					(await encode(input.password)),
				input.role,
			);
			if (modern.enabled)
				await repo.auth.prepare(await users.byEmail(input.email));
			return json({});
		}
		if (path === "/usuarios/editar") {
			if (body && typeof body === "object" && Object.hasOwn(body, "password"))
				return json({}, 403);
			const input = z
				.strictObject({
					id: z.uuid(),
					role: role.optional(),
					active: z.boolean().optional(),
				})
				.refine((v) => v.role !== undefined || v.active !== undefined)
				.parse(body);
			if (input.id === owner.user?.id) return json({}, 403);
			const { id, ...patch } = input;
			await users.update(owner.id, id, patch);
			await repo.auth.revoke(id);
			return json({});
		}
		return json({}, 404);
	}
	function identity(owner: NonNullable<Awaited<ReturnType<typeof identify>>>) {
		if (owner.user) {
			const { id, email, role } = owner.user;
			return { id, email, role };
		}
		return superuser && owner.id === root
			? { role: "super", email: superuser.email }
			: { role: "admin" };
	}
	// The previous version scoped the cookie to /api/. Upgrade only on the
	// existing session endpoint. Never extend the server-side session lifetime.
	async function restore(req: Request) {
		const current = panelCookie(req);
		const credential = current ?? panelCookie(req, true);
		const owner = credential && (await identify(credential));
		if (!owner) return withCookie(json({}, 401));
		const response = json(identity(owner));
		if (!current) return withCookie(response, credential);
		return cookies(req, oldName).length ? clearLegacy(response) : response;
	}
	return {
		restore,
		register,
		login,
		identify,
		manage,
		exchange,
		identity,
		authRoute: modern.authRoute,
	};
}
