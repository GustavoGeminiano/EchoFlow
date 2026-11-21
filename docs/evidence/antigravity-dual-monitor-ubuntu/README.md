# Evidência diagnóstica: Antigravity em duas telas (Ubuntu Wayland)

Registro das duas primeiras tentativas físicas em duas telas no Antigravity (`MVP-12` / `MVP-14`) em 20/11/2026 no Ubuntu 26.04 Wayland (`HDMI-1` `1440×900` em `(0,0)`, `DP-1` `1360×768` em `(1440,132)`, escala `1`).

Ambas falharam por **timeout do observador externo** (`success: false`, `timedOut: true`) e são preservadas integralmente sem repetição nem omissão. Os PNGs pessoais não são publicados e os caminhos locais foram normalizados nos relatórios.

## Comparativo das tentativas

| Tentativa | Timeout configurado | Consentimento (`open`) | Chamadas MCP | Latência média pós-open | Resultado por tela | Causa da falha |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 (`attempt-01-timeout-240s`) | 240 s | 4,62 s | 9 OK / 0 erros | 255 ms | `HDMI-1`: confirmou, baixou CSV e resetou; `DP-1`: iniciou seleção/clique | Cadência do modelo (~20 s/turno) + download pop-up absorvendo o 1º clique em `Reiniciar` excedeu 240 s |
| 2 (`attempt-02-timeout-300s`) | 300 s | 39,47 s | 11 OK / 0 erros | 245 ms | `HDMI-1`: confirmou, baixou CSV e resetou; `DP-1`: clicou, digitou e confirmou `EchoFlow OK` (iniciou clique de download) | Abertura com diálogo demorado (39,47 s) + ~19–21 s por turno atingiram o limite de 300 s antes do download/reset na `DP-1` e `stop` |

## Achados técnicos relevantes (`MVP-12` e `MVP-14`)

1. **Cadência por turno no harness interativo (~19–21 s/turno):** o backend MCP respondeu em `~245–255 ms` pós-`open` (com `0` erros MCP em ambas as tentativas), mas cada chamada de ferramenta no Antigravity somou ~20 s de inferência/aprovação de UI. Em 2 telas (~15–18 chamadas), o fluxo total precisa de ~340–400 s.
2. **Pop-up de download do Chromium sobre `Reiniciar`:** em ambas as tentativas, o clique no link `Baixar CSV de teste` na `HDMI-1` (passo 5) abriu o pop-up/bolha de download do Chromium, que absorveu o 1º clique em `Reiniciar` (passo 6), exigindo um 2º clique (passo 8 na tentativa 1; passo 7 na tentativa 2).
3. **Ajustes aplicados a partir do diagnóstico:**
   - `scripts/harness-desktop-acceptance.mjs` agora usa `420000 ms` (7 min) como timeout padrão quando `ECHOFLOW_DUAL_MONITOR=1` (mantendo `240000 ms` em monitor único) e instrui o modelo em `buildInteractiveDesktopPrompt` a conferir o screenshot após clicar em `Reiniciar` para repetir o clique se o pop-up de download tiver interceptado o primeiro.
   - `src/desktop.ts` aceita `ECHOFLOW_SESSION_MS` para permitir sessões >300 s em testes de duas telas em harnesses interativos sem alterar o limite padrão de 300 s.
