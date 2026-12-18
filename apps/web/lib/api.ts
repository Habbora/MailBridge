import { t, locale, languages } from "../i18n";
import type { ConnectionAttempt } from "../../../packages/core/models";
export class ConnectionError extends Error {
	constructor(
		readonly motivo: NonNullable<ConnectionAttempt["motivo"]>,
		fallback: string,
	) {
		super(fallback);
	}
}
export async function api(path: string, data: unknown = {}, token = "") {
	if (path === "anexar") {
		const { file, conta, id } = data as {
			file: File;
			conta: string;
			id: string;
		};
		const upload = await fetch("/api/attachments/upload", {
			method: "POST",
			headers: {
				"X-MailBridge": "panel",
				"X-Mailbox": conta,
				"X-Filename": encodeURIComponent(file.name),
				"Content-Type": file.type || "application/octet-stream",
			},
			body: file,
		});
		if (!upload.ok) throw Error(t("Falha ao anexar arquivo."));
		data = { id, attachmentId: (await upload.json()).id };
	}
	const response = await fetch("/api/" + path, {
		method: "POST",
		headers: {
			...(path === "token" ? { Authorization: "Bearer " + token } : {}),
			"X-MailBridge": "panel",
			"X-MailBridge-Language": locale,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(data),
	});
	const result = await response.json();
	if (
		response.status === 428 &&
		path === "login" &&
		result.changePassword === true
	)
		return { changePassword: true };
	if (response.status === 401 && path === "sessao") return null;
	if (
		response.status === 401 &&
		!["login", "cadastro", "token", "senha"].includes(path)
	)
		location.reload();
	if (!response.ok) {
		const reason = result.erro || "Token inválido.";
		if (
			typeof result.motivo === "string" &&
			["conta", "conta/editar", "teste"].includes(path)
		)
			throw new ConnectionError(result.motivo, reason);
		if (
			response.status === 429 &&
			typeof result.aguarde === "number" &&
			reason.startsWith("Limite de uso")
		)
			throw Error(
				t("Limite de uso atingido. Tente novamente em {seconds} s.", {
					seconds: result.aguarde,
				}),
			);
		const translated = t(reason);
		throw Error(
			locale !== "pt-BR" &&
				translated === reason &&
				!Object.hasOwn(languages[locale].messages, reason)
				? t(
						"Não foi possível confirmar a operação. Confira a caixa antes de tentar novamente.",
					)
				: translated,
		);
	}
	return result;
}
export const date = (s: string) => new Date(s).toLocaleString(locale);
