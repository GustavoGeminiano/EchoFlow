# Claude Code e Antigravity executando a fixture de forma autônoma

`scripts/harness-autonomous.mjs` entrega ao modelo do harness o mesmo objetivo da [fixture de aceitação](cenario-aceitacao.md) — confirmar `EchoFlow OK`, baixar o CSV, reiniciar e observar o estado vazio — e deixa o modelo escolher as ações pela ferramenta MCP `browser`. É o equivalente, para Claude Code e Antigravity, do runner Codex documentado em [codex-autonomous.md](codex-autonomous.md).

```sh
npx playwright install chromium        # uma vez por máquina
npm run acceptance:claude              # uma rodada
npm run acceptance:agy
npm run acceptance:claude:repeat       # bateria de 10 rodadas independentes
npm run acceptance:agy:repeat
```

Saídas em `artifacts/<harness>-autonomous-*` / `artifacts/<harness>-repeatability-*` (ignorado pelo Git): `report.json`, `events.jsonl` (stream bruto), `browser/` (trajetória e capturas da fixture), `trace-summary.jsonl` (publicável). A bateria usa a regra já existente: 10 rodadas, meta ≥9; duas falhas encerram; falhas nunca são descartadas.

## O que é isolado

- **Claude Code:** `claude -p --mcp-config <outDir>/mcp-config.json --strict-mcp-config --tools "" --allowedTools mcp__echoflow__browser --permission-mode dontAsk --no-session-persistence --output-format stream-json --verbose --model sonnet` (`ECHOFLOW_CLAUDE_MODEL` troca o modelo). Nenhuma ferramenta nativa fica disponível e a configuração do usuário não é tocada.
- **Antigravity CLI:** o `agy` não aceita MCP por sessão. O runner recusa rodar se já houver uma entrada `echoflow` em `~/.gemini/config/mcp_config.json` (o mesmo arquivo do app Antigravity), adiciona a entrada com `agy mcp add -e ...`, executa `agy -p --output-format stream-json --dangerously-skip-permissions` e **restaura os bytes originais** no `finally`. Não rodar duas baterias agy ao mesmo tempo, nem com o app Antigravity usando MCP. `ECHOFLOW_AGY_MODEL` troca o modelo; sem ele, vale o padrão do CLI (`~/.gemini/antigravity-cli/settings.json`).
- O servidor recebe só `ECHOFLOW_BROWSER=1`; **nunca** `ECHOFLOW_DESKTOP`. É Chromium headless em loopback, sem entrada no SO.

## Avaliação independente

`scripts/grade-autonomous.mjs` usa como verdade a trajetória `browser.jsonl` e os bytes do CSV baixado, não o texto do modelo. Os eventos de cada harness são normalizados (Codex, Claude, agy) para: chamadas concluídas de `echoflow/browser`, turno concluído e ferramentas externas. Critérios: saída 0, turno concluído, chamadas MCP reais, confirmação observada, CSV exato, hash do download, reset observado e `noForeignTools`. Exceções de `noForeignTools`, definidas antes das baterias: `ToolSearch` do Claude e `read_file` do agy dentro de `.gemini/antigravity-cli/mcp/echoflow/` (leitura do schema).

## Resultados no Windows (20/11/2026)

Windows 11 Pro 10.0.26300, Node 26.13.0, máquina do Arthur, executado por agente Claude Code. Modo **navegador** (`desktopInput=false`): valida o loop harness → MCP → observação → decisão, não o controle do desktop.

| Harness | Modelo | Resultado | Chamadas MCP por rodada | Custo |
| --- | --- | --- | --- | --- |
| Claude Code 2.1.329 | `claude-sonnet-5-5` | **10/10** | 7 bem-sucedidas; em 3 rodadas, um `observe` antes de `open` foi recusado (`Call open first`) e o modelo se recuperou | 0,659 USD no total |
| Antigravity CLI 1.5.13 | `gemini-3.8-flash-low` | **9/10** (meta ≥9 atingida) | 8 | não exposto pelo CLI |

A falha agy (rodada 8) cumpriu todos os critérios de resultado, mas reprovou em `noForeignTools`: o modelo usou `read_file` para reabrir capturas que o próprio agy salvou do retorno do MCP (`brain/<conversa>/.system_generated/steps/*/media_0.png`). Mantida como falha porque a regra foi fixada antes da bateria. Antes da próxima bateria, a equipe pode decidir se essa leitura conta como observação legítima. Se contar, registrar a mudança de regra e não reavaliar as rodadas antigas.

Evidências sanitizadas (sem caminhos absolutos, IDs de conversa ou capturas): [claude-browser-windows](evidence/claude-browser-windows/report.json), [agy-browser-windows](evidence/agy-browser-windows/report.json). Linhas por rodada em [métricas](metricas.md).

## Limites

- Não é o fluxo pelo desktop real: não conta para MVP-12/13 (critério: tarefa no desktop em Ubuntu e Windows) nem para a matriz MVP-15.
- Ubuntu não foi medido com esses runners.
- A versão do `agy` se atualiza sozinha (1.5.9 → 1.5.13 durante o trabalho). O formato `stream-json` pode mudar; o grader falha fechado se não reconhecer chamadas.
