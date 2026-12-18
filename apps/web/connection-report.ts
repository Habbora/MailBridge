import type { ConnectionAttempt } from "../../packages/core/models";
import { t } from "./i18n";

export function connectionMessage(
	motivo: NonNullable<ConnectionAttempt["motivo"]>,
): string {
	switch (motivo) {
		case "dns":
			return t(
				"O DNS não encontrou o servidor. Confira o nome do servidor IMAP informado pelo provedor.",
			);
		case "bloqueado":
			return t(
				"O MailBridge bloqueou o destino por segurança. Use o endereço público do servidor IMAP do provedor.",
			);
		case "tls":
			return t(
				"A conexão segura falhou. Confirme com o provedor se o certificado é válido para esse servidor e se ele aceita TLS na porta 993.",
			);
		case "timeout":
			return t(
				"O servidor demorou para responder. Tente novamente e, se persistir, confirme se a porta 993 está acessível.",
			);
		case "conexao":
			return t(
				"A conexão foi recusada ou interrompida. Confira o servidor e confirme se o serviço IMAP está ativo na porta 993.",
			);
		case "autenticacao":
			return t(
				"O servidor recusou a autenticação. Confira se o provedor pede o e-mail completo ou só o nome de usuário IMAP. Verifique a senha e, se necessário, use uma senha de aplicativo.",
			);
		case "inbox":
			return t(
				"Não foi possível consultar a INBOX. Confira no webmail se a caixa de entrada está disponível e se o usuário tem acesso a ela.",
			);
		case "oauth":
			return t(
				"Falha na autorização OAuth. Autorize novamente a conta no provedor e permita o acesso ao e-mail.",
			);
		case "configuracao":
			return t(
				"Configuração inválida. Confira o e-mail, o servidor IMAP e o usuário de acesso antes de tentar novamente.",
			);
		default:
			return t(
				"Não foi possível verificar a caixa. Tente novamente mais tarde. Se a falha persistir, informe ao suporte o horário da tentativa.",
			);
	}
}
