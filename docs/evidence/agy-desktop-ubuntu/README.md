# Bateria Antigravity (`agy`) — Desktop Ubuntu Wayland (MVP-12 / MVP-15)

- **Data (UTC):** `2026-11-21T17:33:34Z` – `2026-11-21T18:04:41Z`
- **Commit base:** `b14026a` (`origin/main`)
- **Ambiente:** Ubuntu `26.04 LTS` (`Wayland`), monitor `HDMI-1` (`1440×900`, escala `1.0`), `agy` `1.2.7` (`harnessVersion` `1.5.14`), `xdg-desktop-portal`
- **Comando:** `node scripts/desktop-repeatability.mjs --harness agy --desktop`
- **Resultado:** **`9 / 10` sucessos** (`complete: true`, `meetsTarget: true`, meta `>= 9/10` atingida)
- **Tentativas aprovadas (`9`):** `attempt-01`..`04` e `attempt-06`..`10` — todas com `exitCode: 0`, `7` passos MCP (`open`, `click`, `type`, `click`, `click`, `click`, `stop`), `10/10` critérios de aceitação em `true` e `0` ferramentas estrangeiras.
- **Falha preservada (`attempt-05`):** encerrada com `exitCode: 1` e `0` chamadas MCP por erro de inicialização do backend (`failed to start conversation: backend returned an empty conversation id`).
- **Privacidade:** capturas `.png`, `events.jsonl` e `stderr.txt` locais não foram versionados; este diretório contém apenas `report.json`, `prompt.txt` e os logs estruturados `desktop.jsonl`, `observations.json` e `trace-summary.jsonl` por tentativa.
