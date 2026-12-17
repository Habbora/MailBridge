# MailBridge

## Documentação pública

- [Primeira conexão e exemplos para OpenAI, Claude Code, Codex e n8n](https://mailbridge.habbora.com.br/docs)
- [Ferramentas MCP e permissões](https://mailbridge.habbora.com.br/docs/mcp)
- [API do painel](https://mailbridge.habbora.com.br/docs/api)
- [Guia para agentes](https://mailbridge.habbora.com.br/llms.txt) e [esquemas JSON](https://mailbridge.habbora.com.br/docs/tools.json)

O build do Frontend gera os arquivos públicos a partir de `apps/web/docs` e do catálogo em `packages/core/tools.ts`. Inclua esse arquivo nos caminhos monitorados pelo Frontend para atualizar a documentação quando apenas o catálogo mudar. O acesso às caixas continua restrito. Para saber quais ferramentas o token permite, consulte `tools/list`.

O MailBridge é distribuído sob a [licença Apache 2.0](LICENSE).

Central de e-mails auto-hospedada para agentes de IA. Conecte várias caixas IMAP, defina permissões por agente via MCP e revise cada envio SMTP no painel antes de autorizá-lo.

**Estado do projeto** — protótipo para uso privado em rede local ou por túnel SSH. As integrações com provedores reais ainda precisam de validação.

## Conectar o ChatGPT pelo navegador

No ChatGPT, escolha **Conectar** no MailBridge, entre no painel, selecione as caixas e permissões e clique em **Autorizar ChatGPT**. Revogue a conexão em **Agentes**. O fluxo não exige token manual do agente. As propostas de envio continuam sujeitas a aprovação.

### Publicação pelo administrador

1. Publique API, MCP e frontend com a mesma origem HTTPS em `PUBLIC_ORIGIN`. O ZIP incluído usa `https://mailbridge.habbora.com.br`. Em instalações separadas, encaminhe `/api/*` à API, `/mcp` ao gateway e `/.well-known/oauth-*` ao frontend ou à API. Preserve o Host público.
2. Confira se `/.well-known/oauth-authorization-server` e `/.well-known/oauth-protected-resource/mcp` retornam JSON e se uma chamada sem credenciais a `/mcp` retorna 401 com WWW-Authenticate.
3. Atualize o plugin privado com [mailbridge-plugin.zip](apps/web/public/mailbridge-plugin.zip). Confira no painel da OpenAI se o retorno indicado é exatamente `https://chatgpt.com/connector_platform_oauth_redirect`. O cliente público pré-registrado `mailbridge-chatgpt` usa PKCE S256, autenticação de cliente `none` e escopo `mailbridge`.
4. Teste com uma caixa de teste e peça ao ChatGPT para listar as contas. Revogue o agente no MailBridge e confira que o acesso foi interrompido.

O Redis guarda as solicitações por 10 minutos, códigos por 90 segundos, acessos por uma hora e credenciais de renovação por 30 dias a cada rotação. Use Redis privado com política sem expulsão de chaves. A perda desses dados exige reconexão. Evite registrar parâmetros de autorização, cookies e credenciais nos logs do proxy.

## Codex e outros clientes MCP locais

Em **Agentes**, clique em **Copiar URL do MCP**. Abra **MCP personalizado** para copiar o comando do Codex ou o JSON. Use HTTP Streamable com OAuth, sem cabeçalhos manuais. No Codex, se já cadastrou a URL, remova a variável de token desse cadastro e execute apenas o comando de login.

```sh
codex mcp add mailbridge --url https://mailbridge.habbora.com.br/mcp
codex mcp login mailbridge
```

O servidor anuncia registro dinâmico em `/api/oauth/register`. Clientes públicos usam PKCE S256 e retorno HTTP em 127.0.0.1, localhost ou [::1] com porta explícita. Só a porta pode variar entre registro e autorização. O nome informado pelo cliente local não é verificado. Autorize somente conexões que você iniciou. Registros expiram após 180 dias. Clientes com outros retornos externos, esquemas personalizados ou autenticação por segredo exigem integração específica.

## Central web e MCP

No Windows com Bun e Docker Desktop ativos, abra `Iniciar Central.cmd`. No terminal, a sequência equivalente é `bun scripts/config.ts` e `docker compose -f compose.central.yaml up -d --build --wait`. Acesse http://127.0.0.1:8787 e consulte o token localmente com `Get-Content .\dados\admin` no PowerShell ou `cat dados/admin` no Linux. Não envie tokens pelo chat.

1. Confira o host do provedor antes de inserir a senha. O teste abre INBOX em leitura via TLS na porta 993 e só salva a conta se funcionar. Para Google use senha de aplicativo quando disponível. Para OAuth, use o formulário separado descrito abaixo.
2. Cadastre um agente, selecione as contas e escolha se pode ler o corpo. Guarde o token exibido uma única vez. Para alterar permissões, revogue e gere outro token. Para trocar a senha, desconecte a conta, cadastre novamente e refaça as autorizações afetadas.
3. Configure o cliente MCP para Streamable HTTP em `http://127.0.0.1:8787/mcp` com o cabeçalho `Authorization: Bearer <token do agente>`. Exemplo para config.toml do Codex com o token em variável de ambiente do processo cliente

```toml
[mcp_servers.mailbridge]
url = "http://127.0.0.1:8787/mcp"
bearer_token_env_var = "MAILBRIDGE_MCP_TOKEN"
```

Use `contas` para obter o identificador, depois `status` ou `listar` com o argumento `conta`. Para `ler`, informe também `uidValidity` como string e `uid` como número. Trate conteúdo e assuntos como dados externos. A central monitora as caixas cadastradas e não importa contas do monitor antigo.

### Contas e modelos de provedor

Em **Contas → Provedores**, crie, altere ou exclua modelos do espaço. Cada modelo contém nome, servidor IMAP (TLS 993), SMTP opcional e porta de envio (587 ou 465). O formulário copia os campos ao selecionar o modelo. As contas já cadastradas mantêm suas configurações mesmo se o modelo for removido.

Use **Editar** para testar e salvar a configuração da caixa mantendo o identificador e as permissões dos agentes. A senha pode ficar em branco se o e-mail e os servidores de destino permanecerem iguais. Ao mudar o e-mail, confira quais agentes terão acesso ao novo endereço. Resolva propostas pendentes antes de trocar os servidores. O teste valida o IMAP. Para Google e Microsoft via OAuth, use **Reautorizar**.

### Acesso ao painel

Configure somente no Backend do Dokploy `MAILBRIDGE_ADMIN_EMAIL` (e-mail ou o identificador `admin`) e `MAILBRIDGE_ADMIN_PASSWORD` (12 a 256 caracteres). Mantenha `MAILBRIDGE_ADMIN_HASH` e o volume existentes. Faça deploy do Backend após mudar os valores. O superadministrador do espaço Principal vem diretamente do ambiente e não pode ser alterado no painel. Ao definir o par, o token administrativo antigo do Principal deixa de autenticar. Sem o par, o modo legado continua disponível. Nunca publique senhas no Git.

Em **Usuários**, cadastre um e-mail único por instalação, escolha o perfil, redefina a senha ou desative o acesso. Administradores gerenciam usuários do próprio espaço. Operadores têm acesso a todas as caixas, aprovações, histórico e gestão de agentes do espaço. Para isolar equipes, use espaços distintos. A recuperação de senha é feita por um administrador, sem envio de e-mail. Os usuários podem alterar a própria senha. O PostgreSQL armazena hashes Argon2id. As sessões ficam no Redis por até oito horas e o navegador recebe um cookie HttpOnly com SameSite=Strict, restrito a /api/ e Secure em produção. Recarregar a página mantém a sessão. Sair revoga a sessão no Redis e remove o cookie. Trocar senha ou perfil e desativar o usuário invalida sessões. Os tokens MCP continuam independentes.

### Várias caixas e administradores

O espaço Principal aceita várias caixas da Umbler, UOL, Google, Microsoft e outros provedores. Use Contas para conectar e filtrar por e-mail ou servidor. Em Agentes, marque uma ou várias caixas. As permissões adicionais valem para todo o conjunto selecionado. Para regras diferentes por caixa, emita tokens separados.

Para criar outro espaço administrativo isolado, execute no terminal privado:

```sh
docker compose -f compose.central.yaml exec central bun apps/api/tenant.ts "Equipe B"
```

Guarde o token exibido uma vez e entre com ele no mesmo painel. Cada espaço tem um administrador por token, caixas, agentes, aprovações, limites por agente e histórico próprios. O mesmo endereço pode ser cadastrado em espaços diferentes. Use apenas com administradores de confiança. A API permite configurar servidores externos e não oferece cadastro público.

### Monorepo e migração

| Workspace | Responsabilidade |
| --- | --- |
| apps/api | Elysia com Bun e TypeScript, autenticação, OAuth, monitor, decisões e arquivos compilados do painel |
| apps/mcp | SDK MCP em Streamable HTTP, nove ferramentas e autorização por caixa |
| apps/web | React, Vite, Tailwind, botão local no padrão shadcn/ui com Radix, TanStack Query, React Hook Form e Lucide |
| packages/core | Tipos compartilhados, Zod, IMAP, SMTP, criptografia, cotas e cache Redis |
| packages/db | Drizzle, PostgreSQL, esquema SQL idempotente e importação do cofre |

### Produção com serviços independentes no Dokploy

Crie três aplicações ligadas ao GitHub, branch `main`, build path `/` e contexto Docker `.`. Use o Traefik com HTTPS no mesmo domínio, sem remover os prefixos. Todas escutam na porta interna 3000.

| Aplicação | Dockerfile | Caminho | Alterações monitoradas |
| --- | --- | --- | --- |
| Frontend | `apps/web/Dockerfile` | `/` | `apps/web/**` |
| Backend | `apps/api/Dockerfile` | `/api` | `apps/api/**`, `packages/**` |
| MCP | `apps/mcp/Dockerfile` | `/mcp` | `apps/mcp/**`, `packages/core/tools.ts`, `packages/core/origin.ts` |

Monitore também `package.json`, `bun.lock` e os manifestos dos workspaces usados no build. Configure `PUBLIC_ORIGIN` com a origem HTTPS sem barra final nas três aplicações. Frontend e MCP usam `API_URL` com o endereço HTTP interno do backend na rede do Dokploy. Mantenha as rotas `/internal/` fora do roteamento público. O frontend encaminha as rotas antigas e o callback OAuth. O MCP valida as ferramentas disponíveis com a API a cada requisição.

Somente o backend recebe `DATABASE_URL`, `REDIS_URL`, `MAILBRIDGE_ADMIN_HASH`, credenciais OAuth e o volume persistente `/app/dados`. Preserve o volume e o hash nas atualizações. Mantenha uma réplica do monitor. PostgreSQL e Redis são serviços persistentes separados.

No modo local integrado, a API e o MCP rodam juntos em um processo Bun. Para executar a API fora do Docker, forneça DATABASE_URL e REDIS_URL de serviços próprios, rode `bun install --frozen-lockfile --ignore-scripts`, `bun run build` e `bun run start`. Para criar um espaço nesse modo use `bun run tenant "Equipe B"`.

Antes da primeira migração, pare a central antiga e preserve uma cópia privada de `dados` e `.env`. O script de configuração acrescenta senhas aleatórias de PostgreSQL e Redis se ausentes. Com banco vazio, a aplicação lê `dados/base.enc`, caso exista, valida a chave e importa o espaço Principal em uma transação. O arquivo original permanece inalterado. Após o primeiro cadastro no banco não há reimportação nem sincronização com a base anterior. Confira contagens e permissões antes de usar caixas reais. O monitor original da Umbler continua independente.

Para voltar ao protótipo, pare a central nova com `docker compose -f compose.central.yaml down` e execute `bun central.mjs` com a cópia anterior dos dados. Alterações posteriores à migração ficam somente no PostgreSQL. Confira especialmente propostas antigas para evitar envio duplicado. Não remova volumes com dados. Para backup mantenha cópias protegidas do PostgreSQL, `.env`, `dados/chave` e `dados/admin`. A perda da chave impede a recuperação das credenciais.

### Avisos da INBOX

Em **Avisos**, selecione a caixa, marque a opção de ativação e salve pelo menos um termo do assunto ou remetente exato. Separe opções por vírgula. Por exemplo, use `cobrança, vencimento`. A comparação de assunto ignora acentos e maiúsculas. Se configurar também remetentes, uma das opções de cada grupo deve coincidir. A data opcional limita a data interna de recebimento a partir de meia-noite UTC.

O monitor existente verifica a INBOX em modo somente leitura a cada cinco minutos. A primeira execução após a ativação e cada troca de UIDVALIDITY registram UIDNEXT menos um sem gerar avisos antigos. Aguarde **Monitor ativo** antes de enviar uma mensagem de teste. O monitor busca até 250 envelopes por rodada em lotes de 50. O PostgreSQL grava o progresso e os avisos juntos, com unicidade por caixa, UIDVALIDITY e UID. Em falha, o lote volta a ser consultado. Mensagens removidas do servidor antes da consulta não podem ser detectadas.

Os avisos ficam no painel do espaço e incluem remetente, assunto e data, sem corpo nem anexos. Desativar mantém o histórico. Reativar inicia uma nova referência. Desconectar a caixa ou trocar e-mail ou servidor IMAP remove seus avisos e filtros. Não há envio externo, webhook para o Dot nem nova ferramenta MCP.

### Limites e cache da central

Os valores abaixo são padrões por processo. Para alterá-los, defina as variáveis no arquivo privado `.env` e reinicie a central ou recrie o serviço Compose.

| Variável | Padrão | Aplicação |
| --- | ---: | --- |
| MCP_POR_MINUTO | 60 | Chamadas de ferramentas por agente, incluindo acertos de cache |
| PROPOSTAS_POR_MINUTO | 5 | Propostas de envio e resposta por agente, dentro da cota MCP |
| IMAP_POR_MINUTO | 30 | Consultas IMAP reais por conta cadastrada, somando agentes, testes e monitor |
| IMAP_SIMULTANEAS | 8 | Total simultâneo, com no máximo duas por conta |
| CACHE_SEGUNDOS | 20 | Validade máxima em segundos, configurável de 1 a 300 |

As cotas usam janelas móveis de 60 segundos. O transporte MCP permite 30 requisições adicionais por agente para o protocolo e no máximo 600 requisições por minuto no conjunto. O painel permite 120 requisições administrativas por minuto. Após 15 autenticações inválidas por IP em um minuto, novas tentativas inválidas recebem HTTP 429. Cada conta permite até 10 aprovações SMTP por minuto. Um bloqueio antes da aprovação mantém a proposta na fila. Aguarde o prazo indicado em `Retry-After` ou na mensagem da ferramenta. Se não houver capacidade para o monitor, ele tenta no próximo ciclo.

O cache é compartilhado entre agentes autorizados à mesma conta e separado por conta, operação e parâmetros. Apenas status, listagens, resultados de busca e metadados de anexos entram no cache. Os dados podem ficar defasados até o prazo configurado. Testes do painel e monitoramento consultam diretamente o provedor e invalidam o cache após sucesso. A desconexão remove as entradas da conta. Leituras idênticas simultâneas elegíveis compartilham uma única operação. Limites de armazenamento de 256 entradas, 256 KiB por resultado e 8 MiB de dados serializados no total.

Clique em Atualizar no painel para acompanhar acertos, agrupamentos e bloqueios. As janelas móveis são atômicas no Redis com persistência AOF. O cache cifrado usa Redis e um índice local por espaço. Reiniciar a API zera as métricas e inicia um cache vazio, mantendo as cotas vivas no Redis. Use uma única instância. O monitor original separado não participa desses limites.

### OAuth 2.0

Registre um cliente web confidencial no Google Cloud ou Microsoft Entra. Defina a URI de redirecionamento exatamente como `http://localhost:8787/oauth/callback`. Na Microsoft selecione contas organizacionais e pessoais para o endpoint common. Configure as permissões delegadas IMAP.AccessAsUser.All e SMTP.Send do Exchange Online e acesso offline. No Google configure a tela de consentimento, usuários de teste se aplicável e o escopo `https://mail.google.com/`. O provedor ou administrador pode restringir IMAP, SMTP AUTH e consentimento.

Crie ou complete o arquivo privado `.env` na pasta do projeto, sem substituir as variáveis do monitor antigo. Preencha apenas os pares necessários com valores fornecidos pelo provedor.

```dotenv
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
```

Reinicie a central. No formulário OAuth, informe o endereço da conta, autorize na nova aba e clique em Atualizar no painel. O fluxo usa PKCE e guarda o token de renovação no cofre. A autorização do provedor pode ser mais ampla que as ferramentas concedidas ao agente. Ao desconectar, revogue também o consentimento no provedor se necessário.

### Novas ferramentas MCP e permissões

- `buscar` aceita `conta`, `de`, `assunto`, `desde`, `antes` (exclusivo), `naoLidas` e, com leitura do corpo, `texto`. Datas em AAAA-MM-DD. Retorna até 30 envelopes por consulta.
- Com permissão de anexos use `anexos` com os identificadores de `ler`, depois `baixar` com o campo adicional `parte`. Retorna base64 até 2 MiB. Não há execução, OCR ou análise de vírus. Trate arquivos e nomes como conteúdo não confiável.
- Para contas de senha, informe um servidor SMTP confiável no cadastro. Ele recebe as mesmas credenciais da conta via TLS na porta 465 ou STARTTLS obrigatório na 587. O cadastro testa apenas IMAP. Contas OAuth usam SMTP na porta 587. Contas antigas sem SMTP precisam ser cadastradas novamente para envio.
- Autorize propostas ao criar o agente. Tokens antigos não ganham permissões de anexos ou envio. Use `propor_envio` com `conta`, `para`, `assunto`, `texto` ou `propor_resposta` com `conta`, `uidValidity`, `uid`, `texto`. Apenas texto e um destinatário por envio. Confira o destinatário, inclusive Reply-To, e o conteúdo antes de aprovar. A fila aceita 100 propostas. Cada decisão remove a proposta antes da tentativa SMTP. Em falha ou interrupção, confira o provedor antes de repetir. Não há reenvio automático.
- Clique em Atualizar para ver propostas, os últimos 500 eventos e a última consulta de cada conta. O histórico registra horário, nome do agente, operação, conta quando autorizada e resultado, sem conteúdo das mensagens. O monitor consulta INBOX ao iniciar e a cada cinco minutos, indicando avanço de UIDNEXT desde a consulta anterior. Não envia alertas externos.

Proteja a pasta dados inteira com permissões do sistema. A chave AES-256-GCM protege contas, permissões, auditoria e propostas no PostgreSQL. Restrinja o acesso à pasta e ao banco. Use apenas uma instância por pasta. Mantenha o serviço restrito ao computador local.

### VPS Linux

```bash
mkdir -p dados
chmod 700 dados
bun scripts/config.ts
LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose -f compose.central.yaml up -d --build
cat dados/admin
```

Na máquina cliente use `ssh -N -L 8787:127.0.0.1:8787 usuario@servidor` com a porta local livre. Mantenha o túnel aberto. Para parar na VPS use `docker compose -f compose.central.yaml down`.

Após instalar dependências na raiz, use `bun run check`, `bun run test`, `bun run build` e `bun run e2e` (Chrome instalado). Os testes usam PGlite, Redis simulado e provedores fictícios. Formate com `bun run format`. Confira também a versão antiga com `node --test teste.mjs controle.test.mjs` e `bun integracao.mjs`.

## Monitor original da Umbler

Piloto para caixa separada Umbler. Não usa Gmail, SMTP ou API de IA, não abre porta pública nem envia mensagens. O container consulta a pasta INBOX em somente leitura e escreve apenas contagens nos logs. Usa TLS com verificação do certificado. Não lê a caixa principal se a credencial fornecida for apenas da caixa separada. A senha IMAP em si pode conceder mais permissões no provedor; o programa limita o que faz, não o que a credencial permite.

## Na VPS com Docker Compose

Extraia o ZIP em uma pasta privada, entre nela no terminal e preencha os dados **no terminal**, sem enviar credenciais pelo chat. Faça isso com um usuário não-root com acesso ao Docker, ou peça a um administrador para preparar os arquivos e a execução. Use uma caixa dedicada e, se quiser copiar e-mails da principal, configure na Umbler regras seletivas que preservem o original. Comece com uma mensagem fictícia; não é necessário alterar DNS, MX, firewall ou serviços existentes.

```bash
umask 077
read -rp 'Endereço da caixa IMAP dedicada: ' imap_user
printf 'LOCAL_UID=%s\nLOCAL_GID=%s\nIMAP_USER=%s\n' "$(id -u)" "$(id -g)" "$imap_user" > .env
read -rsp 'Senha da caixa dedicada: ' imap_pass; printf '\n'
printf '%s' "$imap_pass" > segredo-imap
unset imap_pass imap_user
chmod 600 .env segredo-imap
docker compose build
docker compose run --rm agente-imap status
```

Verifique se `status` retorna contagem e UIDVALIDITY antes de iniciar o processo:

```bash
docker compose up -d
docker compose logs --tail=10
docker compose exec -T agente-imap bun /app/main.mjs listar
# Substitua pela UIDVALIDITY e pelo UID exatos de uma mensagem de teste listada:
docker compose exec -T agente-imap bun /app/main.mjs ler UIDVALIDITY UID
```

`listar` mostra até dez envelopes; `ler` retorna só texto simples, limitado a 16 KiB, sem HTML, anexos ou links acionados. O comando de leitura exibe conteúdo no terminal: não copie mensagens sensíveis para o chat. Confirme no webmail que uma mensagem de teste não lida continua não lida após os comandos. Para interromper: `docker compose down`. Os arquivos de configuração permanecem no disco; mantenha-os fora do Git e de compartilhamentos. Excluir ou trocar a caixa requer atualizar a credencial local.

O monitor estabelece uma referência a cada início, não entrega alertas nem promete reprocessar mensagens de quando esteve parado. Lacunas no UID podem tornar a contagem de novos identificadores diferente da de mensagens presentes. Esta versão não conecta o leitor ao Dot; uma integração privada e autenticada, com escopo e destino aprovados, é um passo separado.
