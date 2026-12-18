import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hash } from "../../packages/core/crypto";
import type { Mailbox } from "../../packages/core/models";
import { noticeLanguage } from "../../packages/db/platform-language";
import type { AccountInput, Sender, TenantContext } from "./context";

export const noticeMessages = {
	enfileirado: "Aviso de conexão na fila de entrega.",
	enviado: "Enviamos um aviso de segurança para a caixa conectada.",
	sem_smtp:
		"O aviso de segurança não foi enviado porque não há servidor SMTP configurado.",
	falha:
		"Não foi possível confirmar o envio do aviso de segurança. Confira o acesso SMTP.",
	ja_conectada: "",
};

function securityNotice(locale: Mailbox["language"], when: Date) {
	const language = noticeLanguage(locale);
	const date = when.toLocaleString(language === "en" ? "en-GB" : language, {
		timeZone: "UTC",
	});
	if (language === "en")
		return {
			assunto: "Your email account was connected to MailBridge",
			texto: [
				`This email account was connected to MailBridge on ${date} (UTC).`,
				"If you made this connection, no action is needed.",
				"If you don't recognise the connection, open your email provider's official app or website. Change your account password immediately and revoke any app passwords and access you don't recognise.",
				"This is an automated message. Do not reply with passwords or security codes.",
			].join("\n\n"),
		};
	if (language === "es-ES")
		return {
			assunto: "Tu cuenta de correo se ha conectado a MailBridge",
			texto: [
				`Esta cuenta de correo se ha conectado a MailBridge el ${date} (UTC).`,
				"Si has realizado esta conexión, no tienes que hacer nada.",
				"Si no reconoces la conexión, abre la aplicación o el sitio web oficial de tu proveedor de correo. Cambia de inmediato la contraseña de la cuenta y revoca las contraseñas de aplicación y los accesos que no reconozcas.",
				"Este mensaje es automático. No respondas con contraseñas ni códigos de seguridad.",
			].join("\n\n"),
		};
	return {
		assunto: "Sua conta de e-mail foi conectada ao MailBridge",
		texto: [
			`Esta conta de e-mail foi conectada ao MailBridge em ${date} (UTC).`,
			"Se você fez essa conexão, nenhuma ação é necessária.",
			"Se não reconhecer a conexão, abra o aplicativo ou o site oficial do seu provedor de e-mail. Troque a senha da conta imediatamente e revogue as senhas de aplicativo e os acessos que não reconhecer.",
			"Esta mensagem é automática. Não responda com senhas ou códigos de segurança.",
		].join("\n\n"),
	};
}

export function connectionNotices(
	send: Sender,
	limits: TenantContext["uso"],
	env: Record<string, string | undefined> = process.env,
) {
	// A user-controlled IMAP server cannot be trusted to establish ownership
	// of an arbitrary recipient address for the installation's SMTP account.
	const trusted = new Set(
		(env.MAILBRIDGE_NOTICE_IMAP_HOSTS ?? "")
			.split(",")
			.map((host) => host.trim().toLowerCase())
			.filter(Boolean),
	);
	const platform = trusted.size
		? z
				.object({
					smtp: z.hostname(),
					porta: z.coerce
						.number()
						.pipe(z.union([z.literal(465), z.literal(587)])),
					email: z.email(),
					senha: z.string().min(1),
				})
				.safeParse({
					smtp: env.MAILBRIDGE_NOTICE_SMTP_HOST,
					porta: env.MAILBRIDGE_NOTICE_SMTP_PORT || 587,
					email: env.MAILBRIDGE_NOTICE_EMAIL,
					senha: env.MAILBRIDGE_NOTICE_PASSWORD,
				})
		: undefined;
	if (platform && !platform.success)
		throw Error("Confira a configuração SMTP de avisos do MailBridge.");
	const sender = platform?.data;
	return async function connectionNotice(
		{ repo, tenant }: TenantContext,
		account: Mailbox,
		accessToken: string | undefined,
	): Promise<"enfileirado" | "enviado" | "sem_smtp" | "falha"> {
		const { id, email, host, smtp, porta, senha } = account;
		const from: AccountInput =
			sender &&
			trusted.has(host.toLowerCase()) &&
			(!account.usuario || account.usuario === email)
				? { ...sender, host: sender.smtp }
				: {
						id,
						email,
						host,
						smtp,
						porta,
						...(accessToken
							? { access_token: accessToken }
							: { senha, usuario: account.usuario }),
					};
		if (!from.smtp) return "sem_smtp";
		const quando = new Date();
		let ok = false;
		try {
			if (!from.senha && !from.access_token)
				throw Error("Credencial SMTP ausente");
			// Keep a stable limit across disconnects, spaces and new mailbox IDs.
			await limits.consumir("aviso-conexao", hash(email.toLowerCase()), 3);
			await send(from, {
				id: randomUUID(),
				agente: "MailBridge",
				conta: id,
				para: email,
				...securityNotice(account.language, quando),
			});
			ok = true;
		} catch {
			// SMTP errors may include credentials. Record only the delivery status.
		}
		await repo
			.log(tenant, {
				ownerId: account.ownerId ?? tenant,
				mailboxId: id,
				quando: quando.toISOString(),
				agente: "MailBridge",
				acao: "Aviso de conexão",
				conta: email,
				ok,
			})
			.catch(() => {
				console.error(
					"Não foi possível registrar o resultado do aviso de conexão.",
				);
			});
		return ok ? "enviado" : "falha";
	};
}
