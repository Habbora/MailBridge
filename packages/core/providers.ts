import MailComposer from "nodemailer/lib/mail-composer";
import { randomBytes, createHash } from "node:crypto";
import nodemailer from "nodemailer";
import { mailEndpoint } from "./mail-endpoint";
import { hash, token } from "./crypto";
import type { DeliveryHeaders, Language, SentCopy } from "./models";
import { saveSentCopy } from "./sent-copy";

import { publicOrigin } from "./origin";
const redirect_uri =
	(publicOrigin ?? "http://localhost:8787") + "/oauth/callback";
const providers = {
	google: {
		host: "imap.gmail.com",
		smtp: "smtp.gmail.com",
		authorize: "https://accounts.google.com/o/oauth2/v2/auth",
		token: "https://oauth2.googleapis.com/token",
		scope: "https://mail.google.com/",
	},
	microsoft: {
		host: "outlook.office365.com",
		smtp: "smtp.office365.com",
		authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
		token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
		scope:
			"offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
	},
};
function config(provider) {
	const prefix = provider.toUpperCase();
	const client_id = process.env[prefix + "_CLIENT_ID"];
	const client_secret = process.env[prefix + "_CLIENT_SECRET"];
	if (!client_id || !client_secret) throw Error("config");
	return { ...providers[provider], client_id, client_secret };
}
export const disponiveis = () =>
	Object.keys(providers).filter((k) => {
		try {
			config(k);
			return true;
		} catch {
			return false;
		}
	});

// Never forward a provider access token to a host selected by an agent.
// Both endpoints must match the provider's fixed server configuration.
export function providerForTemplate(template: { host: string; smtp?: string }) {
	return (disponiveis() as (keyof typeof providers)[]).find((name) => {
		const server = providers[name];
		return (
			template.host.toLowerCase() === server.host &&
			(!template.smtp || template.smtp.toLowerCase() === server.smtp)
		);
	});
}

async function trocar(provider, params) {
	const { token, client_id, client_secret } = config(provider);
	const res = await fetch(token, {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.timeout(20000),
		body: new URLSearchParams({ client_id, client_secret, ...params }),
	});
	if (!res.ok) throw Error("OAuth");
	const data: any = await res.json();
	if (!data.access_token) throw Error("OAuth");
	return data;
}

export type MailOAuthSession = {
	tenant: string;
	ownerId: string;
	sessionHash: string;
};
type MailOAuthPending = MailOAuthSession & {
	provider: keyof typeof providers;
	email: string;
	language?: Language;
	manager?: string;
	code_verifier: string;
	expires: number;
};

// A login hint is not a provider assertion. Gmail exposes the primary
// address via the existing mail scope. Exchange authorizes the exact
// mailbox (including delegated addresses) during the IMAP status check.
async function checkGoogleMailbox(email: string, accessToken: string) {
	const res = await fetch(
		"https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress",
		{
			headers: { Authorization: "Bearer " + accessToken },
			redirect: "error",
			signal: AbortSignal.timeout(10000),
		},
	);
	if (!res.ok) throw Error("OAuth");
	const profile = (await res.json()) as { emailAddress?: string };
	if (profile.emailAddress?.toLowerCase() !== email.toLowerCase())
		throw Error("OAuth");
}

export function fluxo(now: () => number = Date.now) {
	const pending = new Map<string, MailOAuthPending>();
	const received = new Map<string, MailOAuthPending & { code: string }>();
	return {
		iniciar(
			provider: keyof typeof providers,
			email: string,
			session: MailOAuthSession,
			manager?: string,
			language?: Language,
		) {
			if (!session?.tenant || !session.ownerId || !session.sessionHash)
				throw Error("OAuth");
			const { authorize, scope, client_id } = config(provider);
			const state = token();
			const code_verifier = randomBytes(48).toString("base64url");
			const code_challenge = createHash("sha256")
				.update(code_verifier)
				.digest("base64url");
			for (const requests of [pending, received])
				for (const [k, v] of requests)
					if (v.expires <= now()) requests.delete(k);
			if (pending.size + received.size >= 4096) throw Error("OAuth");
			pending.set(state, {
				...session,
				manager,
				language,
				provider,
				email,
				code_verifier,
				expires: now() + 600000,
			});
			return (
				authorize +
				"?" +
				new URLSearchParams({
					client_id,
					redirect_uri,
					response_type: "code",
					scope,
					state,
					code_challenge,
					code_challenge_method: "S256",
					login_hint: email,
					prompt: "consent",
					...(provider === "google" ? { access_type: "offline" } : {}),
				})
			);
		},
		// The provider navigation does not have the Strict panel cookie.
		// Consume state, keep the code server-side and issue a new one-use receipt.
		receber(params: URLSearchParams) {
			const state = params.get("state") ?? "";
			const code = params.get("code");
			const entry = pending.get(state);
			pending.delete(state);
			if (
				!entry ||
				entry.expires <= now() ||
				params.has("error") ||
				params.getAll("state").length !== 1 ||
				params.getAll("code").length !== 1 ||
				!code ||
				code.length > 8192
			)
				throw Error();
			const receipt = token();
			received.set(hash(receipt), {
				...entry,
				code,
				expires: Math.min(entry.expires, now() + 120000),
			});
			return receipt;
		},
		cancelar(receipt: string) {
			received.delete(hash(receipt));
		},
		async concluir(receipt: string, session: MailOAuthSession) {
			const key = hash(receipt);
			const entry = received.get(key);
			received.delete(key);
			if (
				!entry ||
				entry.expires <= now() ||
				session.tenant !== entry.tenant ||
				session.ownerId !== entry.ownerId ||
				session.sessionHash !== entry.sessionHash
			)
				throw Error();
			const { provider, email, code_verifier } = entry;
			const { refresh_token, access_token } = await trocar(provider, {
				grant_type: "authorization_code",
				code: entry.code,
				redirect_uri,
				code_verifier,
			});
			if (
				typeof refresh_token !== "string" ||
				!refresh_token ||
				typeof access_token !== "string"
			)
				throw Error();
			if (provider === "google") await checkGoogleMailbox(email, access_token);
			const { host, smtp } = providers[provider];
			return {
				tenant: entry.tenant,
				manager: entry.manager,
				ownerId: entry.ownerId,
				account: {
					email,
					host,
					smtp,
					porta: 587,
					provider,
					refresh_token,
					language: entry.language,
				},
				access_token,
			};
		},
	};
}
export async function renovar(account) {
	return trocar(account.provider, {
		grant_type: "refresh_token",
		refresh_token: account.refresh_token,
	});
}
export async function enviar(
	c,
	draft,
	saveSent = false,
	onAccepted?: (at: string) => Promise<void>,
): Promise<SentCopy | void> {
	const server = await mailEndpoint(c.smtp);
	const date = new Date();
	const { raw, messageId } = await buildEmail(c.email, draft, undefined, date);
	const delivery: DeliveryHeaders | undefined = draft.delivery;
	const transport = nodemailer.createTransport({
		...server,
		port: c.porta,
		secure: c.porta === 465,
		requireTLS: true,
		forceAuth: true,
		tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
		connectionTimeout: 15000,
		socketTimeout: 30000,
		disableFileAccess: true,
		disableUrlAccess: true,
		auth: c.access_token
			? { type: "OAuth2", user: c.email, accessToken: c.access_token }
			: { user: c.usuario || c.email, pass: c.senha },
	});
	try {
		await transport.sendMail({
			from: c.email,
			raw,
			envelope: { from: c.email, to: [draft.para] },
			// Nodemailer only applies these parameters if EHLO advertised DSN.
			...(delivery && {
				dsn: {
					id: delivery.envelopeId,
					return: "headers" as const,
					notify: ["success", "failure", "delay"],
					recipient: draft.para,
				},
			}),
		});
		if (onAccepted) {
			try {
				await onAccepted(new Date().toISOString());
			} catch {
				console.error("Falha ao persistir o aceite SMTP");
			}
		}
	} finally {
		try {
			transport.close();
		} catch {
			// A cleanup error cannot change the SMTP result.
		}
	}
	// Never turn an accepted delivery into a retry, even on IMAP errors.
	if (saveSent) {
		// Viewing a copy we append ourselves must not count as a recipient open.
		// Compose it only when the provider has no copy of its own.
		const copy = delivery?.trackOpens
			? async () =>
					(
						await buildEmail(
							c.email,
							{
								...draft,
								delivery: {
									...delivery,
									trackOpens: false,
									pixelToken: undefined,
								},
							},
							undefined,
							date,
						)
					).raw
			: raw;
		return saveSentCopy(c, copy, messageId).catch(() => "unconfirmed" as const);
	}
}

function trackingParts(from: string, text: string, delivery?: DeliveryHeaders) {
	if (!delivery) return {};
	const { messageId, trackOpens, pixelToken } = delivery;
	if (!trackOpens) return { messageId };
	const headers = { "Disposition-Notification-To": from };
	if (!publicOrigin || !pixelToken || !/^[a-f0-9]{64}$/.test(pixelToken))
		return { messageId, headers };
	const escaped = text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replace(/\r\n?|\n/g, "<br>");
	return {
		messageId,
		headers,
		html: `<div>${escaped}</div><img alt="" width="1" height="1" src="${publicOrigin}/api/open/${pixelToken}.gif">`,
	};
}

async function buildEmail(
	from: string,
	draft,
	limit = Number(process.env.SMTP_MAX_BYTES ?? 25 * 1024 ** 2),
	date?: Date,
) {
	const message = new MailComposer({
		disableFileAccess: true,
		disableUrlAccess: true,
		attachments: draft.attachments,
		date,
		from,
		to: draft.para,
		subject: draft.assunto,
		text: draft.texto,
		...trackingParts(from, draft.texto, draft.delivery),
		inReplyTo: draft.referencia,
		references: draft.referencia,
	}).compile();
	const raw = await message.build();

	if (!Number.isSafeInteger(limit) || raw.length > limit) throw Error();
	return { raw, messageId: message.messageId() };
}

export async function composeEmail(from: string, draft, limit?: number) {
	return (await buildEmail(from, draft, limit)).raw;
}
