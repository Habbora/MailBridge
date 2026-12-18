import { hash, token } from "../../packages/core/crypto";
import { publicOrigin } from "../../packages/core/origin";
import type { fluxo, MailOAuthSession } from "../../packages/core/providers";
import type { panelAuth } from "./users";
import type { mailboxes } from "./mailboxes";
import type { manager } from "./manager";

const cookieName = publicOrigin
	? "__Secure-mailbridge-mail-return"
	: "mailbridge-mail-return";
const resultPage = "/api/oauth/mailbox-return";
const finishPath = "/api/oauth/finish";
const headers = {
	"Cache-Control": "private, no-store",
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
	"X-Frame-Options": "DENY",
	"Content-Security-Policy":
		"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
const cookie = (receipt = "") =>
	cookieName +
	"=" +
	receipt +
	"; Path=" +
	finishPath +
	"; Max-Age=" +
	(receipt ? 120 : 0) +
	"; HttpOnly; SameSite=Strict" +
	(publicOrigin ? "; Secure" : "");
const notice = (lang?: string) =>
	lang?.startsWith("en")
		? "OAuth failed. Check your session and mailbox, then try again."
		: lang?.startsWith("es")
			? "Error de OAuth. Comprueba tu sesión y el buzón e inténtalo de nuevo."
			: "Falha no OAuth. Confira a sessão e a caixa e tente novamente.";
type Panel = ReturnType<typeof panelAuth>;
type Viewer = NonNullable<Awaited<ReturnType<Panel["identify"]>>>;
type Context = {
	add: ReturnType<typeof mailboxes>["add"];
	manager: ReturnType<typeof manager>;
};
export function mailboxSession(
	viewer: Viewer,
	credential: string,
): MailOAuthSession {
	return {
		tenant: viewer.id,
		ownerId: viewer.user?.id ?? viewer.id,
		sessionHash: hash(JSON.stringify([credential, viewer.user?.revision])),
	};
}

// Keep provider codes and the PKCE verifier off the result page. Only an
// opaque, one-use receipt is delivered to the returning browser. An existing
// HttpOnly panel session is verified by the subsequent same-origin POST.
export function receiveMailbox(
	oauth: ReturnType<typeof fluxo>,
	params: URLSearchParams,
	lang?: string,
) {
	try {
		const receipt = oauth.receber(params);
		return new Response(null, {
			status: 303,
			headers: {
				...headers,
				Location: resultPage,
				"Set-Cookie": cookie(receipt),
			},
		});
	} catch {
		return new Response(notice(lang), {
			status: 400,
			headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
		});
	}
}
export function mailboxResult(lang?: string) {
	const nonce = token();
	const locale = lang?.startsWith("en")
		? "en"
		: lang?.startsWith("es")
			? "es"
			: "pt-BR";
	const waiting =
		locale === "en"
			? "Checking your session…"
			: locale === "es"
				? "Comprobando tu sesión…"
				: "Verificando sua sessão…";
	const html = `<!doctype html><html lang="${locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MailBridge</title><main>${waiting}</main>
 <script nonce="${nonce}">
 const result = document.querySelector("main");
 fetch("${finishPath}",{method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",headers:{"X-MailBridge":"panel","Content-Type":"application/json"},body:"{}"})
 .then(async r=>{if(!r.ok)throw Error();result.textContent=await r.text()})
 .catch(()=>{result.textContent=${JSON.stringify(notice(lang))}});
 </script></html>`;
	return new Response(html, {
		headers: {
			...headers,
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy":
				headers["Content-Security-Policy"] +
				"; script-src 'nonce-" +
				nonce +
				"'; connect-src 'self'",
		},
	});
}

export async function finishMailbox(
	req: Request,
	oauth: ReturnType<typeof fluxo>,
	panel: Panel,
	get: (id: string) => Context,
	credential?: string,
	owner?: Viewer,
) {
	const values = (req.headers.get("cookie") ?? "")
		.split(";")
		.map((item) => item.trim())
		.filter((item) => item.startsWith(cookieName + "="));
	const receipt =
		values.length === 1 ? values[0].slice(cookieName.length + 1) : "";
	const reply = (message: string, status: number) =>
		new Response(message, {
			status,
			headers: {
				...headers,
				"Content-Type": "text/plain; charset=utf-8",
				"Set-Cookie": cookie(),
			},
		});
	const failure = notice(req.headers.get("accept-language") ?? undefined);
	if (!/^[a-f0-9]{64}$/.test(receipt)) return reply(failure, 400);
	if (!owner || !credential) {
		oauth.cancelar(receipt);
		return reply(failure, 401);
	}
	try {
		const session = mailboxSession(owner, credential);
		const recheck = async () => {
			const current = await panel.identify(credential);
			if (
				!current ||
				current.id !== session.tenant ||
				(current.user?.id ?? current.id) !== session.ownerId ||
				mailboxSession(current, credential).sessionHash !== session.sessionHash
			)
				throw Error();
		};
		const {
			tenant,
			ownerId,
			manager: binding,
			account,
			access_token,
		} = await oauth.concluir(receipt, session);
		await recheck();
		const context = get(tenant);
		const { mensagemAviso } = binding
			? await context.manager.callback(
					binding,
					account,
					access_token,
					ownerId,
					recheck,
				)
			: await context.add(
					{ ...account, ownerId },
					access_token,
					undefined,
					recheck,
				);
		return reply(
			[
				account.language === "en"
					? "Mailbox connected. Return to the dashboard and click Refresh."
					: account.language === "es-ES"
						? "Buzón conectado. Vuelve al panel y pulsa Actualizar."
						: "Conta conectada. Volte ao painel e clique em Atualizar.",
				account.language === "pt-BR" || !account.language ? mensagemAviso : "",
			]
				.filter(Boolean)
				.join("\n"),
			200,
		);
	} catch {
		return reply(failure, 400);
	}
}
