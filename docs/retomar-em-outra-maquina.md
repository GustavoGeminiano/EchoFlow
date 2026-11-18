# Retomar e validar a sprint 1

Ler o resumo atual da sprint no Notion antes de começar. Conferir branch e alterações locais antes de atualizar código. A cada avanço, atualizar resumo, histórico e tarefa no Notion com autoria, evidências, bloqueios e próximo passo.

## Preparação Ubuntu e Windows

Instalar Git e Node 20+. Clonar o repositório, buscar as branches e escolher a branch indicada no Notion. Em clone novo, executar:

```sh
npm ci
npm test
npm run environment
npm run diagnose
npm run harness:config
```

Os comandos não exigem Python ou utilitários Linux. Inventário usa APIs Node e lê /etc/os-release apenas no Linux. Não publica dados automaticamente. Registrar saída relevante no Notion; manter nomes de máquina, tokens e configurações completas privados.

## Configuração local dos harnesses

harness:config gera JSON com caminhos absolutos calculados nesta máquina. Mesclar apenas a entrada echoflow no arquivo do cliente; preservar outros servidores e credenciais. Não copiar os caminhos de Gustavo. Após mover o projeto ou trocar Node, gerar novamente. Compilar antes de conectar.

- Codex: usar `codex mcp add echoflow -- <executável-node> <arquivo-dist/index.js>`, substituindo pelos valores gerados. Não duplicar uma entrada existente. Conferir com `codex mcp get echoflow`.
- Claude Code: usar `claude mcp add --scope local --transport stdio echoflow -- <executável-node> <arquivo-dist/index.js>`. Conferir com `claude mcp list`. Health check não comprova chamada da ferramenta numa conversa.
- Antigravity: mesclar a entrada gerada na configuração MCP; recarregar pelo gerenciador do app e conferir diagnostics. Configuração gravada não comprova conexão.

Referências: https://developers.openai.com/learn/docs-mcp ; https://antigravity.google/docs/mcp ; https://code.claude.com/docs/en/mcp

## Checklist de ambiente real

Registrar distribuição/versão Windows, sessão gráfica, quantidade de monitores, resolução e escala. Preparar uma conta de teste ou VM com snapshot, quando disponível. Antes de cada cenário, restaurar o estado inicial documentado. A execução em CI não substitui o desktop real. No Wayland, confirmar permissões e backend de captura/entrada quando implementados.

## Proposta de divisão técnica — MVP-04

Usar inicialmente o harness como planejador e intérprete visual; o servidor MCP executa ferramentas locais e devolve observações. Isso evita acrescentar outro loop e outra chave de modelo ao servidor nesta fase. É uma proposta para revisão da equipe, não decisão aprovada. API/local/híbrido e orçamento dependem do modelo escolhido em cada harness. A visão histórica de inferência 100% local não está comprovada nem aprovada para este MVP.

## Proposta de cenário — MVP-05

Depois de revisar MVP-04, usar um navegador com perfil de teste para abrir uma página estática de fixture fornecida pelo próprio projeto, preencher um campo e confirmar um marcador verificável. Fixar texto, URL e estado inicial; redefinir formulário entre tentativas. Não depende de conta YouTube nem altera inscrição real. A fixture local já foi implementada; consultar docs/cenario-aceitacao.md. A adoção como cenário principal ainda depende de revisão da equipe. O cenário de download original poderá ser mantido como teste adicional após definir um artefato estável comum aos dois sistemas.

## Critério para concluir a sprint

Cada harness precisa descobrir e chamar diagnostics; capturar e executar ação mínima nos dois sistemas conforme critério do Notion. Registrar evidências e revisão por outra pessoa, publicar commits/PR e atualizar a memória. Enquanto algum item não for verificado, manter a sprint em andamento.
