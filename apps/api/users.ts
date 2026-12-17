import { z } from "zod";
import type Redis from "ioredis";
import { root, type Repository } from "../../packages/db";
import { token, hash } from "../../packages/core/crypto";
import type { controle } from "../../packages/core/control";
import { json } from "./http";
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const identifier = z
	.string()
	.trim()
	.toLowerCase()
	.pipe(z.union([z.literal("admin"), email]));
const password = z.string().min(12).max(256);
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
) {
	const users = repo.users;
	const sessionKey = (value: string) => "mailbridge:panel:" + hash(value);
	const denied = () => json({ erro: "E-mail ou senha inválidos." }, 401);
	let dummy: Promise<string> | undefined;
	async function login(body: unknown) {
		const input = z
			.object({ email: identifier, password: z.string().min(1).max(256) })
			.parse(body);
		await common.consumir("login", "global", 60);
		await common.consumir("login", hash(input.email), 6);
		if (superuser && input.email === superuser.email) {
			if (!(await Bun.password.verify(input.password, await superuser.digest)))
				return denied();
			const session = "mbs_" + token();
			await redis.set(
				sessionKey(session),
				"super:" + superuser.revision,
				"EX",
				28800,
			);
			return json({ session, role: "super", email: superuser.email });
		}
		const user = await users.byEmail(input.email);
		const ok = await Bun.password.verify(
			input.password,
			user?.password ?? (await (dummy ??= encode(token()))),
		);
		if (!ok || !user?.active) return denied();
		const session = "mbs_" + token();
		await redis.set(
			sessionKey(session),
			user.id + ":" + user.revision,
			"EX",
			28800,
		);
		return json({ session, role: user.role, email: user.email, id: user.id });
	}
	async function identify(bearer: string) {
		if (!bearer.startsWith("mbs_")) {
			const owner = await repo.tenant(bearer);
			if (owner && !(superuser && owner.id === root))
				return { id: owner.id, name: owner.name, admin: true, user: undefined };
			return;
		}
		const value = await redis.get(sessionKey(bearer));
		if (!value) return;
		const [id, revision] = value.split(":");
		if (id === "super")
			return superuser && revision === superuser.revision
				? { id: root, name: "Principal", admin: true, user: undefined }
				: undefined;
		const user = await users.byId(id);
		if (
			user?.email !== superuser?.email &&
			user?.active &&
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
	) {
		if (path === "/logout") {
			await redis.del(sessionKey(bearer));
			return json({});
		}
		if (path === "/senha" && owner.user) {
			const input = z
				.object({ current: z.string().max(256), password })
				.parse(body);
			if (!(await Bun.password.verify(input.current, owner.user.password)))
				return denied();
			await users.update(
				owner.id,
				owner.user.id,
				{ password: await encode(input.password) },
				owner.user.revision,
			);
			return json({});
		}
		if (!owner.admin) return json({}, 403);
		if (path === "/usuarios") return json(await users.list(owner.id));
		if (path === "/usuarios/criar") {
			const input = z.object({ email, password, role }).parse(body);
			if (input.email === superuser?.email)
				return json({ erro: "E-mail reservado." }, 409);
			await users.create(
				owner.id,
				input.email,
				await encode(input.password),
				input.role,
			);
			return json({});
		}
		if (path === "/usuarios/editar") {
			const input = z
				.object({
					id: z.uuid(),
					role: role.optional(),
					active: z.boolean().optional(),
					password: password.optional(),
				})
				.parse(body);
			if (input.id === owner.user?.id) return json({}, 403);
			const { id, password: secret, ...patch } = input;
			await users.update(
				owner.id,
				id,
				secret ? { ...patch, password: await encode(secret) } : patch,
			);
			return json({});
		}
		return json({}, 404);
	}
	return { login, identify, manage };
}
