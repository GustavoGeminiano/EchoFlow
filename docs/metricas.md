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

Notas:
- `Tempo (s)` nas execuções `desktop-acceptance` inclui o tempo de aprovação humana do diálogo `open` (`6.04 s` em `1x` e `4.64 s` em `1.25x`); `Latência média (ms)` mede exclusivamente as 40 ações pós-`open`.
- `Custo (USD)` aparece como `n/a`: execuções via Codex usaram a conta configurada do harness (sem estimativa monetária exposta no trace) e as execuções `desktop-acceptance` não invocaram API de modelo.

## Esquema dos logs de trajetória (`ECHOFLOW_AUDIT_DIR`)

- **`browser.jsonl`** (`src/browser.ts`): `timestamp`, `action` (`{ action, selector, text }`), `state` (`method`, `desktopInput`, `url`, `value`, `result`, `success`, `download`), `durationMs`, `screenshot`.
- **`desktop.jsonl`** (`src/desktop.ts`): `timestamp`, `step`, `platform`, `harness` (`ECHOFLOW_HARNESS`), `action`, `params`, `before`, `after`, `durationMs`, `ok`, `result`/`error`, `stopReason`.

A linha `codex-desktop-autonomous-ubuntu` mede a rodada nativa do modelo. Os 9 registros incluem a primeira abertura expirada e 8 chamadas bem-sucedidas; latência média de 246 ms considera as 6 ações com captura após a abertura. O tempo soma chamadas do backend (inclusive consentimento/timeout), sem o tempo entre elas gasto pelo modelo. Não comparar essa duração diretamente com tempo total de uma tarefa humana. Uma única rodada aprovada com recuperação não mede repetibilidade.
