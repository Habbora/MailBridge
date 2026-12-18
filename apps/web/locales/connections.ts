export const en: Record<string, string> = {
	"O DNS não encontrou o servidor. Confira o nome do servidor IMAP informado pelo provedor.":
		"DNS could not resolve the server name. Check the IMAP server name provided by your email service.",
	"O MailBridge bloqueou o destino por segurança. Use o endereço público do servidor IMAP do provedor.":
		"MailBridge blocked this destination for security reasons. Use your provider’s public IMAP server address.",
	"A conexão segura falhou. Confirme com o provedor se o certificado é válido para esse servidor e se ele aceita TLS na porta 993.":
		"The secure connection failed. Ask your provider to confirm that the certificate is valid for this server and that the server supports TLS on port 993.",
	"O servidor demorou para responder. Tente novamente e, se persistir, confirme se a porta 993 está acessível.":
		"The server took too long to respond. Try again. If the problem persists, check that port 993 is reachable.",
	"A conexão foi recusada ou interrompida. Confira o servidor e confirme se o serviço IMAP está ativo na porta 993.":
		"The connection was refused or interrupted. Check the server address and confirm that IMAP is running on port 993.",
	"O servidor recusou a autenticação. Confira se o provedor pede o e-mail completo ou só o nome de usuário IMAP. Verifique a senha e, se necessário, use uma senha de aplicativo.":
		"The server rejected authentication. Check whether your provider requires the full email address or just the IMAP username. Verify the password and use an app password if required.",
	"Não foi possível consultar a INBOX. Confira no webmail se a caixa de entrada está disponível e se o usuário tem acesso a ela.":
		"Could not open INBOX. Sign in to webmail to check that the inbox is available and the user has access to it.",
	"Falha na autorização OAuth. Autorize novamente a conta no provedor e permita o acesso ao e-mail.":
		"OAuth authorization failed. Reauthorize the account with your provider and grant access to your email.",
	"Configuração inválida. Confira o e-mail, o servidor IMAP e o usuário de acesso antes de tentar novamente.":
		"Invalid settings. Check the email address, IMAP server and username before trying again.",
	"Não foi possível verificar a caixa. Tente novamente mais tarde. Se a falha persistir, informe ao suporte o horário da tentativa.":
		"Could not check the mailbox. Try again later. If it keeps failing, tell support when you tried to connect.",
	"Conexão de nova caixa": "New mailbox connection",
	"Edição da caixa": "Mailbox update",
	"Teste manual": "Manual test",
	"Monitoramento automático": "Automatic monitoring",
	"Autorização OAuth": "OAuth authorization",
	"Cadastro por link": "Setup via link",
	Sucesso: "Success",
	"Usuário personalizado": "Custom username",
	"E-mail como usuário": "Email as username",
	"Ver histórico de conexões": "View connection history",
	"Histórico de conexões": "Connection history",
	"Até 50 tentativas de conexão IMAP em horário local, inclusive antes de salvar a caixa. O teste não verifica o envio por SMTP.":
		"Up to 50 IMAP connection attempts in local time, including those made before saving a mailbox. This test does not check SMTP sending.",
	"Buscar no histórico": "Search connection history",
	"Filtrar por resultado": "Filter by result",
	"Todos os resultados": "All results",
	"Só falhas": "Failures only",
	"Só sucessos": "Successes only",
	"Nenhuma tentativa corresponde aos filtros.":
		"No attempts match the filters.",
	"Nenhuma tentativa registrada.": "No connection attempts recorded.",
	"Mostrar mais tentativas": "Show more attempts",
};

export const es: Record<string, string> = {
	"O DNS não encontrou o servidor. Confira o nome do servidor IMAP informado pelo provedor.":
		"El DNS no encontró el servidor. Comprueba el nombre del servidor IMAP que te ha facilitado tu proveedor.",
	"O MailBridge bloqueou o destino por segurança. Use o endereço público do servidor IMAP do provedor.":
		"MailBridge ha bloqueado este destino por seguridad. Usa la dirección pública del servidor IMAP de tu proveedor.",
	"A conexão segura falhou. Confirme com o provedor se o certificado é válido para esse servidor e se ele aceita TLS na porta 993.":
		"Ha fallado la conexión segura. Confirma con tu proveedor que el certificado es válido para este servidor y que el servidor admite TLS en el puerto 993.",
	"O servidor demorou para responder. Tente novamente e, se persistir, confirme se a porta 993 está acessível.":
		"El servidor ha tardado demasiado en responder. Inténtalo de nuevo. Si el problema persiste, comprueba que el puerto 993 es accesible.",
	"A conexão foi recusada ou interrompida. Confira o servidor e confirme se o serviço IMAP está ativo na porta 993.":
		"Se ha rechazado o interrumpido la conexión. Comprueba la dirección del servidor y confirma que IMAP está activo en el puerto 993.",
	"O servidor recusou a autenticação. Confira se o provedor pede o e-mail completo ou só o nome de usuário IMAP. Verifique a senha e, se necessário, use uma senha de aplicativo.":
		"El servidor ha rechazado la autenticación. Comprueba si tu proveedor requiere la dirección de correo completa o solo el nombre de usuario IMAP. Revisa la contraseña y, si es necesario, usa una contraseña de aplicación.",
	"Não foi possível consultar a INBOX. Confira no webmail se a caixa de entrada está disponível e se o usuário tem acesso a ela.":
		"No se ha podido abrir INBOX. Comprueba en el correo web que la bandeja de entrada está disponible y que el usuario tiene acceso a ella.",
	"Falha na autorização OAuth. Autorize novamente a conta no provedor e permita o acesso ao e-mail.":
		"Ha fallado la autorización de OAuth. Vuelve a autorizar la cuenta con tu proveedor y permite el acceso al correo.",
	"Configuração inválida. Confira o e-mail, o servidor IMAP e o usuário de acesso antes de tentar novamente.":
		"La configuración no es válida. Comprueba la dirección de correo, el servidor IMAP y el usuario antes de volver a intentarlo.",
	"Não foi possível verificar a caixa. Tente novamente mais tarde. Se a falha persistir, informe ao suporte o horário da tentativa.":
		"No se ha podido comprobar el buzón. Inténtalo de nuevo más tarde. Si el fallo persiste, indica al equipo de soporte a qué hora lo intentaste.",
	"Conexão de nova caixa": "Conexión de un nuevo buzón",
	"Edição da caixa": "Edición del buzón",
	"Teste manual": "Prueba manual",
	"Monitoramento automático": "Supervisión automática",
	"Autorização OAuth": "Autorización de OAuth",
	"Cadastro por link": "Registro mediante enlace",
	Sucesso: "Éxito",
	"Usuário personalizado": "Usuario personalizado",
	"E-mail como usuário": "Correo como usuario",
	"Ver histórico de conexões": "Ver historial de conexiones",
	"Histórico de conexões": "Historial de conexiones",
	"Até 50 tentativas de conexão IMAP em horário local, inclusive antes de salvar a caixa. O teste não verifica o envio por SMTP.":
		"Hasta 50 intentos de conexión IMAP en hora local, incluidos los anteriores a guardar el buzón. La prueba no comprueba el envío por SMTP.",
	"Buscar no histórico": "Buscar en el historial",
	"Filtrar por resultado": "Filtrar por resultado",
	"Todos os resultados": "Todos los resultados",
	"Só falhas": "Solo fallos",
	"Só sucessos": "Solo éxitos",
	"Nenhuma tentativa corresponde aos filtros.":
		"Ningún intento coincide con los filtros.",
	"Nenhuma tentativa registrada.": "No se han registrado intentos.",
	"Mostrar mais tentativas": "Mostrar más intentos",
};
