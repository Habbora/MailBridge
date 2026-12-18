import { betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { passkey } from "@better-auth/passkey";
import { z } from "zod";
import type { Repository } from "../../packages/db";

type Env = Record<string, string | undefined>;
export const sessionCookieName = (secure: boolean) =>
	secure ? "__Host-mailbridge" : "mailbridge-panel";
export function loginProviders(env: Env) {
	const keys = (name: string) => {
		const clientId = env["MAILBRIDGE_AUTH_" + name + "_CLIENT_ID"];
		const clientSecret = env["MAILBRIDGE_AUTH_" + name + "_CLIENT_SECRET"];
		return clientId && clientSecret ? { clientId, clientSecret } : undefined;
	};
	const google = keys("GOOGLE"),
		github = keys("GITHUB"),
		apple = keys("APPLE");
	return {
		...(google && { google }),
		...(github && { github }),
		...(apple && { apple }),
	};
}
const noTokens = async () => ({
	data: { accessToken: null, idToken: null, refreshToken: null },
});
// This endpoint has no public path. Only call after verifying a password
// against the existing Argon2 hash and reading the corresponding revision.
const panelLogin = createAuthEndpoint(
	{
		method: "POST",
		body: z.object({ id: z.uuid(), revision: z.uuid() }),
	},
	async (ctx) => {
		const user = await ctx.context.internalAdapter.findUserById(ctx.body.id);
		if (!user) throw new APIError("UNAUTHORIZED");
		const session = await ctx.context.internalAdapter.createSession(
			user.id,
			false,
			{ revision: ctx.body.revision },
		);
		if (!session) throw new APIError("UNAUTHORIZED");
		await setSessionCookie(ctx, { session, user });
		return ctx.json({ ok: true });
	},
);

export function authProvider(
	repo: Repository,
	origin: string,
	secret: string,
	providers: ReturnType<typeof loginProviders>,
	reserved?: string,
) {
	const secure = origin.startsWith("https://");
	return betterAuth({
		appName: "MailBridge",
		baseURL: origin,
		basePath: "/api/auth",
		secret,
		database: repo.auth.adapter(),
		socialProviders: providers,
		trustedOrigins: [
			origin,
			...(providers.apple ? ["https://appleid.apple.com"] : []),
		],
		onAPIError: { errorURL: origin + "/app?retorno=1&erro=1" },
		account: {
			encryptOAuthTokens: true,
			updateAccountOnSignIn: false,
			accountLinking: {
				enabled: true,
				disableImplicitLinking: true,
				allowDifferentEmails: false,
			},
		},
		session: {
			expiresIn: 28800,
			disableSessionRefresh: true,
			additionalFields: {
				revision: { type: "string", input: false, required: false },
			},
		},
		advanced: {
			database: { generateId: () => crypto.randomUUID() },
			// Better Auth's automatic prefix would produce __Secure-__Host-.
			// Set the prefixes explicitly and keep Secure on every HTTPS cookie.
			useSecureCookies: false,
			cookiePrefix: secure ? "__Secure-better-auth" : "better-auth",
			cookies: {
				session_token: {
					name: sessionCookieName(secure),
					attributes: { path: "/", secure },
				},
			},
			defaultCookieAttributes: {
				secure,
				path: "/api/",
				httpOnly: true,
				sameSite: "lax",
			},
		},
		logger: { disabled: true },
		telemetry: { enabled: false },
		databaseHooks: {
			user: {
				create: {
					before: async (user) => {
						if (
							!user.emailVerified ||
							user.email.toLowerCase() === reserved ||
							!z.email().max(254).safeParse(user.email).success
						)
							return false;
						return { data: { ...user, email: user.email.toLowerCase() } };
					},
				},
			},
			// OAuth here proves identity only. Mailbox OAuth has its own credentials.
			account: { create: { before: noTokens }, update: { before: noTokens } },
			session: {
				create: {
					before: async (session) => {
						const id = session.userId;
						const identity = await repo.auth.identity(id);
						if (!identity || identity.email === reserved) return false;
						let active = await repo.users.byId(id);
						if (!active && identity.emailVerified) {
							await repo.auth.provision(id, identity.email);
							active = await repo.users.byId(id);
						}
						if (!active?.active || active.email !== identity.email)
							return false;
						if (
							"revision" in session &&
							session.revision &&
							session.revision !== active.revision
						)
							return false;
						return { data: { ...session, revision: active.revision } };
					},
				},
			},
		},
		plugins: [
			{ id: "mailbridge", endpoints: { panelLogin } },
			passkey({
				rpID: new URL(origin).hostname,
				rpName: "MailBridge",
				origin,
				authenticatorSelection: {
					residentKey: "required",
					userVerification: "required",
				},
			}),
		],
	});
}
