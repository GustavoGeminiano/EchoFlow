# Validação da sprint 1

## Ambiente observado
Ubuntu 26.04 LTS, kernel Linux 7.0.0-43-generic x86_64, Node 20.18.0, npm 10.8.2. Terminal com XDG_SESSION_TYPE=wayland, DISPLAY=:0 e WAYLAND_DISPLAY=wayland-0. São dados do ambiente desta execução, não uma declaração de suporte universal.

## Evidências por harness
| Harness | Configuração | Resultado observado | Pendente |
| --- | --- | --- | --- |
| Codex 0.167.0-alpha.3.2 | Entrada echoflow criada com codex mcp add | app-server: initialize, mcpServerStatus/list descobriu diagnostics; mcpServer/tool/call executou diagnostics com sucesso | Teste desktop e Windows |
| Claude Code 2.1.197 | CLI executado via npx; configuração local do projeto | mcp list iniciou health check e informou Connected | Descoberta e chamada da ferramenta numa sessão do Claude; Windows |
| Antigravity desktop (Snap) | Entrada echoflow em ~/.gemini/config/mcp_config.json; arquivo anterior vazio preservado em backup | Runtime confirmou descoberta e execução de `diagnostics` no Ubuntu (`platform=linux`, `transport=stdio`, `graphicalSession=wayland`) | Fluxo completo (MVP-12) e Windows |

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
- Confirmar o servidor no gerenciador MCP do Antigravity e chamar diagnostics.
- Confirmar chamada de diagnostics no Claude Code, além do health check.
- Preparar ambientes Windows reais, escala/monitores e estratégia restaurável.
- Implementar captura e ação mínima; testar as permissões de Wayland antes de declarar suporte desktop.
- Registrar medições por SO/harness no Notion. Nenhuma tarefa deve ser concluída só por configuração gravada.

## Referências
- Codex: https://developers.openai.com/learn/docs-mcp
- Antigravity: https://antigravity.google/docs/mcp
