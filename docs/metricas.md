# Métricas e trajetórias (MVP-09)

Tabela consolidada gerada automaticamente a partir das evidências versionadas em `docs/evidence/` via:

```sh
npm run metrics
```

## Execuções registradas

| Execução | Data (UTC) | Harness / Runner | Modo / Backend | SO / Escala | Sucesso | Passos | Tempo (s) | Latência média (ms) | Tokens (in/out) | Custo (USD) |
| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| codex-ubuntu | 2026-11-18 00:57:57 | codex-app-server | playwright-browser (determinístico) | linux | Sim | 7 | 1.77 | 253 | - | n/a |
| codex-autonomous-blocked | 2026-11-18 02:06:11 | codex-exec | playwright-browser (autônomo) | linux | Não | 0 | - | - | 47192 / 146 | n/a |
| codex-autonomous-ubuntu | 2026-11-18 02:07:09 | codex-exec | playwright-browser (autônomo) | linux | Sim | 6 | 0.82 | 137 | 110932 / 333 | n/a |
| desktop-ubuntu-100 | 2026-11-18 03:43:58 | desktop-acceptance | xdg-desktop-portal | linux (1x (1440x900)) | Sim | 42 | 16.17 | 253 | - | n/a |
| desktop-ubuntu-125 | 2026-11-18 04:01:33 | desktop-acceptance | xdg-desktop-portal | linux (1.25x (1152x720)) | Sim | 42 | 15.08 | 261 | - | n/a |
| codex-desktop-autonomous-ubuntu | 2026-11-18 12:31:57 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 68.35 | 246 | 288032 / 529 | n/a |
| desktop-repeat-01 | 2026-11-18 12:46:18 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 4.72 | 234 | 219983 / 393 | n/a |
| desktop-repeat-02 | 2026-11-18 12:46:56 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 5.72 | 249 | 175689 / 347 | n/a |
| desktop-repeat-03 | 2026-11-18 12:47:31 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 4.25 | 247 | 175818 / 350 | n/a |
| desktop-repeat-04 | 2026-11-18 12:48:08 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 6.86 | 261 | 220254 / 386 | n/a |
| desktop-repeat-05 | 2026-11-18 12:49:11 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 27.34 | 253 | 203095 / 408 | n/a |
| desktop-repeat-06 | 2026-11-18 12:50:13 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 31.22 | 255 | 175728 / 359 | n/a |
| desktop-repeat-07 | 2026-11-18 12:51:12 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 5.48 | 251 | 219820 / 401 | n/a |
| desktop-repeat-08 | 2026-11-18 12:51:50 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 8.18 | 266 | 219743 / 382 | n/a |
| desktop-repeat-09 | 2026-11-18 12:52:36 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 8 | 5.44 | 259 | 197939 / 368 | n/a |
| desktop-repeat-10 | 2026-11-18 12:53:11 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 4.10 | 244 | 219828 / 400 | n/a |
| codex-dual-autonomous-ubuntu | 2026-11-20 19:06:57 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 18 | 8.58 | 271 | 348342 / 681 | n/a |
| dual-repeat-01 | 2026-11-20 19:34:36 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 15 | 21.55 | 248 | 272467 / 553 | n/a |
| dual-repeat-02 | 2026-11-20 19:35:33 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 19 | 16.33 | 298 | 308695 / 659 | n/a |
| dual-repeat-03 | 2026-11-20 19:36:32 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 15 | 51.02 | 226 | 290557 / 623 | n/a |
| dual-repeat-04 | 2026-11-20 19:38:12 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 22 | 26.16 | 352 | 334370 / 627 | n/a |
| dual-repeat-05 | 2026-11-20 19:39:17 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 19 | 19.30 | 221 | 334542 / 632 | n/a |
| dual-repeat-06 | 2026-11-20 19:40:16 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 16 | 9.45 | 225 | 372159 / 617 | n/a |
| dual-repeat-07 | 2026-11-20 19:41:09 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 16 | 21.76 | 233 | 376402 / 636 | n/a |
| dual-repeat-08 | 2026-11-20 19:42:13 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 16 | 10.55 | 228 | 398601 / 655 | n/a |
| dual-repeat-09 | 2026-11-20 19:44:05 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 21 | 27.86 | 286 | 341893 / 686 | n/a |
| dual-repeat-10 | 2026-11-20 19:45:08 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Não | 10 | 25.54 | 207 | 190584 / 406 | n/a |

Notas:
- `Tempo (s)` nas execuções `desktop-acceptance` inclui o tempo de aprovação humana do diálogo `open` (`6.04 s` em `1x` e `4.64 s` em `1.25x`); `Latência média (ms)` mede exclusivamente as 40 ações pós-`open`.
- `Custo (USD)` aparece como `n/a`: execuções via Codex usaram a conta configurada do harness (sem estimativa monetária exposta no trace) e as execuções `desktop-acceptance` não invocaram API de modelo.

## Esquema dos logs de trajetória (`ECHOFLOW_AUDIT_DIR`)

- **`browser.jsonl`** (`src/browser.ts`): `timestamp`, `action` (`{ action, selector, text }`), `state` (`method`, `desktopInput`, `url`, `value`, `result`, `success`, `download`), `durationMs`, `screenshot`.
- **`desktop.jsonl`** (`src/desktop.ts`): `timestamp`, `step`, `platform`, `harness` (`ECHOFLOW_HARNESS`), `action`, `params`, `before`, `after`, `durationMs`, `ok`, `result`/`error`, `stopReason`.

A linha `codex-desktop-autonomous-ubuntu` mede a rodada nativa do modelo. Os 9 registros incluem a primeira abertura expirada e 8 chamadas bem-sucedidas; latência média de 246 ms considera as 6 ações com captura após a abertura. O tempo soma chamadas do backend (inclusive consentimento/timeout), sem o tempo entre elas gasto pelo modelo. Não comparar essa duração diretamente com tempo total de uma tarefa humana. Uma única rodada aprovada com recuperação não mede repetibilidade.

As linhas `desktop-repeat-01` a `desktop-repeat-10` formam uma bateria predefinida e independente: **10/10 sucessos**, zero falhas/timeouts de abertura, meta >=9/10 atingida para Codex desktop Ubuntu/monitor único/escala 1:1. A rodada inicial e as suítes guiadas não entram no denominador. [Detalhes por tentativa](evidence/codex-desktop-repeatability-ubuntu/README.md). Uso agregado: 2027897 tokens de entrada (1820288 em cache), 3794 de saída; custo monetário indisponível.

A linha `codex-dual-autonomous-ubuntu` é uma única rodada com o modelo nos dois monitores, com 17 chamadas bem-sucedidas e 1 erro inicial de descoberta recuperado. Ela é separada da bateria 10/10 de um monitor. Foram verificados dois formulários, dois downloads e dois resets. [Evidências e limites](evidence/codex-dual-monitor-autonomous-ubuntu/README.md).

As linhas `dual-repeat-01` a `dual-repeat-10` formam uma bateria própria de DUAS telas: **9/10 tarefas aprovadas**, meta ≥9/10 atingida, 158 chamadas MCP bem-sucedidas e 11 com erro. A tentativa 10 concluiu DP-1, mas encontrou a fixture HDMI-1 encoberta e parou; falha preservada. Dez erros foram descoberta antes de open e um foi timeout de consentimento recuperado na rodada 3. A amostra não se mistura com a rodada inicial nem com a bateria de um monitor. [Detalhes, autoria e limites](evidence/codex-dual-monitor-repeatability-ubuntu/README.md). Tempo soma chamadas do backend, inclusive consentimento/timeout; não é duração ponta a ponta.
