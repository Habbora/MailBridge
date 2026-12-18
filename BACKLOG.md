# Melhorias futuras do MailBridge

## Lixeira virtual por token

**Implementada na versão 2.0.**

O sistema cria uma pasta IMAP exclusiva por caixa e por autorização do agente. Quando o agente usar a lixeira, o MailBridge deve mover as mensagens para essa pasta, preservando a lixeira real do provedor.

- Para o agente, manter uma única pasta lógica chamada Lixeira. Ocultar o caminho físico, o mapeamento e as lixeiras de outros tokens nas listagens, buscas, prévias, resultados e erros do MCP.
- Aplicar o mesmo isolamento à restauração, à movimentação direta e à troca de versão de rascunhos. Bloquear tentativas de acessar a lixeira real ou a de outro token pelo caminho físico.
- Mostrar ao responsável pela caixa o destino real no painel de aprovação. Manter a confirmação humana e a exclusão permanente fora do MCP.
- Usar um identificador interno que não exponha o token. No OAuth, manter a mesma pasta nas renovações da mesma autorização.

Após revogar, use Contas → Recuperar mensagens da lixeira virtual para localizar a pasta. A restauração é feita no webmail.
