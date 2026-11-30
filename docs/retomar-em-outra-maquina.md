# Retomar e validar a sprint 1

> **Guia da sprint 1 (novembro de 2026).** Para instalar e usar a versão atual, siga [instalacao-e-uso.md](instalacao-e-uso.md). Para registrar avanços, siga o [AGENTS.md](../AGENTS.md), que usa as Issues do GitHub. Use os comandos abaixo só como referência.

Ler [o planejamento e estado atual](planejamento.md) antes de começar (o Notion está em transição e fica só para leitura; o repositório passa a ser a memória compartilhada). Conferir branch e alterações locais antes de atualizar código. A cada avanço, atualizar `docs/planejamento.md` no mesmo PR com autoria, evidências, bloqueios e próximo passo.

## Preparação Ubuntu e Windows

Instalar Git e Node 20+. Clonar o repositório, buscar as branches e escolher a branch indicada no Notion. Em clone novo, executar:

```sh
npm ci
npm test
npm run environment
npm run diagnose
npm run harness:config
```

Os comandos não exigem Python ou utilitários Linux. Inventário usa APIs Node e lê /etc/os-release apenas no Linux. Não publica dados automaticamente. Registrar saída relevante no PR ou em `docs/planejamento.md`; manter nomes de máquina, tokens e configurações completas privados.

## Configuração local dos harnesses

Compilar antes de conectar (`npm run build`). `npm run harness:config` imprime em stdout o JSON da entrada `echoflow` com caminhos absolutos desta máquina e, em stderr, os comandos prontos de Claude Code e Antigravity. Com `npm run harness:config -- --desktop`, a entrada inclui `ECHOFLOW_DESKTOP=1` (controle real de mouse/teclado; só habilite quando for testar) e `ECHOFLOW_AUDIT_DIR` (pasta do registro, que guarda capturas da tela e o texto digitado). Não copiar os caminhos de outra pessoa. Após mover o projeto ou trocar o Node, gerar novamente.

- **Claude Code:** `claude mcp add --scope local --transport stdio echoflow [-e ECHOFLOW_DESKTOP=1] -- <node> <dist/index.js>` (o `-e` vem depois do nome; antes ele consome o nome como variável). Conferir com `claude mcp list` e, numa conversa, pedir a chamada de `diagnostics`. Health check (`Connected`) não comprova chamada da ferramenta. Para uma execução isolada sem alterar a configuração: `claude -p "..." --mcp-config <arquivo.json> --strict-mcp-config`.
- **Antigravity (app e CLI `agy`):** `agy mcp add [-e ECHOFLOW_DESKTOP=1] echoflow <node> <dist/index.js>` (flags antes do nome). A entrada vai para `~/.gemini/config/mcp_config.json`, o mesmo arquivo lido pelo app desktop; conferir com `agy mcp list` e remover com `agy mcp remove echoflow`. O `agy` não aceita MCP por sessão (`--settings` rejeita `mcpServers`), então qualquer runner precisa salvar e restaurar esse arquivo. Configuração gravada não comprova conexão: pedir a chamada de `diagnostics`.
- **Codex:** `codex mcp add echoflow -- <node> <dist/index.js>`; as evidências antigas continuam em `docs/codex-*.md`.

Referências: https://code.claude.com/docs/en/mcp ; https://antigravity.google/docs/mcp

## Checklist de ambiente real

Registrar distribuição/versão Windows, sessão gráfica, quantidade de monitores, resolução e escala. Preparar uma conta de teste ou VM com snapshot, quando disponível. Antes de cada cenário, restaurar o estado inicial documentado. A execução em CI não substitui o desktop real. No Wayland, confirmar permissões e backend de captura/entrada quando implementados.

## Proposta de divisão técnica — MVP-04

Usar inicialmente o harness como planejador e intérprete visual; o servidor MCP executa ferramentas locais e devolve observações. Isso evita acrescentar outro loop e outra chave de modelo ao servidor nesta fase. É uma proposta para revisão da equipe, não decisão aprovada. API/local/híbrido e orçamento dependem do modelo escolhido em cada harness. A visão histórica de inferência 100% local não está comprovada nem aprovada para este MVP.

## Proposta de cenário — MVP-05

Depois de revisar MVP-04, usar um navegador com perfil de teste para abrir uma página estática de fixture fornecida pelo próprio projeto, preencher um campo e confirmar um marcador verificável. Fixar texto, URL e estado inicial; redefinir formulário entre tentativas. Não depende de conta YouTube nem altera inscrição real. A fixture local já foi implementada; consultar docs/cenario-aceitacao.md. A fixture já inclui o download de um artefato estável (`echoflow-sample.csv`, bytes fixos) comum aos dois sistemas, sem executar instalador. A adoção formal como cenário principal ainda depende de registro da equipe.

## Critério para concluir a sprint

Cada harness precisa descobrir e chamar diagnostics; capturar e executar ação mínima nos dois sistemas conforme critério de saída da sprint em `docs/planejamento.md`. Registrar evidências e revisão por outra pessoa, publicar commits/PR e atualizar `docs/planejamento.md`. Enquanto algum item não for verificado, manter a sprint em andamento.
