import type Redis from "ioredis";
import { z } from "zod";
import type { Repository } from "../../packages/db";
import { hash, token } from "../../packages/core/crypto";
import { type controle, Limite } from "../../packages/core/control";
import type { Language } from "../../packages/core/models";
import { acceptsOrigin, publicOrigin } from "../../packages/core/origin";
import { authProvider, loginProviders } from "./auth-provider";
import { json } from "./http";

export interface AuthMail {
	smtpReady(): Promise<boolean>;
	sendAuth(
		to: string,
		subject: string,
		text: string,
		language?: Language,
	): Promise<void>;
}
type LocalUser = { id: string; email: string; revision: string; role: string };
type Ticket =
	| { action: "cadastro"; email: string; digest: string }
	| {
			action: "verificar" | "redefinir" | "ativar";
			id: string;
			revision: string;
	  };
const expired = () =>
	json({ erro: "Link inválido ou expirado. Solicite um novo e-mail." }, 400);
const unavailable = () =>
	json(
		{
			erro: "O envio de confirmações está indisponível. Tente novamente mais tarde.",
		},
		503,
	);
const confirmed = () => json({ pendente: true }, 202);
const code = z.string().regex(/^[0-9a-f]{64}$/);
const provider = z.enum(["google", "apple", "github"]);
const password = z.string().min(12).max(256);
const publicPaths = new Set([
	"/sign-in/social",
	"/passkey/generate-authenticate-options",
	"/passkey/verify-authentication",
]);
const privatePaths = new Set([
	"/link-social",
	"/passkey/generate-register-options",
	"/passkey/verify-registration",
	"/passkey/delete-passkey",
	"/passkey/list-user-passkeys",
]);
const returned = "/app?retorno=1";
const authMessages = {
	"pt-BR": {
		invite: "Convite para o MailBridge",
		inviteInstruction:
			"Você recebeu um convite para um espaço do MailBridge. Se reconhecer o convite, defina sua própria senha no painel para aceitar.",
		confirm: "Confirme seu e-mail",
		confirmInstruction:
			"Para confirmar seu e-mail, informe no painel a senha que você escolheu para o MailBridge.",
		reset: "Redefina sua senha",
		resetInstruction: "Crie uma nova senha para o painel do MailBridge.",
		notice:
			"O link expira em 30 minutos e só funciona uma vez. Se não foi você, ignore esta mensagem.",
	},
	en: {
		invite: "MailBridge invitation",
		inviteInstruction:
			"You have been invited to a MailBridge workspace. If you recognize this invitation, set your own password in the dashboard to accept.",
		confirm: "Confirm your email address",
		confirmInstruction:
			"To confirm your email address, enter the password you chose for MailBridge on the dashboard.",
		reset: "Reset your password",
		resetInstruction: "Create a new password for your MailBridge dashboard.",
		notice:
			"This link expires in 30 minutes and can only be used once. If you didn't request this, ignore this message.",
	},
	"es-ES": {
		invite: "Invitación a MailBridge",
		inviteInstruction:
			"Te han invitado a un espacio de MailBridge. Si reconoces la invitación, crea tu propia contraseña en el panel para aceptarla.",
		confirm: "Confirma tu correo electrónico",
		confirmInstruction:
			"Para confirmar tu correo electrónico, introduce en el panel la contraseña que elegiste para MailBridge.",
		reset: "Restablece tu contraseña",
		resetInstruction: "Crea una nueva contraseña para el panel de MailBridge.",
		notice:
			"Este enlace caduca en 30 minutos y solo se puede usar una vez. Si no lo has solicitado, ignora este mensaje.",
	},
};

export function authentication(
	repo: Repository,
	redis: Redis,
	common: ReturnType<typeof controle>,
	encode: (secret: string) => Promise<string>,
	cookieName: string,
	mail?: AuthMail,
	reserved?: string,
	env: Record<string, string | undefined> = process.env,
) {
	const origin = publicOrigin || env.BETTER_AUTH_URL;
	const secret = env.BETTER_AUTH_SECRET;
	const local =
		!origin &&
		env.NODE_ENV !== "production" &&
		env.MAILBRIDGE_MODE !== "api" &&
		(!env.BIND || ["127.0.0.1", "localhost"].includes(env.BIND));
	if (
		origin &&
		!publicOrigin &&
		!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
	)
		throw Error("Use PUBLIC_ORIGIN para habilitar o login fora de localhost.");
	if (secret && secret.length < 32)
		throw Error("BETTER_AUTH_SECRET precisa de pelo menos 32 caracteres.");
	const providers = loginProviders(env);
	const auth =
		origin && secret
			? authProvider(repo, origin, secret, providers, reserved)
			: undefined;
	const ready = async () => !!(auth && mail && (await mail.smtpReady()));
	const headers = (value: string) =>
		new Headers({ cookie: cookieName + "=" + value.slice(3) });
	const ticketKey = (value: string) => "mailbridge:auth:" + hash(value);
	const validEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));
	async function send(email: string, ticket: Ticket, language?: string | null) {
		if (!mail || !origin) throw Error("SMTP indisponível");
		const value = token();
		const invite = ticket.action === "ativar";
		const reset = ticket.action === "redefinir" || invite;
		const lang = language === "en" || language === "es-ES" ? language : "pt-BR";
		const message = authMessages[lang];
		const page = reset ? "redefinir" : "confirmar";
		const url = `${origin}/app?${page}=1&lang=${lang}#${value}`;
		const title = invite
			? message.invite
			: reset
				? message.reset
				: message.confirm;
		const instruction = invite
			? message.inviteInstruction
			: reset
				? message.resetInstruction
				: message.confirmInstruction;
		await redis.set(ticketKey(value), JSON.stringify(ticket), "EX", 1800);
		try {
			await mail.sendAuth(
				email,
				title + " · MailBridge",
				[instruction, url, message.notice].join("\n\n"),
				lang,
			);
		} catch {
			await redis.del(ticketKey(value));
			throw Error("Falha no envio");
		}
	}
	async function invite(
		tenant: string,
		email: string,
		role: "admin" | "operator",
		language?: string,
	) {
		await common.consumir("convite", tenant, 15);
		const account = await repo.auth.invite(
			tenant,
			email,
			role,
			await encode(token()),
		);
		try {
			await send(email, { action: "ativar", ...account }, language);
		} catch {
			return json(
				{
					erro: "Usuário criado. O envio do convite falhou. O titular pode solicitar outro link em “Esqueci minha senha”.",
				},
				503,
			);
		}
		return confirmed();
	}
	async function register(
		email: string,
		digest: string,
		language?: string | null,
	) {
		if (!(await ready())) return unavailable();
		await common.consumir("confirmar", hash(email), 3);
		if (email !== reserved && !(await repo.users.byEmail(email))) {
			try {
				await send(email, { action: "cadastro", email, digest }, language);
			} catch {
				return unavailable();
			}
		}
		return confirmed();
	}
	async function recover(body: unknown, language: string | null) {
		const email = validEmail.parse(
			z.object({ email: z.string() }).parse(body).email,
		);
		if (!(await ready())) return unavailable();
		await common.consumir("recuperar", hash(email), 3);
		const user = await repo.users.byEmail(email);
		if (user?.active && email !== reserved) {
			const identity = await repo.auth.identity(user.id);
			// Legacy accounts with an unverified address must first prove
			// ownership while signed in. Only a pending invite can be reissued.
			if (
				identity?.email !== email ||
				(!identity.emailVerified && identity.hasPassword)
			)
				return confirmed();
			await send(
				email,
				{
					action: identity.emailVerified ? "redefinir" : "ativar",
					id: user.id,
					revision: user.revision,
				},
				language,
			).catch(() => {});
		}
		return confirmed();
	}
	async function complete(body: unknown, reset: boolean) {
		const input = z
			.strictObject({
				codigo: code,
				password: reset ? password : z.string().min(1).max(256),
			})
			.parse(body);
		const key = ticketKey(input.codigo);
		await common.consumir("validar", hash(input.codigo), 5);
		const raw = await redis.get(key);
		if (!raw) return expired();
		const ticket: Ticket = JSON.parse(raw);
		if ((ticket.action === "redefinir" || ticket.action === "ativar") !== reset)
			return expired();
		const user =
			ticket.action === "cadastro"
				? undefined
				: await repo.users.byId(ticket.id);
		if (
			ticket.action !== "cadastro" &&
			(!user?.active ||
				user.email === reserved ||
				user.revision !== ticket.revision)
		)
			return expired();
		if (
			!reset &&
			!(await Bun.password.verify(
				input.password,
				ticket.action === "cadastro" ? ticket.digest : user!.password,
			))
		)
			return json(
				{ erro: "A senha não confere com a senha do cadastro." },
				400,
			);
		// DEL is atomic. Expiration and concurrent submissions cannot both succeed.
		if ((await redis.del(key)) !== 1) return expired();
		if (ticket.action === "cadastro") {
			if (ticket.email === reserved) return expired();
			const created = await repo.users.register(ticket.email, ticket.digest);
			if (!created) return expired();
			await repo.auth.prepare(created, true);
		} else if (ticket.action === "ativar") {
			if (
				!(await repo.auth.activate(
					ticket.id,
					ticket.revision,
					await encode(input.password),
				))
			)
				return expired();
		} else if (reset) {
			await repo.users.update(
				user!.tenant,
				user!.id,
				{ password: await encode(input.password) },
				user!.revision,
			);
			await repo.auth.revoke(user!.id);
			await repo.auth.passwordSet(user!.id);
		} else await repo.auth.prepare(user!, true);
		return json({ ok: true });
	}
	async function session(reqHeaders: Headers) {
		const current = await auth?.api.getSession({ headers: reqHeaders });
		if (!current) return;
		const user = await repo.users.byId(current.user.id);
		if (
			!user?.active ||
			user.email === reserved ||
			user.revision !== current.session.revision ||
			user.email !== current.user.email
		)
			return;
		return { user, current };
	}
	async function login(user: LocalUser, req?: Request) {
		if (!auth) throw Error("Autenticação indisponível");
		await repo.auth.prepare(user);
		const result = await auth.api.panelLogin({
			body: { id: user.id, revision: user.revision },
			headers: req?.headers,
			asResponse: true,
		});
		const cookie = result.headers
			.getSetCookie()
			.find((value) => value.startsWith(cookieName + "="));
		if (!result.ok || !cookie) return json({ erro: "Entre novamente." }, 401);
		const response = json({ role: user.role, email: user.email, id: user.id });
		response.headers.set("set-cookie", cookie);
		return response;
	}
	async function identify(bearer: string) {
		return (await session(headers(bearer)))?.user;
	}
	async function logout(bearer: string) {
		await auth?.api.signOut({ headers: headers(bearer) });
	}
	async function route(req: Request) {
		const url = new URL(req.url),
			path = url.pathname.slice("/api/auth".length);
		const source = req.headers.get("origin");
		const apple =
			path === "/callback/apple" &&
			req.method === "POST" &&
			source === "https://appleid.apple.com" &&
			!!providers.apple;
		if (!acceptsOrigin(url, apple ? null : source)) return json({}, 403);
		if (path === "/opcoes" && req.method === "GET") {
			return json({
				habilitado: !!auth,
				provedores: auth ? Object.keys(providers) : [],
				smtp: await ready(),
				local,
			});
		}
		if (!auth) return json({}, 404);
		const callback = /^\/callback\/(apple|google|github)$/.test(path);
		if (req.method !== "GET" && req.method !== "POST") return json({}, 405);
		if (
			!callback &&
			req.method === "POST" &&
			((!source && req.headers.get("x-mailbridge") !== "panel") ||
				!req.headers.get("content-type")?.startsWith("application/json"))
		)
			return json({}, 403);
		await common.consumir("auth", "global", 300);
		if (callback) return auth.handler(req);
		const language = req.headers.get("X-MailBridge-Language");
		if (req.method === "POST") {
			if (path === "/recuperar") return recover(await req.json(), language);
			if (path === "/confirmar" || path === "/redefinir")
				return complete(await req.json(), path === "/redefinir");
		}
		if (!publicPaths.has(path)) {
			const loaded = await session(req.headers);
			if (!loaded)
				return json({ erro: "Entre novamente para gerenciar o acesso." }, 401);
			const { user, current } = loaded;
			if (path === "/seguranca" && req.method === "GET") {
				const identity = await repo.auth.identity(user.id);
				return json({
					verificado: identity.emailVerified,
					senha: identity.hasPassword,
					provedores: (await repo.auth.accounts(user.id)).map(
						(a) => a.provider,
					),
					sessoes: (await repo.auth.sessions(user.id, user.revision)).map(
						(s) => ({ ...s, atual: current.session.id === s.id }),
					),
				});
			}
			if (req.method === "POST") {
				if (path === "/revogar") {
					const { id } = z.object({ id: z.uuid() }).parse(await req.json());
					await repo.auth.revoke(user.id, id);
					return json({ ok: true });
				}
				if (path === "/verificar") {
					if (!(await ready())) return unavailable();
					await common.consumir("confirmar", hash(user.email), 3);
					await send(
						user.email,
						{
							action: "verificar",
							id: user.id,
							revision: user.revision,
						},
						language,
					);
					return confirmed();
				}
				if (path === "/desvincular") {
					const data = z.object({ provider }).parse(await req.json());
					if (!(await repo.auth.identity(user.id)).hasPassword)
						return json(
							{ erro: "Defina uma senha antes de remover o acesso social." },
							409,
						);
					await repo.auth.unlink(user.id, data.provider);
					return json({ ok: true });
				}
			}
			if (!privatePaths.has(path)) return json({}, 404);
		}
		if (path === "/sign-in/social" || path === "/link-social") {
			if (req.method !== "POST") return json({}, 405);
			const data = z.strictObject({ provider }).parse(await req.json());
			if (!providers[data.provider]) return json({}, 400);
			const requestHeaders = new Headers(req.headers);
			requestHeaders.delete("content-length");
			const target = origin + returned;
			return auth.handler(
				new Request(req.url, {
					method: "POST",
					headers: requestHeaders,
					body: JSON.stringify({
						...data,
						callbackURL: target,
						errorCallbackURL: target + "&erro=1",
						disableRedirect: true,
					}),
				}),
			);
		}
		const response = await auth.handler(req);
		if (response.ok && path === "/passkey/verify-authentication") {
			const result = json({ ok: true });
			for (const cookie of response.headers.getSetCookie())
				result.headers.append("set-cookie", cookie);
			return result;
		}
		return response;
	}
	async function authRoute(req: Request) {
		try {
			return await route(req);
		} catch (error) {
			if (error instanceof Limite) return json({ erro: error.message }, 429);
			if (error instanceof z.ZodError)
				return json({ erro: "Confira os campos." }, 400);
			return json(
				{ erro: "Não foi possível concluir a operação. Tente novamente." },
				503,
			);
		}
	}
	return {
		authRoute,
		ready,
		invite,
		enabled: !!auth,
		local,
		login,
		identify,
		logout,
		register,
	};
}
