export const endpoint = "https://mailbridge.habbora.com.br/mcp";
export const integrations = [
	{
		title: "OpenAI · Responses API",
		id: "openai",
		url: "https://developers.openai.com/api/docs/guides/tools-connectors-mcp",
		text: "No servidor, instale o pacote Python openai e defina OPENAI_API_KEY, OPENAI_MODEL e MAILBRIDGE_MCP_TOKEN. Escolha um modelo compatível com MCP. O exemplo limita as ferramentas e exige aprovação. Inspecione response.output antes de aprovar. Em cada nova requisição, forneça novamente a autorização.",
		code: `import os
from openai import OpenAI

response = OpenAI().responses.create(
    model=os.environ["OPENAI_MODEL"],
    tools=[{
        "type": "mcp",
        "server_label": "mailbridge",
        "server_url": "${endpoint}",
        "authorization": os.environ["MAILBRIDGE_MCP_TOKEN"],
        "allowed_tools": ["contas", "buscar", "ler"],
        "require_approval": "always"
    }],
    input="Liste as contas autorizadas sem abrir mensagens."
)
print([item.type for item in response.output])`,
	},
	{
		title: "Claude Code",
		id: "claude",
		url: "https://code.claude.com/docs/en/mcp",
		text: "Defina a variável no ambiente que inicia o Claude Code. Salve a configuração em .mcp.json na raiz do projeto, aprove o servidor e confira a conexão com /mcp.",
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
		text: "Inclua este bloco em ~/.codex/config.toml. Defina a variável antes de iniciar o Codex. Execute codex mcp list para conferir o registro e peça a lista de contas de teste.",
		code: `[mcp_servers.mailbridge]
url = "${endpoint}"
bearer_token_env_var = "MAILBRIDGE_MCP_TOKEN"
enabled_tools = ["contas", "buscar", "ler"]`,
	},
	{
		title: "n8n",
		id: "n8n",
		url: "https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.toolmcp/",
		text: "Conecte MCP Client Tool à entrada Tool do AI Agent. Selecione HTTP Streamable em uma versão compatível. Em Header Auth, salve o cabeçalho Authorization com o valor Bearer seguido de um espaço e do token. Em Tools to Include, selecione contas, buscar e ler. Teste primeiro com uma caixa fictícia.",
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
export const routes = [
	[
		"login",
		"email, password",
		"Autentica um usuário. Retorna session e role no fluxo Bearer.",
	],
	["logout", "—", "Encerra a sessão."],
	[
		"estado",
		"—",
		"Lista contas, agentes, propostas, modelos, uso e histórico do espaço.",
	],
	[
		"conta",
		"email, host, senha, smtp?, porta?",
		"Testa o IMAP e conecta a caixa. TLS 993. SMTP opcional em 587 ou 465.",
	],
	[
		"conta/editar",
		"id, email, host, senha?, smtp?, porta?",
		"Preserva os vínculos. Informe a senha ao mudar de endereço ou servidor.",
	],
	["teste", "id", "Consulta o estado da INBOX."],
	[
		"avisos/configurar",
		"conta, ativo, assuntos, remetentes, desde?",
		"Configura o monitor. Use um UUID de conta, um booleano, duas listas de textos e uma data UTC AAAA-MM-DD opcional. A primeira verificação ignora o histórico.",
	],
	[
		"avisos",
		"conta, before?",
		"Retorna até 50 avisos recentes em items. Se more for verdadeiro, envie o seq do último item como before.",
	],
	[
		"oauth",
		"provider, email",
		"Retorna url para autorização no navegador. Use google ou microsoft.",
	],
	[
		"modelo",
		"id?, nome, host, smtp?, porta?",
		"Cria um modelo ou atualiza o modelo identificado.",
	],
	["modelo/remover", "id", "Remove apenas o modelo."],
	[
		"agente",
		"nome, contas, ler, anexos?, enviar?",
		"Recebe uma lista de IDs de caixas e permissões booleanas. Guarde chave na criação.",
	],
	[
		"remover",
		"id",
		"Desconecta uma conta ou revoga um agente e remove propostas relacionadas.",
	],
	[
		"decidir",
		"id, aprovar",
		"Aprova ou recusa uma proposta. true pode enviar e-mail real.",
	],
	["usuarios", "—", "Lista usuários do espaço. Exige administrador."],
	[
		"usuarios/criar",
		"email, password, role",
		"Cria um usuário. Perfis admin e operator. Exige administrador.",
	],
	[
		"usuarios/editar",
		"id, role?, active?, password?",
		"Altera outro usuário e invalida sessões. Exige administrador.",
	],
	[
		"senha",
		"current, password",
		"Troca a própria senha de usuário local. Use de 12 a 256 caracteres.",
	],
];
