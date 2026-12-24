# Criação de pastas e limites de chamadas no MailBridge

**Estado** — Implementado no MailBridge e plugin 2.5.0, com servidor MCP 4.2.0. A validação em produção confirmou a troca da instância da API, a consulta autenticada de contas e a resposta `INVALID_FOLDER_PATH` com `retryable: false` para um caminho inválido. A criação e a movimentação foram testadas em caixas simuladas. Nenhuma caixa real foi alterada.

## Resultado esperado

O agente consegue pedir a criação de “Newsletters e Ofertas” sem exigir que o titular tenha previsto esse nome ao conectar a caixa. O titular vê no painel qual agente terá acesso à nova pasta e decide se aceita. Só depois da confirmação o agente pode mover mensagens para lá, respeitando a permissão de movimentação da caixa.

Se algo impedir a operação, o agente consegue explicar se deve aguardar, corrigir os argumentos, pedir autorização ou conferir o resultado no painel.

## Diagnóstico inicial e resultados locais

| Relato | Evidência no código | O que falta confirmar |
| --- | --- | --- |
| Espera de 11 segundos | O [controle de uso](packages/core/control.ts) calcula o tempo restante em uma janela móvel de 60 segundos. Os padrões são 60 chamadas MCP por agente, 5 chamadas de escrita por agente e 30 consultas IMAP por caixa por minuto. | Qual limite respondeu ao cliente e quais valores estavam configurados na instalação. |
| `create_folder` devolveu `INVALID_ARGUMENT` | O [esquema](packages/core/tools.ts) aceita espaços. Na versão anterior, o [controle de acesso](apps/api/agent-access.ts) exigia o caminho exato na autorização. | Sem a chamada original, a causa segue em aberto. A versão 2.5.0 identifica separadamente erros de argumentos, permissões e servidor. |
| Mover para pastas existentes funcionou | A [execução automática](apps/api/agent-tools.ts) devolve o mapeamento de UIDs quando o provedor o informa. | O teste com o novo destino confirmou 7 → 17 e 9 → 19 com validade 84 em ambiente simulado. |

A espera de 11 segundos, sozinha, não explica a falha seguinte. A simulação no [controle de uso](tests/unit/cache.test.ts) usou cinco UIDs com o mesmo destino no instante zero, seguidos da criação de uma pasta no segundo 49. Com cinco movimentos separados foram sete chamadas de escrita, incluindo uma tentativa bloqueada e a repetição após 11 segundos. Com um lote foram duas chamadas e nenhuma espera. A janela de 60 segundos e os dois limites simultâneos também foram exercitados em Redis 7 isolado.

## 1. Reproduzir e identificar a origem dos erros

- [x] Exercitar `create_folder` com UUID e caminho válidos, caminho fora da lista, campo ausente e argumento extra em caixa simulada.
- [x] Comparar a validação do [servidor MCP](apps/mcp/index.ts), a execução da [API](apps/api/agent-tools.ts) e a resposta no SDK, diretamente e pelo [gateway](apps/mcp/server.ts). Verificar o comando IMAP com espaços usando ImapFlow e um servidor de teste local.
- [x] Registrar etapa, ferramenta quando conhecida, código, categoria do limite, espera e identificador de correlação. Omitir tokens, nomes de pastas, endereços, mensagens e respostas brutas do provedor.
- [ ] Após a publicação, se houver nova ocorrência, comparar a resposta do conector original com o registro identificado pelo `correlationId`.

**Aceite** — O teste distingue uma requisição rejeitada antes da API, um caminho sem autorização e um erro do provedor. A saída documenta em qual camada aparece cada erro.

## 2. Dar ao agente uma ação segura em cada falha

Manter `isError` e uma orientação legível em inglês no texto MCP. Para erros controlados pela aplicação, acrescentar `structuredContent` com `code`, `retryable` e `suggestedAction`. Nos limites temporários, incluir `scope` e `retryAfterSeconds`. Usar os tipos de erro na origem e preservar os campos no [tradutor](packages/core/mcp-result.ts). Testar também clientes que só exibem texto.

| Código | Conduta esperada |
| --- | --- |
| `RATE_LIMITED` | Informar a espera calculada. Repetir uma vez após o prazo somente se a execução foi bloqueada antes de qualquer efeito. |
| `MONTHLY_QUOTA_EXHAUSTED` | Informar a categoria e orientar a consultar a franquia. Diferenciar saldo temporariamente reservado. |
| `FOLDER_NOT_AUTHORIZED` | Orientar a revisar a autorização daquela caixa, sem revelar se o caminho existe. |
| `INVALID_FOLDER_PATH` | Orientar a revisar caminho, prefixo ou delimitador. Para entrada rejeitada pelo SDK, orientar pelo esquema publicado. |
| `FOLDER_ALREADY_EXISTS` | Sugerir `list_folders` somente para caminho já autorizado. |
| `IMAP_CREATE_DENIED` | Conferir com o provedor o direito de criação da caixa. |
| `FOLDER_CREATION_DISABLED` | Solicitar a revisão do modo de criação da caixa. |
| `FOLDER_LIMIT_REACHED` | Revisar os 100 caminhos já autorizados antes de incluir outro. |
| `INVALID_ARGUMENT` | Corrigir os campos conforme `tools/list` antes de enviar de novo. |
| `OPERATION_UNCONFIRMED` | Conferir painel e caixa. Impedir repetição automática de uma escrita incerta. |

**Aceite** — A resposta de limite contém a espera real. Uma negativa de permissão não recomenda esperar. O transporte HTTP mantém `429` e `Retry-After`. Nenhum erro expõe pastas privadas ou detalhes internos do IMAP.

## 3. Permitir a criação com consentimento por caixa

A criação é independente da movimentação automática. Em novos consentimentos com organização habilitada, o painel seleciona **Com aprovação** por padrão.

| Modo | Comportamento |
| --- | --- |
| Desativada | Bloqueia a criação nessa caixa. As permissões de movimento continuam independentes. |
| Com aprovação | Permite propor um nome novo. O titular confirma no painel a criação e a inclusão daquele caminho na autorização do agente. |
| Automática | Exige escolha explícita e só cria caminhos exatos previamente autorizados. Não é ativada por `autoMove` ou “Controle total”. |

**Compatibilidade** — Autorizações antigas sem o novo campo mantêm o comportamento atual, inclusive a exigência de caminho pré-autorizado e de aprovação. Renovar o OAuth não amplia poderes. Representar a escolha em [modelos](packages/core/models.ts), [esquemas](packages/core/schemas.ts), [painel](apps/web/BoxPermissions.tsx), consentimento manual, OAuth, cadastro assistido e `list_accounts`. Validar sempre a caixa da chamada, mesmo quando outra caixa habilita a ferramenta no catálogo.

### Fluxo de aprovação para um caminho novo

1. Validar a caixa, o modo, a sintaxe e os nomes reservados. Para um caminho fora da lista, montar a proposta com o nome solicitado, sem consultar a existência de pastas privadas para o agente. Reutilizar o ID de uma proposta pendente idêntica da mesma autorização e caixa.
2. Mostrar em [Aprovações](apps/web/Approvals.tsx) o agente, a caixa, o caminho exato e os acessos que passarão a valer. Oferecer **Criar e autorizar esta pasta** e **Recusar**. A proposta pendente não concede acesso.
3. Ao aprovar, revalidar [autorização e identidade da caixa](apps/api/decisions.ts), limite de 100 caminhos, prefixo, pais existentes, lixeira e caminhos reservados. Manter a [validação IMAP](packages/core/organization.ts) imediatamente antes da gravação. Se o caminho já existir fora do escopo, não conceder acesso por essa via.
4. Só incluir o caminho para aquela autorização após confirmação exata de criação e nova verificação da concessão ativa. Se o IMAP criar a pasta e o salvamento local falhar, informar o titular, manter o acesso bloqueado e orientar a reconciliação no painel. Não excluir a pasta nem repetir a escrita.
5. Após a decisão do titular, conferir o destino por `list_folders` antes de mover. Se não aparecer, interromper e orientar a conferir o painel. Hoje `get_proposal_status` só acompanha envios SMTP.

**Aceite** — O titular aprova uma vez e o agente consegue usar a nova pasta sem refazer a conexão. Recusa, revogação, conflito, pasta reservada ou criação incerta não ampliam o acesso. Outro agente continua sem acesso ao novo destino.

## 4. Reduzir esperas na organização

- [x] Identificar separadamente os bloqueios HTTP, MCP, escrita, IMAP e simultaneidade. Separar a [franquia mensal](packages/db/platform.ts) das janelas curtas.
- [x] Orientar o agente a agrupar até 50 UIDs por caixa, origem, destino e `uidValidity`, respeitando limites menores do provedor. Evitar listagens repetidas e consultas contínuas de propostas.
- [x] Comparar a mesma carga com e sem lotes. Testar `MOVIMENTACOES_POR_MINUTO` e `CRIACOES_POR_MINUTO` sob o teto de `PROPOSTAS_POR_MINUTO`. Ambos começam em zero, mantendo apenas o teto atual de escritas.

**Aceite** — Com relógio simulado e janela cheia em zero, uma chamada aos 49 segundos indica 11 segundos e outra aos 60 pode prosseguir. Um bloqueio entre prévia e confirmação não duplica a escrita. Comparar espera total, número de chamadas e alterações concluídas para o mesmo conjunto de mensagens.

## Entregas e verificação

1. **Diagnóstico e limites** — Entregar as etapas 1 e 2 com agrupamento em lotes e medição da etapa 4. Cobrir `cache`, `service`, `split` e `mcp-english` em [testes unitários](tests/unit).
2. **Criação com aprovação** — Entregar os modos desativado e com aprovação. Testar permissões antigas, duas caixas com modos diferentes, revogação, proposta duplicada, conflito concorrente e falha após criação. Cobrir `agent-folders`, `organization`, `organization-imap`, `auto-organize` e os [testes do painel](tests/browser).
3. **Criação automática** — O retorno de `CREATE` confirma o caminho e a conta. O teste verifica uma única alteração contabilizada e ausência de proposta pendente. Aumentos dos limites ficam sujeitos às medições de cada instalação.

Em cada entrega, atualizar o [guia](README.md), o [catálogo público](apps/web/docs), as [instruções do plugin](mailbridge/skills/consultar-email/SKILL.md) e os textos do painel em português, inglês e espanhol. Para testes com serviços, verificar primeiro o Docker local e usar apenas imagens oficiais verificadas. Se estiver indisponível, interromper esses testes e pedir orientação.

**Teste final** — Em uma caixa isolada, propor “Newsletters e Ofertas”, aprovar, confirmar a visibilidade na autorização correta e mover um lote com UIDs conhecidos. Conferir origem, destino, `destinationUidValidity` e `newUids` quando fornecidos pelo servidor. Repetir o cenário com recusa e comprovar que nenhuma mensagem foi movida.
