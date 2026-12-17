import { randomBytes, createHash } from "node:crypto";
import nodemailer from "nodemailer";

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

export function fluxo() {
	const pending = new Map<string, any>();
	return {
		iniciar(provider, email, tenant) {
			const { authorize, scope, client_id } = config(provider);
			const state = randomBytes(32).toString("hex");
			const code_verifier = randomBytes(48).toString("base64url");
			const code_challenge = createHash("sha256")
				.update(code_verifier)
				.digest("base64url");
			for (const [k, v] of pending)
				if (v.expires < Date.now()) pending.delete(k);
			pending.set(state, {
				tenant,
				provider,
				email,
				code_verifier,
				expires: Date.now() + 600000,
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
		async concluir(params) {
			const state = params.get("state") ?? "";
			const entry = pending.get(state);
			pending.delete(state);
			if (!entry || entry.expires < Date.now() || !params.get("code"))
				throw Error();
			const { provider, email, code_verifier } = entry;
			const { refresh_token, access_token } = await trocar(provider, {
				grant_type: "authorization_code",
				code: params.get("code"),
				redirect_uri,
				code_verifier,
			});
			if (!refresh_token) throw Error();
			const { host, smtp } = providers[provider];
			return {
				tenant: entry.tenant,
				account: { email, host, smtp, porta: 587, provider, refresh_token },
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
export async function enviar(c, draft) {
	const transport = nodemailer.createTransport({
		host: c.smtp,
		port: c.porta,
		secure: c.porta === 465,
		requireTLS: true,
		tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
		connectionTimeout: 15000,
		socketTimeout: 30000,
		disableFileAccess: true,
		disableUrlAccess: true,
		auth: c.access_token
			? { type: "OAuth2", user: c.email, accessToken: c.access_token }
			: { user: c.email, pass: c.senha },
	});
	try {
		await transport.sendMail({
			from: c.email,
			to: draft.para,
			subject: draft.assunto,
			text: draft.texto,
			inReplyTo: draft.referencia,
			references: draft.referencia,
		});
	} finally {
		transport.close();
	}
}
