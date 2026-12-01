# Validação da sprint 1

> **Registro histórico da sprint 1.** Para os resultados mais recentes, veja [metricas.md](metricas.md).

## Ambiente observado
Windows (20/11/2026): Windows 11 Pro 10.0.26300, Node 26.13.0, npm 11.20.0, dois monitores (1920x1080 principal + secundário). `npm test`: 18/18.

Ubuntu 26.04 LTS, kernel Linux 7.0.0-43-generic x86_64, Node 20.18.0, npm 10.8.2. Terminal com XDG_SESSION_TYPE=wayland, DISPLAY=:0 e WAYLAND_DISPLAY=wayland-0. São dados do ambiente desta execução, não uma declaração de suporte universal.

## Evidências por harness
| Harness | SO | Configuração | Resultado observado | Pendente |
| --- | --- | --- | --- | --- |
| Claude Code 2.1.197 | Ubuntu | CLI via npx; configuração local do projeto | `mcp list` iniciou health check e informou Connected | Chamada numa sessão do Claude no Ubuntu |
| Claude Code 2.1.329 | Windows 11 | `claude -p --mcp-config <json> --strict-mcp-config` (sessão isolada, sem alterar config) | Init `echoflow: connected`; modelo carregou e chamou `mcp__echoflow__diagnostics`; retorno `platform=win32`, `desktopControl.backend=win32-user32` (20/11/2026, máquina do Arthur, execução por agente Claude Code) | Desktop real |
| Antigravity desktop (Snap) | Ubuntu | Entrada echoflow em ~/.gemini/config/mcp_config.json; arquivo anterior vazio preservado em backup | Runtime confirmou descoberta e execução de `diagnostics` (`platform=linux`, `transport=stdio`, `graphicalSession=wayland`) | Fluxo completo (MVP-12) |
| Antigravity IDE | Windows (Giulia Granado) | Entrada `echoflow` em `%USERPROFILE%\.gemini\config\mcp_config.json` com `ECHOFLOW_DESKTOP="0"` (21/11/2026) | Runtime do Antigravity IDE descobriu e executou `echoflow:diagnostics` (`platform=win32`, `architecture=x64`, `node=v24.18.0`, `transport=stdio`, `desktopControl.backend=win32-user32`, `desktopControl.implemented=false` por opt-in seguro, `graphicalSession=not-detected`) | Desktop real no Windows com `ECHOFLOW_DESKTOP="1"` (MVP-12) |
| Antigravity CLI `agy` 1.5.9 | Windows 11 | `agy mcp add echoflow <node> <dist>` temporário, removido após o teste | `agy -p` leu o schema e executou `call_mcp_tool` (`ServerName=echoflow`, `ToolName=diagnostics`); resposta `win32` (20/11/2026, máquina do Arthur, execução por agente Claude Code) | Desktop real |
| Codex 0.167.0-alpha.3.2 | Ubuntu | Entrada echoflow criada com codex mcp add | app-server descobriu e executou diagnostics | Execução e diagnostics no Windows (Codex mantido ativo no MVP) |

O app-server do Codex foi usado sem iniciar turno de modelo. A sessão temporária foi efêmera. A chamada retornou platform=linux, transport=stdio, desktopControl.implemented=false. graphicalSession=unknown no processo lançado pelo Codex: o harness não repassou XDG_SESSION_TYPE. Isso não significa que a sessão do terminal deixou de ser Wayland.

A configuração de cada usuário fica fora do repositório. Não copiar credenciais ou caminhos pessoais para os colegas.

## Verificação reproduzível

```sh
npm ci
npm test
npm run diagnose
```

O comando diagnose usa o cliente SDK e verifica handshake, descoberta e chamada. Ele se identifica como sdk-preflight e não conta como teste de um harness.

CI do scaffold: https://github.com/giuliagranado/EchoFlow/actions/runs/43249545031 (sucesso em Ubuntu e Windows). Esse resultado cobre protocolo/build; não há sessão gráfica no teste.

## Próximas verificações
- Chamada de `diagnostics` pelo Claude Code numa sessão no Ubuntu (no Windows já confirmada).
- Ação mínima física no Windows (captura já coberta; ver [windows-desktop.md](windows-desktop.md)).
- Estratégia restaurável (VM/snapshot ou conta de teste) nos dois sistemas.
- Registrar medições por SO/harness em `docs/metricas.md` e `docs/planejamento.md`. Nenhuma tarefa deve ser concluída só por configuração gravada.

## Referências
- Claude Code: https://code.claude.com/docs/en/mcp
- Antigravity: https://antigravity.google/docs/mcp
- Codex: https://developers.openai.com/learn/docs-mcp
