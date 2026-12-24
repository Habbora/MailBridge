export const endpoint = "https://mailbridge.habbora.com.br/mcp";
export type Localize = (pt: string, en: string, es: string) => string;
export const integrations = (l: Localize) => [
	{
		title: "OpenAI · Responses API",
		id: "openai",
		url: "https://developers.openai.com/api/docs/guides/tools-connectors-mcp",
		text: l(
			"No servidor, instale o pacote Python openai e defina OPENAI_API_KEY, OPENAI_MODEL e MAILBRIDGE_MCP_TOKEN. Escolha um modelo compatível com MCP. O exemplo limita as ferramentas e exige aprovação. Inspecione response.output antes de aprovar. Em cada nova requisição, forneça novamente a autorização.",
			"On the server, install the openai Python package and set OPENAI_API_KEY, OPENAI_MODEL and MAILBRIDGE_MCP_TOKEN. Choose an MCP-capable model. This example restricts the tools and requires approval. Inspect response.output before approving. Supply authorization with each new request.",
			"Instala el paquete openai de Python en el servidor y define OPENAI_API_KEY, OPENAI_MODEL y MAILBRIDGE_MCP_TOKEN. Elige un modelo compatible con MCP. El ejemplo limita las herramientas y exige aprobación. Revisa response.output antes de aprobar. Incluye la autorización en cada solicitud.",
		),
		code: `import os
from openai import OpenAI

response = OpenAI().responses.create(
    model=os.environ["OPENAI_MODEL"],
    tools=[{
        "type": "mcp",
        "server_label": "mailbridge",
        "server_url": "${endpoint}",
        "authorization": os.environ["MAILBRIDGE_MCP_TOKEN"],
        "allowed_tools": ["list_accounts", "search_messages", "read_message"],
        "require_approval": "always"
    }],
    input="List the authorized accounts without opening any messages."
)
print([item.type for item in response.output])`,
	},
	{
		title: "Claude Code",
		id: "claude",
		url: "https://code.claude.com/docs/en/mcp",
		text: l(
			"Defina a variável no ambiente que inicia o Claude Code. Salve a configuração em .mcp.json na raiz do projeto, aprove o servidor e confira a conexão com /mcp.",
			"Set the environment variable before launching Claude Code. Save the configuration in .mcp.json at the project root, approve the server and check the connection with /mcp.",
			"Define la variable de entorno antes de iniciar Claude Code. Guarda la configuración en .mcp.json en la raíz del proyecto, aprueba el servidor y comprueba la conexión con /mcp.",
		),
		code: JSON.stringify(
			{
				mcpServers: {
					mailbridge: {
						type: "http",
						url: endpoint,
						headers: { Authorization: "Bearer ${MAILBRIDGE_MCP_TOKEN}" },
					},
				},
			},
			null,
			2,
		),
	},
	{
		title: "Codex",
		id: "codex",
		url: "https://developers.openai.com/codex/mcp/",
		text: l(
			"Cadastre a URL sem variável de token. Se o navegador não abrir automaticamente, execute o segundo comando. Confira o endereço de retorno local e escolha as caixas permitidas.",
			"Add the URL without a token variable. If your browser does not open automatically, run the second command. Check the local callback address and select the allowed mailboxes.",
			"Añade la URL sin variable de token. Si el navegador no se abre automáticamente, ejecuta el segundo comando. Comprueba la dirección de retorno local y selecciona los buzones permitidos.",
		),
		code: `codex mcp add mailbridge --url ${endpoint}
codex mcp login mailbridge`,
	},
	{
		title: "n8n",
		id: "n8n",
		url: "https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.toolmcp/",
		text: l(
			"Conecte MCP Client Tool à entrada Tool do AI Agent. Selecione HTTP Streamable em uma versão compatível. Em Header Auth, salve o cabeçalho Authorization com o valor Bearer seguido de um espaço e do token. Em Tools to Include, selecione list_accounts, search_messages e read_message. Teste primeiro com uma caixa fictícia.",
			"Connect MCP Client Tool to the AI Agent’s Tool input. Select HTTP Streamable in a compatible version. Under Header Auth, save the Authorization header with Bearer, a space and the token. In Tools to Include, choose list_accounts, search_messages and read_message. Test with a sample mailbox first.",
			"Conecta MCP Client Tool a la entrada Tool de AI Agent. Selecciona HTTP Streamable en una versión compatible. En Header Auth, guarda la cabecera Authorization con Bearer, un espacio y el token. En Tools to Include, elige list_accounts, search_messages y read_message. Haz una primera prueba con un buzón de ejemplo.",
		),
		code: endpoint,
	},
];
export const curl = `curl -sS "${endpoint}" \\
  -H "Authorization: Bearer $MAILBRIDGE_MCP_TOKEN" \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
export const apiExample = `curl -sS https://mailbridge.habbora.com.br/api/estado \\
  -H "Authorization: Bearer $MAILBRIDGE_PANEL_SESSION" \\
  -H 'Content-Type: application/json' --data '{}'`;
export const routes = (l: Localize) => [
	[
		"login",
		"email, password, newPassword?",
		l(
			"Retorna session e role no fluxo Bearer. HTTP 428 com changePassword exige repetir a chamada com a senha inicial em password e outra de 12 a 256 caracteres em newPassword. Nenhuma sessão é emitida antes da troca.",
			"Bearer clients receive session and role. HTTP 428 with changePassword requires a retry with the initial password in password and a different 12–256 character password in newPassword. No session is issued until the change succeeds.",
			"Los clientes Bearer reciben session y role. HTTP 428 con changePassword exige repetir la solicitud con la contraseña inicial en password y otra de 12 a 256 caracteres en newPassword. La sesión se inicia tras el cambio.",
		),
	],
	[
		"cadastro",
		"email, password",
		l(
			"Cadastro público no painel com X-MailBridge igual a panel. Use uma senha de 12 a 256 caracteres. Se a resposta for 202, confirme o e-mail antes de entrar.",
			"Register in the browser with X-MailBridge set to panel and a password of 12 to 256 characters. For a 202 response, verify your email before signing in.",
			"Regístrate en el navegador con X-MailBridge igual a panel y una contraseña de 12 a 256 caracteres. Si recibes un 202, confirma el correo antes de entrar.",
		),
	],
	[
		"logout",
		"—",
		l("Encerra a sessão.", "End the session.", "Cierra la sesión."),
	],
	[
		"estado",
		"screen?",
		l(
			'Lista contas, agentes, propostas, modelos, uso e histórico. Use screen="history" para consultar as operações e os últimos 500 envios do titular em envios.',
			'List accounts, agents, proposals, templates, usage and history. Set screen="history" for recent operations and the owner’s last 500 outgoing messages in envios.',
			'Lista cuentas, agentes, propuestas, plantillas, consumo e historial. Usa screen="history" para consultar las operaciones y los últimos 500 envíos del titular en envios.',
		),
	],
	[
		"rastreamento",
		"conta, ativo",
		l(
			"Ativa ou desativa o acompanhamento de aberturas para uma caixa SMTP do titular. Começa desligado. Desativar também interrompe novos sinais de mensagens anteriores.",
			"Enable or disable open signals for an SMTP mailbox you own. Off by default. Disabling also stops new signals from earlier messages.",
			"Activa o desactiva el seguimiento de aperturas de un buzón SMTP propio. Desactivado por defecto. Desactivarlo también detiene las señales nuevas de mensajes anteriores.",
		),
	],
	[
		"conta",
		"email, host, senha, smtp?, porta?",
		l(
			"Valida o IMAP com TLS na porta 993 e conecta a caixa. SMTP opcional em 587 ou 465. O campo avisoConexao informa o estado do aviso de segurança. Uma falha no aviso não desfaz a conexão.",
			"Check IMAP with TLS on port 993 and connect the mailbox. SMTP is optional on port 587 or 465. Check avisoConexao for the security alert status. A failed alert does not disconnect the mailbox.",
			"Comprueba IMAP con TLS en el puerto 993 y conecta el buzón. SMTP es opcional en el puerto 587 o 465. Consulta el estado del aviso de seguridad en avisoConexao. Un fallo en el aviso no desconecta el buzón.",
		),
	],
	[
		"conta/editar",
		"id, email, host, senha?, smtp?, porta?",
		l(
			"Revogue os agentes antes de trocar o endereço ou servidor e informe a senha novamente.",
			"Revoke agent access before changing the address or server and enter the password again.",
			"Revoca el acceso de los agentes antes de cambiar la dirección o el servidor y vuelve a indicar la contraseña.",
		),
	],
	[
		"teste",
		"id",
		l(
			"Consulta o estado da INBOX.",
			"Check INBOX status.",
			"Consulta el estado de INBOX.",
		),
	],
	[
		"pastas",
		"conta",
		l(
			"Lista caminhos disponíveis e funções especiais do servidor. Exige sessão do painel.",
			"List available paths and server folder roles. Requires a dashboard session.",
			"Lista las rutas disponibles y las funciones especiales del servidor. Requiere una sesión del panel.",
		),
	],
	[
		"avisos/configurar",
		"conta, ativo, assuntos, remetentes, desde?",
		l(
			"Configura o monitor. Use um UUID de conta, um booleano, duas listas de textos e uma data UTC opcional. A primeira verificação ignora o histórico.",
			"Configure monitoring with an account UUID, a boolean, two string arrays and an optional UTC date. The first check skips older messages.",
			"Configura la supervisión con el UUID de la cuenta, un booleano, dos listas de texto y una fecha UTC opcional. La primera comprobación omite los mensajes anteriores.",
		),
	],
	[
		"avisos",
		"conta, before?",
		l(
			"Retorna até 50 avisos recentes em items. Se more for verdadeiro, envie o seq do último item como before.",
			"Return up to 50 recent alerts in items. If more is true, pass the last item’s seq as before.",
			"Devuelve hasta 50 avisos recientes en items. Si more es verdadero, pasa el seq del último elemento en before.",
		),
	],
	[
		"oauth",
		"provider, email",
		l(
			"Exige o cookie de sessão do painel e X-MailBridge: panel. Use google ou microsoft e conclua a autorização no mesmo navegador e na mesma sessão. Não compartilhe o link de autorização.",
			"Requires the dashboard session cookie and X-MailBridge: panel. Use google or microsoft and complete authorization in the same browser and session. Keep the authorization link private.",
			"Requiere la cookie de sesión del panel y X-MailBridge: panel. Usa google o microsoft y completa la autorización en el mismo navegador y la misma sesión. No compartas el enlace de autorización.",
		),
	],
	[
		"modelo",
		"id?, nome, host, smtp?, porta?",
		l(
			"Cria ou atualiza um modelo pessoal de provedor.",
			"Create or update a personal provider template.",
			"Crea o actualiza una plantilla personal de proveedor.",
		),
	],
	[
		"modelo/remover",
		"id",
		l(
			"Remove apenas o modelo.",
			"Remove only the template.",
			"Elimina solo la plantilla.",
		),
	],
	[
		"agente",
		"nome, contas, gerenciar?, permissoes?, pastas?, especiais?",
		l(
			"Use UUIDs em contas. Em permissoes, associe cada UUID às ações da caixa. Em pastas, associe cada UUID aos caminhos exatos. O padrão é INBOX. Em especiais, indique rascunhos e lixeira por UUID com caminhos autorizados distintos quando necessário. Guarde chave na criação.",
			"Use UUIDs in contas. Map each UUID to its actions in permissoes and exact paths in pastas. INBOX is the default. When needed, map each UUID to distinct authorized rascunhos and lixeira paths in especiais. Save chave when creating the agent.",
			"Usa UUID en contas. Asocia cada UUID a las acciones del buzón en permissoes y a las rutas exactas en pastas. El valor predeterminado es INBOX. Si hace falta, indica en especiais rutas autorizadas distintas para rascunhos y lixeira por UUID. Guarda chave al crear el agente.",
		),
	],
	[
		"remover",
		"id",
		l(
			"Desconecta uma conta ou revoga um agente e remove propostas relacionadas.",
			"Disconnect an account or revoke an agent and remove related proposals.",
			"Desconecta una cuenta o revoca un agente y elimina las propuestas relacionadas.",
		),
	],
	[
		"decidir",
		"id, aprovar, operacao?, autorizarPasta?",
		l(
			"Revise a prévia em estado. Ao aprovar uma operação IMAP, copie operacao. Se a proposta indicar autorizarPasta, envie autorizarPasta=true somente após confirmar o novo acesso. Para envio SMTP, omita os dois campos. A aprovação altera a caixa ou envia e-mail real. Confira resultado.parcial antes de repetir.",
			"Review the preview in estado. Copy operacao when approving IMAP changes. If the proposal specifies autorizarPasta, send autorizarPasta=true only after confirming the new access. For SMTP, omit both fields. Approval changes the mailbox or sends real email. Check resultado.parcial before retrying.",
			"Revisa la vista previa en estado. Copia operacao al aprobar cambios IMAP. Si la propuesta indica autorizarPasta, envía autorizarPasta=true solo tras confirmar el nuevo acceso. Para SMTP, omite ambos campos. Aprobar modifica el buzón o envía correo real. Comprueba resultado.parcial antes de repetir.",
		),
	],
	[
		"usuarios",
		"—",
		l(
			"Lista usuários do espaço. Exige administrador.",
			"List workspace users. Admin access required.",
			"Lista los usuarios del espacio. Requiere permisos de administración.",
		),
	],
	[
		"usuarios/criar",
		"email, role, password?",
		l(
			"Exige administrador. Use admin ou operator. Com envio de convites, omita password para o titular criar a senha por e-mail. Sem esse serviço, informe a senha inicial.",
			"Admin access required. Use admin or operator. When invitations are available, omit password so the owner sets it by email. Otherwise, supply an initial password.",
			"Requiere permisos de administración. Usa admin u operator. Con las invitaciones activadas, omite password para que el titular cree su contraseña por correo. En caso contrario, indica la contraseña inicial.",
		),
	],
	[
		"usuarios/editar",
		"id, role?, active?",
		l(
			"Exige administrador. Altere o perfil ou o estado de outro usuário e invalide suas sessões. Só o titular pode alterar ou recuperar a senha.",
			"Admin access required. Change another user's role or active status and revoke their sessions. Only the owner can change or reset their password.",
			"Requiere permisos de administración. Modifica el perfil o el estado de otro usuario e invalida sus sesiones. Solo el titular puede cambiar o recuperar su contraseña.",
		),
	],
	[
		"senha",
		"current, password",
		l(
			"Troca a senha local do usuário. Use de 12 a 256 caracteres.",
			"Change your local password. Use 12 to 256 characters.",
			"Cambia tu contraseña local. Usa de 12 a 256 caracteres.",
		),
	],
	[
		"platform/status",
		"—",
		l(
			"Consulta o plano e as franquias mensais do usuário no painel web.",
			"Check your plan and monthly quotas in the browser dashboard.",
			"Consulta tu plan y las cuotas mensuales en el panel web.",
		),
	],
];
