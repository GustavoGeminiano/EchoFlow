# Validação Antigravity IDE — Desktop Windows (`MVP-12`)

- **Data (UTC):** `2026-11-23T20:01:59Z`
- **Ambiente:** Windows (`win32 x64`, Node `v24.18.0`), monitor `DISPLAY1` (`1600×900`, escala `1.0`, `per-monitor-v2`), backend `win32-user32` (`scripts/desktop/windows.ps1`), Antigravity IDE (`antigravity-desktop`)
- **Comando do observador:** `npm.cmd run acceptance:desktop:harness`
- **Resultado:** **`success: true`** (`9/9` critérios aprovados, `10` chamadas MCP, `0` falhas, latência média pós-`open` `346 ms`)
- **Critérios verificados pelo observador externo (`scripts/grade-harness-desktop.mjs`):** `harnessMatched`, `desktopMcpCalls`, `inputGranted`, `freshScreenshots`, `formConfirmed`, `exactDownload`, `resetObserved`, `withinSessionWindow`, `sessionStopped` — todos `true`.
- **Nota de privacidade:** nenhuma captura `.png` pessoal foi versionada; este diretório contém apenas `report.json` (com `auditDir` sanitizado), `desktop.jsonl`, `observations.json` e `prompt.txt`.
- **Ressalva transparente:** por ser um harness interativo (`interactiveHarness: true`, `toolRestrictionVerifiedByCliTrace: false`), a prova de uso exclusivo de `echoflow:desktop` durante a sessão foi confirmada pela auditoria/transcrição do turno. Esta rodada comprova o fluxo completo de `MVP-12` no Windows e é separada da bateria de 10 rodadas de `MVP-15`.
