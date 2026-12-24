# MailBridge

## MailBridge e plugin 2.5.0

Converse com o agente no idioma de sua preferência. O painel oferece português do Brasil, inglês e espanhol. Em todas as conexões, o MCP usa nomes de ferramentas, argumentos, campos de resposta e mensagens de protocolo em inglês. Endereços, assuntos, textos, nomes de arquivos e caminhos de pasta mantêm os valores originais.

**Migração para o novo catálogo.** Atualize o catálogo do cliente com `tools/list` e ajuste chamadas salvas nas automações. A mudança de idioma preserva as autorizações existentes. Para testar sem abrir mensagens, peça “Liste minhas contas e pastas autorizadas”. O agente chama `list_accounts` e usa o `id` de cada caixa como `account` em `list_folders`.

A página inicial fica em `/`. Entre em `/app` e abra **Agentes** para autorizar um cliente MCP. Os links de consentimento antigos continuam funcionando. Cada autorização manual ou OAuth oferece permissões independentes por caixa. As concessões anteriores permanecem com os mesmos poderes e as mesmas pastas. Para ampliar o acesso, refaça o consentimento e revogue autorizações que não usa mais.

- **Controle total** inclui envio imediato nas caixas com SMTP. As ferramentas `propose_email` e `propose_reply` sempre aguardam aprovação. `send_email` e `reply_to_email` usam a permissão de envio automático. Confira o resultado no provedor antes de repetir uma operação incerta.
- **Criação de pastas** fica disponível ao habilitar organização em cada caixa. O painel inicia em **Com aprovação**. Para um caminho novo, confira os acessos e escolha **Criar e autorizar esta pasta**. Só a autorização solicitante recebe o novo caminho, até 100 por caixa. **Desativada** permite manter a movimentação. **Automática** só cria caminhos exatos incluídos previamente em **Pastas** e precisa ser escolhida explicitamente. Autorizações antigas continuam exigindo caminho pré-autorizado e aprovação. Para adotar outro modo, refaça o consentimento.
- **Mover entre pastas sem aprovação** e **Mover para a lixeira sem aprovação** são opções independentes por caixa. Ambas começam desmarcadas, inclusive ao escolher **Controle total**. A primeira exige permissão para organizar e a segunda exige **Apagar**. Restaurar e alterar rascunhos continuam exigindo aprovação.
- **Apagar** e **Restaurar** são independentes. A lixeira virtual fica ativa por padrão. A primeira movimentação para ela cria uma pasta IMAP por caixa e autorização. O MCP apresenta apenas a pasta lógica **Lixeira**. Para recuperar com o mesmo agente, habilite **Restaurar mensagens** e autorize o destino. Após trocar ou revogar a autorização, use **Contas → Recuperar mensagens da lixeira virtual** para localizar a pasta anterior no webmail. A remoção de mensagens da origem afeta todos os clientes IMAP da caixa.
- **Gerenciar cadastros** pode funcionar sem caixas vinculadas. Consulte os perfis pessoais com `list_providers`. Para criar um perfil, use `create_provider` com `name`, `host` IMAP e, opcionalmente, `smtp` e `port`. Passe o ID do perfil em `provider` para `start_account_setup`. Só quem autorizou o gerenciador pode concluir a conexão de uma caixa existente pelo link de uso único, válido por 15 minutos. Confira os servidores antes de fornecer credenciais. Consulte `get_account_setup` com o `id` do cadastro para ver o resultado.
- **Uso e limites** mostra o saldo individual por mês de Fortaleza. O plano inicial inclui 1.000 consultas, 100 alterações e 50 envios. Cada operação concluída usa uma unidade, inclusive lotes. Propostas e falhas não consomem a franquia. Em 80% há aviso e em 100% a categoria para até a renovação ou ajuste. O superadministrador pode configurar planos, atribuições, SMTP e rodapés. Pagamentos e WhatsApp estão desativados.

### Idiomas

O seletor guarda o idioma neste navegador. A ordem de preferência é o parâmetro `?lang=` do link, a escolha salva, os idiomas do navegador e, por fim, português do Brasil. Exemplos de links diretos são `/app?lang=pt-BR`, `/app?lang=en` e `/app?lang=es-ES`. Os guias ficam em `/docs`, `/docs/en` e `/docs/es`.

Para incluir outro idioma, adicione o código BCP 47 ao registro de `apps/web/i18n.ts` e os textos em `apps/web/locales/`. Mantenha os marcadores como `{name}` em todas as traduções. Adapte as páginas em `apps/web/docs`, as rotas em `apps/web/docs-path.ts` e os modelos de e-mail na API e em `packages/db/platform-language.ts`. O painel envia a preferência em `X-MailBridge-Language`. Confira a cobertura com `bun test tests/unit/i18n.test.ts` e `bun run e2e tests/browser/languages.spec.ts`.

### Login do painel

Configure `PUBLIC_ORIGIN` com o domínio HTTPS estável e `BETTER_AUTH_SECRET` com pelo menos 32 caracteres aleatórios, persistentes e exclusivos da aplicação. Em produção, configure o SMTP institucional antes de abrir o cadastro por senha. As chaves de acesso pertencem aos usuários do painel. O superadministrador continua usando as credenciais de ambiente. Para habilitar cada login social no servidor da API, defina `MAILBRIDGE_AUTH_GOOGLE_CLIENT_ID` e `MAILBRIDGE_AUTH_GOOGLE_CLIENT_SECRET`, substituindo GOOGLE por APPLE ou GITHUB nos demais serviços. Cadastre o retorno `/api/auth/callback/google`, `/api/auth/callback/apple` ou `/api/auth/callback/github` na origem pública correspondente. Mantenha o segredo de cliente Apple dentro da validade. Essas credenciais são independentes das de acesso IMAP e do OAuth do MCP.


## Documentação pública

- [Primeira conexão e exemplos para OpenAI, Claude Code, Codex e n8n](https://mailbridge.habbora.com.br/docs)
- [Ferramentas MCP e permissões](https://mailbridge.habbora.com.br/docs/mcp)
- [API do painel](https://mailbridge.habbora.com.br/docs/api)
- [Guia para agentes](https://mailbridge.habbora.com.br/llms.txt) e [esquemas JSON](https://mailbridge.habbora.com.br/docs/tools.json)

O build do frontend gera os arquivos públicos a partir de `apps/web/docs`, `packages/core/tools.ts` e `packages/core/mcp-english.ts`. O catálogo público documenta todas as ferramentas. Consulte `tools/list` para saber quais delas estão disponíveis para sua autorização.

O MailBridge é distribuído sob a [licença Apache 2.0](LICENSE).

Central de e-mails auto-hospedada para agentes de IA. Conecte várias caixas IMAP, defina permissões por agente via MCP e revise as propostas de envio dos agentes no painel antes de autorizá-las.

Valide o acesso IMAP, SMTP e OAuth com uma caixa de teste do seu provedor antes de autorizar operações que alterem mensagens.

## Conectar o ChatGPT pelo navegador

1. No MailBridge, conecte uma caixa em **Contas**. Abra **Agentes → ChatGPT na web** e copie a URL do MCP. Se quiser, baixe o ícone PNG de 256 × 256 px e até 10 KB.
2. Em [Plugins do ChatGPT](https://chatgpt.com/plugins), clique em **+ → Adicionar servidor MCP personalizado**.
3. Em **Nome**, use `MailBridge`. O ícone e a descrição são opcionais. Em **Conexão**, selecione **URL do servidor** e cole a URL HTTPS pública da sua instalação, por exemplo `https://mailbridge.habbora.com.br/mcp`.
4. Em **Autenticação**, selecione **OAuth**. Mantenha o registro dinâmico de cliente (DCR) e o escopo `mailbridge` detectados pelo ChatGPT. Deixe o segredo e o token em branco. Só informe o Client ID `mailbridge-chatgpt` se precisar usar o cadastro manual.
5. Confira o endereço e leia o aviso de riscos. Se confiar no servidor, marque **Entendo e quero continuar** e clique em **Criar como plugin**. Instale o plugin e clique em **Conectar** quando solicitado.
6. No MailBridge, marque cada caixa necessária, abra **Pastas** e escolha os caminhos permitidos. Selecione as permissões e clique em **Autorizar ChatGPT**. Em uma nova conversa, peça “Liste minhas contas e pastas autorizadas sem abrir mensagens” para testar `list_accounts` e `list_folders`.

Para revogar o acesso, abra **Agentes** no MailBridge. As propostas pendentes continuam exigindo aprovação no painel. Refaça a autorização OAuth para escolher novas pastas e permissões. A atualização do catálogo por si só preserva os limites anteriores.

Em **Agentes autorizados**, use o ID curto para diferenciar conexões com o mesmo nome. Cada nova autorização mostra a origem (OAuth ou token manual) e a data e hora locais. A renovação do token OAuth conserva a data do consentimento original. As conexões anteriores a esse registro exibem a atividade disponível, sem estimar uma data de autorização.

O histórico considera as chamadas identificadas que tiveram sucesso entre os últimos 500 eventos do titular. Para conferir qual conexão está em uso, peça ao cliente MCP para listar as contas e atualize a tela de agentes. Verifique o ID e o último uso antes de revogar. A revogação também remove as propostas pendentes daquela autorização.

O [plugin em ZIP](apps/web/public/mailbridge-plugin.zip) é opcional e inclui a configuração OAuth para clientes compatíveis. Se a importação carregar apenas as instruções ou pedir o aplicativo para desktop, use o cadastro acima para habilitar as ferramentas na web.

### Atualizações do MCP e do plugin

As chamadas à mesma URL passam a usar a implementação publicada no servidor. O MailBridge compara a lista autorizada de ferramentas, suas descrições, esquemas e indicações de leitura. Clientes que oferecem [notificações de mudanças](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) podem atualizar o catálogo sem reinstalar o plugin. Configure o cliente para refazer `tools/list` ao receber `notifications/tools/list_changed`.

O servidor aceita `GET /mcp` autenticado com `Accept: text/event-stream` e `MCP-Protocol-Version: 2025-11-25`. O primeiro evento estabelece a referência. O cliente retoma a consulta após 60 segundos com `Last-Event-ID`. Cada solicitação valida a autorização novamente. O aviso não contém dados das caixas. Clientes sem esse recurso continuam usando POST. Em conexões personalizadas do ChatGPT, pode ser necessário [atualizar as ferramentas em Plugins](https://developers.openai.com/plugins/deploy/connect-chatgpt) e abrir uma nova conversa.

O build do frontend recria o ZIP a partir dos manifestos, do ícone e da habilidade em `mailbridge/`. Ao alterar o pacote, aumente a versão em `mailbridge/plugin.json` e use `bun run build`. A seção **Agentes** consulta a versão publicada a cada minuto enquanto estiver visível. O aplicativo que importou uma cópia do ZIP controla sua reinstalação.

No celular, use o navegador para acessar o painel, o menu, os formulários e a autorização OAuth. A OpenAI oferece o [cadastro de servidores personalizados](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) na versão web do ChatGPT.

### PDF anexado à conversa

Clientes compatíveis com [parâmetros de arquivo da OpenAI](https://developers.openai.com/plugins/reference) podem chamar `import_chat_pdf` com `account` e `file`. O cliente fornece `file_id` e `download_url`, além de `file_name` e `mime_type` quando disponíveis. A API aceita referências HTTPS em subdomínios de `oaiusercontent.com` sem redirecionamentos. Não cole links privados na conversa.

Se o cliente tiver acesso local ao arquivo, chame `prepare_pdf_upload` com `account`, `filename` e `sha256` em hexadecimal minúsculo. Use o token de uso único em até 120 segundos para fazer `POST /api/attachments/upload` com `Authorization: Upload <token>`, `Content-Type: application/pdf` e os bytes no corpo. Use apenas a origem HTTPS configurada do MailBridge, sem redirecionamentos. Não registre o token.

Ambos os caminhos devolvem metadados e um ID associado ao agente, titular e caixa. Confira o SHA-256 e use o ID em `attachmentIds` na operação solicitada. A importação não envia mensagens. A validação de cabeçalho e fim do PDF não substitui análise de segurança.

### Histórico de envios e cópia no webmail

Em **Atividade → Histórico de envios**, pesquise por remetente, destinatário, assunto ou agente. O painel mostra até 500 tentativas de envio por titular, incluindo respostas e envios aprovados. Propostas pendentes, recusas e avisos de conexão ficam fora dessa lista. O histórico usa registros criptografados, sem corpo ou anexos. A API retorna a lista em `envios` ao consultar `/api/estado` com `{"screen":"history"}`.

Depois do aceite SMTP, o MailBridge procura a mensagem pelo `Message-ID` na pasta IMAP de enviados. Usa a marcação `\Sent` do servidor ou um nome reconhecido e inequívoco, como `Sent Items` ou `Enviados`. Quando necessário, grava uma cópia lida com o mesmo texto, anexos, referências e identificador. A cópia criada pelo MailBridge omite a imagem de rastreamento e o pedido de leitura. Não cria pastas. Para os servidores SMTP do [Gmail](https://support.google.com/mail/answer/78892) e do [Exchange Online](https://learn.microsoft.com/en-us/troubleshoot/exchange/send-emails/smtp-submission-improvements), verifica a cópia que o próprio provedor costuma salvar.

O campo `sentCopy` em `send_email`, `reply_to_email`, na aprovação e em `get_proposal_status` descreve a cópia. O valor `saved` indica gravação confirmada, `existing` indica que a mensagem já estava na pasta e `unconfirmed` indica que não foi possível confirmar o arquivamento. Confira o webmail nesse caso. **Não reenvie para tentar recuperar uma cópia.** O aceite SMTP não garante a entrega ao destinatário.

Envios anteriores ainda identificáveis na auditoria aparecem com os dados disponíveis na época. A atualização não recria mensagens antigas no webmail nem recupera destinatários e assuntos que não foram registrados.

### Entrega, abertura e resposta

Em **Atividade → Histórico de envios**, abra a **Linha do tempo** de um envio. O painel separa o aceite ou a recusa pelo SMTP, a cópia no webmail, as notificações do provedor e as respostas. Uma desconexão pode deixar o envio sem confirmação. A ausência de uma notificação de falha não confirma entrega.

Nos novos envios, o MailBridge solicita avisos de entrega, atraso e falha quando o servidor anuncia suporte a DSN. A cada cinco minutos, o monitor verifica a INBOX em modo somente leitura. Analisa até 250 mensagens por rodada, começando pelos últimos 250 números de UID na primeira consulta e após troca de UIDVALIDITY. Relaciona avisos estruturados ao destinatário e ao identificador da mensagem ou do envelope. Uma resposta precisa vir do endereço de destino e referenciar a mensagem. Respostas automáticas identificáveis são ignoradas. Filtros do provedor, encaminhamentos, mensagens movidas ou apagadas e avisos sem identificadores podem impedir a detecção.

**Acompanhar aberturas** começa desligado. O titular pode ativar a opção em **Contas** para cada caixa com SMTP ou usar `POST /api/rastreamento` com `{"conta":"<id da caixa>","ativo":true}`. Os próximos envios pedirão confirmação de exibição (MDN). Com `PUBLIC_ORIGIN` configurada em HTTPS, eles também terão uma versão HTML gerada a partir do texto escapado, com uma imagem de 1 pixel. Sem essa origem, só o pedido de confirmação será incluído. Ao desligar a opção, o MailBridge preserva sinais anteriores e deixa de registrar novas aberturas dos envios antigos, inclusive após reativação.

A imagem pode ser bloqueada ou carregada automaticamente por filtros e clientes de e-mail, inclusive em cópias arquivadas pelo provedor. **Um sinal de abertura não comprova leitura.** A aplicação registra o horário do primeiro sinal de cada tipo, sem guardar IP ou navegador do leitor. A rota pública `/api/open/` usa um identificador aleatório por envio. Preserve o host público ao encaminhar essa rota à API, sem cache ou registro da URL nos logs do proxy.

O agente pode usar `list_sent_emails` para consultar os envios da própria autorização, dentro das permissões atuais. Passe `account` e, opcionalmente, `id` de envio ou proposta aprovada, `to`, `since` inclusivo, `before` exclusivo, `status` ou `replied`. Use data e hora ISO com fuso para consultar um dia local. Datas sem horário usam UTC. A consulta retorna 30 itens por padrão, até 100 com `limit`. Repita os filtros com `cursor` igual a `nextCursor` até receber `null`.

- Para “quais envios de ontem ainda não tiveram resposta?”, use os limites do dia e `replied: false`. Separe os envios incertos e as falhas.
- Para “quais tiveram problemas?”, consulte `status: "failed"` e `status: "delayed"`. Em `failed`, confira `smtp` e `timeline` para distinguir uma recusa imediata (`rejected`) de uma devolução após o aceite.
- Para “quais têm sinal de abertura?”, use `status: "opened"`. A linha do tempo distingue imagem carregada (`opened`) de recibo de exibição (`displayed`). A resposta aparece como `replied` mesmo sem rastreamento de abertura.

### Acompanhamento de propostas SMTP

Para acompanhar um envio ou resposta, chame `get_proposal_status` com `account` e o `id` retornado por `propose_email` ou `propose_reply`. Use o mesmo agente e a mesma caixa. A consulta é somente leitura. O painel envia a mensagem ao aprovar. Nunca chame `send_email` ou `reply_to_email` para completar uma proposta.

- `pending` aguarda decisão e `sending` indica processamento. Consulte novamente com intervalo de pelo menos 15 segundos e limite o número de tentativas.
- `sent` confirma aceitação pelo servidor SMTP. A entrega na caixa de destino exige verificação separada.
- `superseded` indica que a proposta mudou. Acompanhe `replacementId` e aguarde a aprovação da nova versão.
- `rejected` indica recusa pelo titular, `expired` indica expiração de anexo e `failed` indica falha antes do envio ou recusa explícita pelo servidor SMTP.
- `unknown` indica resultado SMTP incerto ou processamento sem confirmação após cinco minutos. Confira manualmente antes de qualquer nova tentativa. Erro de consulta também não autoriza reenvio.

O resultado criptografado fica disponível por 30 dias após a decisão. O sistema remove registros vencidos ao registrar outra decisão. Propostas encerradas antes da implantação não possuem recibo.

### Publicação pelo administrador

1. Publique API, MCP e frontend com a mesma origem HTTPS em `PUBLIC_ORIGIN`. O ZIP incluído usa `https://mailbridge.habbora.com.br`. Em instalações separadas, encaminhe `/api/*` à API, `/mcp` ao gateway e `/.well-known/oauth-*` ao frontend ou à API. Preserve o Host público.
2. Confira se `/.well-known/oauth-authorization-server` e `/.well-known/oauth-protected-resource/mcp` retornam JSON e se uma chamada sem credenciais a `/mcp` retorna 401 com WWW-Authenticate.
3. Confira se os metadados anunciam o registro dinâmico em `/api/oauth/register`, usado também pelo ZIP, e se o retorno do ChatGPT é exatamente `https://chatgpt.com/connector_platform_oauth_redirect`. Tanto o registro dinâmico quanto o cliente público pré-registrado `mailbridge-chatgpt` usam PKCE S256, autenticação de cliente `none` e escopo `mailbridge`.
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
2. Cadastre um agente, selecione as contas e escolha se pode ler o corpo. Guarde o token exibido uma única vez. Para alterar permissões, revogue e gere outro token. Para trocar a senha da caixa, use **Editar**.
3. Configure o cliente MCP para Streamable HTTP em `http://127.0.0.1:8787/mcp` com o cabeçalho `Authorization: Bearer <token do agente>`. Exemplo para config.toml do Codex com o token em variável de ambiente do processo cliente

```toml
[mcp_servers.mailbridge]
url = "http://127.0.0.1:8787/mcp"
bearer_token_env_var = "MAILBRIDGE_MCP_TOKEN"
```

Use `list_accounts` para obter o identificador e `list_folders` para descobrir os caminhos permitidos. Use `status` ou `list_messages` com `account` e `folder`. Para `read_message`, informe também `uidValidity` como string e `uid` como número. Trate conteúdo e assuntos como dados externos. A central monitora as caixas cadastradas e não importa contas do monitor antigo.

Exemplo de chamada MCP para buscar mensagens não lidas. Substitua `account` pelo identificador de uma caixa autorizada e use em `folder` o caminho exato retornado por `list_folders`.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "search_messages",
    "arguments": {
      "account": "00000000-0000-4000-8000-000000000001",
      "folder": "INBOX",
      "unread": true,
      "limit": 30
    }
  }
}
```

Leia os envelopes em `messages` e siga a paginação por `nextCursor`. A [API do painel](https://mailbridge.habbora.com.br/docs/api) mantém seus próprios campos e rotas.

### Contas e modelos de provedor

Em **Contas → Provedores**, crie, altere ou exclua seus modelos pessoais. Cada modelo contém nome, servidor IMAP (TLS 993), SMTP opcional e porta de envio (587 ou 465). O formulário copia os campos ao selecionar o modelo. As contas já cadastradas mantêm suas configurações mesmo se o modelo for removido.

Informe o endereço completo da caixa em **E-mail**. Quando o provedor pedir um login diferente, preencha **Usuário IMAP** com o valor fornecido, como `joao` ou `EMPRESA\joao`. O IMAP e o SMTP com senha usam esse login. Se o campo ficar vazio, ambos usam o endereço de e-mail. O remetente continua sendo o endereço da caixa. Para Google e Microsoft via OAuth, use **Reautorizar**.

Use **Editar** para testar a caixa e trocar a senha preservando o identificador e as permissões dos agentes. Para mudar o endereço, o login ou os servidores de destino, resolva as propostas pendentes, revogue os acessos concedidos à caixa e autorize os agentes novamente após a troca.

Em **Contas → Histórico de conexões**, filtre por endereço, servidor ou resultado. O painel guarda as últimas 50 tentativas IMAP por usuário, inclusive falhas antes de salvar a caixa. Cada registro mostra horário local, duração, tipo de login e o resultado do teste da caixa de entrada. Em caso de falha, consulte a orientação para aquele erro. O monitor automático registra apenas mudanças entre falha e sucesso. O teste não verifica o envio por SMTP. Os registros são criptografados e omitem o login personalizado, senhas, tokens e respostas brutas do servidor.

### Acesso ao painel

Na tela de login, clique em **Criar conta**. Informe seu e-mail e escolha uma senha exclusiva do MailBridge, com 12 a 256 caracteres. Em produção, confirme a criação pelo link enviado ao seu e-mail. O modo local de desenvolvimento pode abrir uma sessão diretamente. A conexão de cada caixa exige autenticação separada. Para participar de uma equipe, solicite que o administrador cadastre seu e-mail no espaço da equipe antes de criar uma conta pessoal.

O cadastro público aceita até cinco tentativas por IP e 30 no total por minuto. Atrás de um proxy, o endereço visto pela API pode ser o do proxy. Contas pessoais podem alterar a senha em **Minha conta** enquanto estiverem autenticadas. A recuperação por e-mail requer endereço verificado e SMTP institucional configurado.

Configure somente no Backend do Dokploy `MAILBRIDGE_ADMIN_EMAIL` (e-mail ou o identificador `admin`) e `MAILBRIDGE_ADMIN_PASSWORD` (12 a 256 caracteres). Mantenha `MAILBRIDGE_ADMIN_HASH` e o volume existentes. Faça deploy do Backend após mudar os valores. O superadministrador do espaço Principal vem diretamente do ambiente e não pode ser alterado no painel. Ao definir o par, o token administrativo antigo do Principal deixa de autenticar. Sem o par, o modo legado continua disponível. Nunca publique senhas no Git.

Em **Usuários**, administradores podem cadastrar um novo membro, ajustar seu perfil e suspender seu acesso. Mesmo o superadministrador não pode definir uma nova senha para uma conta existente. Com SMTP institucional e autenticação configurados, o titular recebe um convite de uso único válido por 30 minutos e escolhe a própria senha. Um convite pendente pode ser reemitido pelo titular em **Esqueci minha senha**. A recuperação por e-mail de contas existentes exige endereço confirmado.

Sem entrega institucional de convites, o cadastro administrativo usa uma senha inicial. Em produção, o titular precisa substituí-la antes de receber sua primeira sessão. A regra vale para novas contas criadas por esse caminho. Quem recebeu sua senha antes desta atualização deve trocá-la em **Minha conta**. O PostgreSQL armazena hashes Argon2id. Em HTTPS, o painel usa o cookie `__Host-mailbridge` com `Path=/`, `HttpOnly`, `Secure` e sem `Domain`. Trocar senha ou perfil e desativar o usuário invalida as sessões. Revogue também autorizações MCP que não usa mais.

### Isolamento e atualização do histórico

A API seleciona o titular a partir da sessão. As permissões do agente e o proprietário da caixa são verificados no servidor, inclusive quando a chamada vem diretamente de um cliente MCP. Um vínculo incompatível com o dono da caixa é recusado. Cadastros antigos de caixa e agente sem proprietário explícito ficam vinculados ao responsável original do espaço.

A migração de `audit` acrescenta a coluna `owner_id` e um índice. O histórico mostra até 500 eventos do próprio titular. Atribuições usam identificadores de espaço, usuário, caixa e agente conforme a operação. A troca de e-mail não transfere o histórico. Eventos anteriores sem titular verificável permanecem cifrados e ficam fora do painel. Não recupere o proprietário a partir do endereço atual. Faça backup antes de atualizar. A versão anterior da API não interpreta os novos eventos, então uma reversão deve preservar o novo leitor e suas verificações de titularidade.

A coluna `is_send` reserva os 500 registros de envio mais recentes por titular, mesmo que as consultas já os tenham deslocado das últimas 500 operações. A atualização do esquema é automática ao iniciar a API. Os eventos antigos continuam sujeitos ao limite geral de operações.

### Várias caixas e administradores

O espaço Principal aceita várias caixas da Umbler, UOL, Google, Microsoft e outros provedores. Use Contas para conectar e filtrar por e-mail ou servidor. Em Agentes, marque uma ou várias caixas. Escolha separadamente as ações e pastas permitidas em cada caixa. Um único token pode ter controle total na caixa comercial e somente leitura na pessoal.

Ao gerar um token ou autorizar por OAuth, abra **Pastas** na caixa desejada e marque **Selecionar todas as pastas**. Desmarque as exceções antes de confirmar. A autorização guarda os caminhos escolhidos naquele momento, sem incluir automaticamente pastas futuras. Se a lista ultrapassar 100 pastas, escolha até 100 individualmente.

Para criar outro espaço administrativo isolado, execute no terminal privado:

```sh
docker compose -f compose.central.yaml exec central bun apps/api/tenant.ts "Equipe B"
```

Guarde o token exibido uma vez e entre com ele no mesmo painel. Cada espaço criado pelo terminal tem um administrador por token, caixas, agentes, aprovações, limites por agente e histórico próprios. A mesma caixa de e-mail pode ser conectada em espaços diferentes.

### Aviso de segurança ao conectar uma caixa

O superadministrador pode configurar um SMTP em **Uso e limites** ou usar as variáveis abaixo. A configuração salva no painel tem prioridade. A fila institucional permite até cinco tentativas. O aviso inicial é limitado a três solicitações por destinatário por dia. As caixas sem SMTP institucional podem usar o SMTP da própria conta para o aviso inicial legado. O painel oferece confirmação para caixas antigas, sem disparar avisos retroativos.

A confirmação da caixa libera aviso de desconexão e resumo semanal às segundas às 9h de Fortaleza. O endereço verificado do próprio titular dispensa o clique inicial. Servidores IMAP explicitamente confiáveis também dispensam o clique quando o login é o próprio endereço da caixa. Mantenha a lista de confiança vazia para servidores que não comprovem a identidade do endereço completo.

| Variável | Valor |
| --- | --- |
| `MAILBRIDGE_NOTICE_IMAP_HOSTS` | Nomes exatos dos servidores IMAP de confiança separados por vírgula. Vazio mantém a confirmação de posse. |
| `MAILBRIDGE_NOTICE_SMTP_HOST` | Servidor SMTP do remetente dedicado |
| `MAILBRIDGE_NOTICE_SMTP_PORT` | 587 com STARTTLS obrigatório por padrão ou 465 com TLS |
| `MAILBRIDGE_NOTICE_EMAIL` | E-mail do remetente, usado também no login SMTP |
| `MAILBRIDGE_NOTICE_SMTP_USER` | Usuário SMTP, quando diferente do remetente |
| `MAILBRIDGE_NOTICE_PASSWORD` | Senha do remetente, armazenada como segredo no backend |

Como o cadastro é público, as conexões IMAP e SMTP, inclusive o monitor de caixas existentes, bloqueiam endereços internos e reservados por padrão. Se a instalação usa um provedor em rede privada, configure `MAILBRIDGE_PRIVATE_MAIL_HOSTS` com os nomes exatos autorizados, separados por vírgula. A exceção vale para toda a instalação e permite somente redes privadas RFC 1918 ou IPv6 ULA, com certificado TLS válido. Ela não habilita o remetente dedicado.

### Monorepo e migração

| Workspace | Responsabilidade |
| --- | --- |
| apps/api | Elysia com Bun e TypeScript, autenticação, OAuth, monitor, decisões e arquivos compilados do painel |
| apps/mcp | SDK MCP em Streamable HTTP com autorização por caixa, pasta e ação |
| apps/web | React, Vite, Tailwind, botão local no padrão shadcn/ui com Radix, TanStack Query, React Hook Form e Lucide |
| packages/core | Tipos compartilhados, Zod, IMAP, SMTP, criptografia, cotas e cache Redis |
| packages/db | Drizzle, PostgreSQL, esquema SQL idempotente e importação do cofre |

### Produção com serviços independentes no Dokploy

Crie três aplicações ligadas ao GitHub, branch `main`, build path `/` e contexto Docker `.`. Use o Traefik com HTTPS no mesmo domínio, sem remover os prefixos. Todas escutam na porta interna 3000.

| Aplicação | Dockerfile | Caminho | Alterações monitoradas |
| --- | --- | --- | --- |
| Frontend | `apps/web/Dockerfile` | `/` | `apps/web/**`, `mailbridge/**`, `packages/core/tools.ts`, `packages/core/mcp-english.ts`, `packages/core/delivery-status.ts`, `packages/db/platform-types.ts` |
| Backend | `apps/api/Dockerfile` | `/api` | `apps/api/**`, `packages/**`, `apps/web/routes.ts`, `apps/web/docs-path.ts` |
| MCP | `apps/mcp/Dockerfile` | `/mcp` | `apps/mcp/**`, `packages/core/tools.ts`, `packages/core/mcp-*.ts`, `packages/core/origin.ts` |

Monitore também `package.json`, `bun.lock` e os manifestos dos workspaces usados no build. Configure `PUBLIC_ORIGIN` com a origem HTTPS sem barra final nas três aplicações. Frontend e MCP usam `API_URL` com o endereço HTTP interno do backend na rede do Dokploy. Mantenha as rotas `/internal/` fora do roteamento público. O frontend encaminha as rotas antigas e o callback OAuth. O MCP valida as ferramentas disponíveis com a API a cada requisição.

Somente o backend recebe `DATABASE_URL`, `REDIS_URL`, `MAILBRIDGE_ADMIN_HASH`, credenciais OAuth e o volume persistente `/app/dados`. Preserve o volume e o hash nas atualizações. Mantenha uma réplica do monitor. PostgreSQL e Redis são serviços persistentes separados.

O segredo `BETTER_AUTH_SECRET` do ambiente tem prioridade. Na ausência dele, a API aceita o arquivo privado `better-auth.secret` no diretório persistente `DATA_DIR` (padrão `dados`). Em Linux, restrinja o acesso ao usuário da API com modo 0600. Mantenha o segredo fora da imagem, do repositório e dos registros de build. Ao girar a chave, atualize também qualquer cópia de contingência.

#### Proteção das páginas e dos arquivos

O Nginx do frontend executa sem root e usa [auth_request](https://nginx.org/en/docs/http/ngx_http_auth_request_module.html) antes de servir o HTML e cada script privado. A lista de arquivos é gerada no build a partir de `apps/web/routes.ts` e do conteúdo compilado. No serviço integrado, o Bun aplica a mesma política. Para atualizar, publique a API antes do frontend. O serviço HTTP interno deve aceitar conexões diretas na rede Docker. Não configure cache no proxy para páginas autenticadas, nas verificações de sessão ou na API.

| Acesso | Páginas | Arquivos JS |
| --- | --- | --- |
| Público | `/`, `/app` para login, documentação e download | `/assets/` e scripts da documentação |
| Sessão válida | `/app/accounts`, `/app/agents`, `/app/approvals`, `/app/history`, `/app/usage`, `/app/profile`, `/app/alerts`, `/app/conectar` | `/private/` |
| Administrador do espaço ou superadministrador | `/app/users` | `/admin/` |
| Superadministrador | `/app/platform` | `/super/` |

Sem sessão, as páginas privadas redirecionam ao login e os scripts privados retornam 401. Um perfil insuficiente recebe 403. A autorização é reavaliada na API em cada operação, inclusive se o cliente já possui uma cópia antiga do código. O painel solicita `/api/estado` por tela, preservando a resposta completa para clientes antigos que omitem `screen`. Ao publicar, o superadministrador deve entrar de novo devido à revisão de sessão por processo.

Valide com `bun run build`, `bun run check`, `bun test tests/unit` e `bun run e2e`. Em Linux com Docker, rode `sh tests/nginx-smoke.sh IMAGEM_API IMAGEM_FRONTEND` com as imagens recém-compiladas, PostgreSQL 17 Alpine e Redis 7 Alpine disponíveis. O teste cria uma rede interna sem portas publicadas, verifica perfis, encerramento de sessão e indisponibilidade da API e remove os contêineres temporários ao concluir.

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
| PROPOSTAS_POR_MINUTO | 5 | Teto conjunto das chamadas de escrita por agente, incluindo ações automáticas |
| MOVIMENTACOES_POR_MINUTO | 0 | Sublimite opcional de `move_messages` por agente, dentro do teto de escritas |
| CRIACOES_POR_MINUTO | 0 | Sublimite opcional de `create_folder` por agente, dentro do teto de escritas |
| IMAP_POR_MINUTO | 30 | Consultas IMAP reais por conta cadastrada, somando agentes, testes e monitor |
| IMAP_SIMULTANEAS | 8 | Total simultâneo, com no máximo duas por conta |
| CACHE_SEGUNDOS | 20 | Validade máxima em segundos, configurável de 1 a 300 |

As cotas usam janelas móveis de 60 segundos. Nos dois sublimites, zero mantém apenas o teto conjunto. Com cinco escritas e quatro movimentações por minuto, por exemplo, quatro movimentos ainda deixam uma vaga para outra escrita. Prefira lotes de até 50 UIDs compatíveis. O transporte MCP permite 30 requisições adicionais por agente para o protocolo e no máximo 600 requisições por minuto no conjunto. O painel permite 120 requisições administrativas por minuto. Após 15 autenticações inválidas por IP em um minuto, novas tentativas inválidas recebem HTTP 429. Cada conta permite até 10 aprovações SMTP por minuto. Se não houver capacidade para o monitor, ele tenta no próximo ciclo.

Em HTTP 429, respeite `Retry-After`. Em erros da ferramenta, leia o texto e `structuredContent`. Os campos `code`, `stage`, `suggestedAction` e `correlationId` ajudam a localizar a falha no registro `mailbridge.mcp.failure`. Para `RATE_LIMITED` ou `QUOTA_RESERVED`, observe `scope` e aguarde `retryAfterSeconds` antes de repetir uma única vez se `retryable` for verdadeiro. Em `MONTHLY_QUOTA_EXHAUSTED`, confira a franquia. Em `OPERATION_UNCONFIRMED`, confira painel e caixa antes de agir. Nunca repita automaticamente uma escrita incerta.

O cache separa os resultados por espaço, titular, conta, operação e parâmetros. Apenas status, listagens, resultados de busca e metadados de anexos entram no cache. Os dados podem ficar defasados até o prazo configurado. Testes do painel e monitoramento consultam diretamente o provedor e invalidam o cache após sucesso. A desconexão remove as entradas da conta. Leituras idênticas simultâneas do mesmo titular podem compartilhar a operação. O painel mostra somente os contadores, conexões ativas e entradas do titular. Os limites de capacidade continuam protegendo o serviço inteiro, com 256 entradas por espaço, 256 KiB por resultado e 8 MiB de dados serializados por espaço.

Clique em Atualizar no painel para acompanhar acertos, agrupamentos e bloqueios. As janelas móveis são atômicas no Redis com persistência AOF. O cache cifrado usa Redis e um índice local por espaço. Reiniciar a API zera as métricas e inicia um cache vazio, mantendo as cotas vivas no Redis. Use uma única instância. O monitor original separado não participa desses limites.

### OAuth 2.0

Registre um cliente web confidencial no Google Cloud ou Microsoft Entra. A URI de redirecionamento deve ser a origem HTTPS de `PUBLIC_ORIGIN` seguida de `/oauth/callback`. Em desenvolvimento local, use `http://localhost:8787/oauth/callback`.

Na Microsoft selecione contas organizacionais e pessoais para o endpoint common. Configure as permissões delegadas IMAP.AccessAsUser.All e SMTP.Send do Exchange Online e acesso offline. No Google, ative a Gmail API, configure a tela de consentimento, os usuários de teste se aplicável e o escopo `https://mail.google.com/`. O MailBridge [confere o endereço principal do Gmail](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile) e testa a autenticação IMAP na caixa indicada para ambos os provedores. O provedor ou administrador pode restringir IMAP, SMTP AUTH e consentimento.

Crie ou complete o arquivo privado `.env` na pasta do projeto, sem substituir as variáveis do monitor antigo. Preencha apenas os pares necessários com valores fornecidos pelo provedor.

```dotenv
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
```

Reinicie a central. No formulário OAuth do painel, informe o endereço da conta e autorize na nova aba, mantendo a mesma sessão do navegador. Aguarde a confirmação e clique em Atualizar no painel. O fluxo usa PKCE e guarda o token de renovação no cofre. A autorização do provedor pode ser mais ampla que as ferramentas concedidas ao agente. Ao desconectar, revogue também o consentimento no provedor se necessário.

### Ferramentas MCP e permissões

- Cada caixa permite uma lista própria de até 100 pastas exatas. Sem uma lista explícita, a pasta padrão é INBOX. A consulta de envelopes é básica. Em `list_accounts`, quando presente, o campo `permissions` indica os acessos adicionais por caixa. Os valores são `read`, `attachments`, `organize`, `trash`, `restore`, `drafts`, `editDrafts`, `proposeEmail`, `autoSend`, `autoMove` e `autoTrash`.
- `search_messages` aceita `account`, `folder` (padrão INBOX), `from`, `subject`, `since` (inclusivo), `before` (exclusivo), `unread` e, com leitura do corpo, `text`. Use datas AAAA-MM-DD ou horários com fuso, como `2026-12-01T08:00:00-03:00`. Para um `uid` exato ou para `afterUid` (exclusivo), informe o `uidValidity` de `status`.
- A busca retorna até `limit` envelopes em ordem decrescente de UID, com padrão 30 e máximo 100. Passe `nextCursor` em `cursor` mantendo a conta, a pasta e os filtros até receber `null`, inclusive após páginas vazias. Para acompanhamento incremental, guarde o maior UID processado somente depois de percorrer todas as páginas. Se o UIDVALIDITY mudar, reinicie a busca sem o cursor nem os UIDs anteriores.
- `read_message` prioriza texto simples. Se faltar texto legível, extrai texto de até 128 KiB de HTML sem executar código ou acessar URLs. A saída tem limite de 16 KiB. Confira `truncated`.
- `create_folder` recebe apenas `account` (UUID de `list_accounts`) e `folder` (caminho completo com prefixo, se houver). Os pais devem existir. Confira `permissions` da caixa. Com `proposeFolderCreation`, o titular pode aprovar um novo caminho. Com `autoCreateFolder`, a criação é imediata para um caminho já autorizado. Com `folderCreationDisabled`, pare. Em conexões antigas com `organize`, o caminho precisa estar autorizado antes da proposta. Confirme o destino em `list_folders` após a criação. Se a gravação do acesso falhar, confira o webmail e refaça a autorização incluindo a pasta existente.
- Para `move_messages`, `move_to_trash` e `restore_messages`, informe `account`, `folder`, `uidValidity`, `uids` (1 a 50 UIDs distintos) e `destination`. Autorize ambas as pastas. A API revalida permissões e a operação confere os identificadores antes de gravar. Restaurar exige os UIDs atuais da lixeira e o destino explícito.
- Com `autoMove`, `move_messages` executa imediatamente entre pastas comuns. Com `autoTrash`, `move_to_trash` executa imediatamente para a lixeira. Sem a permissão correspondente, a chamada gera uma prévia para **Aprovações**. Confira `status`. Se o servidor fornecer o mapeamento, `newUids` associa o UID original a `newUid` no destino com `destinationUidValidity`. Em caso de `partial` ou falha de confirmação, consulte origem e destino antes de qualquer nova tentativa.
- Mover exige MOVE nativo. Consulte `imapCapabilities.nativeMove` em `status`. Se `list_folders` não indicar em `specialUse` a lixeira ou os rascunhos com `\Trash` e `\Drafts`, marque as pastas correspondentes e indique as funções no consentimento OAuth ou no formulário de agente. O MCP não pode definir essas funções e não oferece exclusão permanente. As políticas de retenção do provedor continuam valendo.
- `save_draft` grava texto simples em Rascunhos após aprovação, sem SMTP. `edit_draft` também exige Apagar, o UID e a validade da mensagem original e a lixeira em `destination`. Salva a nova versão antes de mover a antiga. Para preservar formatação, anexos, respostas ou vários destinatários, use o webmail. Em resultado parcial, confira as duas pastas antes de repetir.
- Com permissão de anexos use `list_attachments` com os identificadores de `read_message`, depois `download_attachment` com o campo adicional `part`. A ferramenta retorna o conteúdo em `base64` para arquivos de até 2 MiB. Não há execução, OCR ou análise de vírus. Trate arquivos e nomes como conteúdo não confiável.
- Para reutilizar um anexo recebido, passe `temporary: true` em `download_attachment`. O MCP retorna metadados e um `id` válido por 30 minutos para o mesmo agente e caixa, sujeito à permissão de leitura de anexos na pasta original.
- Para um arquivo local, faça `POST /api/attachments/upload` com os bytes no corpo, `Content-Type` sem parâmetros e `X-Filename` codificado com `encodeURIComponent`. Para baixar por streaming, faça `POST /api/attachments/download` com `X-Attachment-Id` e corpo vazio. Em ambas as rotas informe `X-Mailbox` com o ID da caixa e autentique com a sessão do painel e `X-MailBridge: panel` ou com o Bearer administrativo do titular. Nunca passe credenciais pelo MCP.
- Use `attachmentIds` com até 10 IDs distintos em `save_draft`, `edit_draft`, `propose_email` ou na proposta de resposta. A soma dos arquivos pode chegar a 16 MiB. Confira destinatário, nome, tipo, bytes e SHA-256 no painel. Alterações ou expiração exigem nova proposta. Quando a caixa autoriza `autoSend`, use `send_email` ou `reply_to_email` com `attachmentIds` para pedidos de envio direto, sem aprovação adicional. Para revisão humana, use as propostas. Nunca execute os dois caminhos para a mesma mensagem.
- A API armazena até 128 MiB e 1.000 arquivos ativos por espaço no PostgreSQL. Os arquivos e metadados usam AES-256-GCM. Preserve o banco e a chave do cofre entre reinicializações. O prazo de 30 minutos conta desde o upload original. Arquivos da versão anterior mantidos em memória precisam de novo upload. Ajuste `SMTP_MAX_BYTES` para o limite do provedor em bytes, incluindo cabeçalhos e codificação MIME. O padrão é 25 MiB.
- Para contas de senha, informe um servidor SMTP confiável no cadastro. Ele recebe as mesmas credenciais da conta via TLS na porta 465 ou STARTTLS obrigatório na 587. A conexão exige IMAP válido. O aviso de segurança é enviado após salvar a caixa, quando houver SMTP disponível. Contas OAuth usam SMTP na porta 587. Em caixas sem SMTP, use **Editar** para configurar o envio.
- Autorize propostas ao criar o agente. Tokens antigos não ganham permissões de anexos ou envio. Use `propose_email` com `account`, `to`, `subject`, `text` ou `propose_reply` com `account`, `folder`, `uidValidity`, `uid`, `text`. Em caixas com `autoSend`, `send_email` e `reply_to_email` aceitam os mesmos argumentos e enviam imediatamente quando solicitados pelo usuário. O agente fornece texto simples e um destinatário por envio. O titular controla o acompanhamento de aberturas em **Contas**. Confira o destinatário, inclusive Reply-To, e o conteúdo antes de aprovar. A fila aceita 100 propostas. Cada decisão remove a proposta antes da tentativa SMTP. Em falha ou interrupção, confira o provedor antes de repetir. Não há reenvio automático.
- Clique em Atualizar para ver propostas, os últimos 500 eventos e a última consulta de cada conta. A lista de operações mostra horário, agente, ação, conta quando autorizada e resultado. O histórico de envios também mostra destinatário, assunto e estado da cópia em Enviados. O monitor consulta INBOX ao iniciar e a cada cinco minutos, indicando avanço de UIDNEXT desde a consulta anterior. Não envia alertas externos.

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
