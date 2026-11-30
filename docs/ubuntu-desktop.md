# Controle nativo do Ubuntu

O backend experimental `desktop` usa RemoteDesktop + ScreenCast do XDG Desktop Portal para controlar a sessão Wayland real. É separado da ferramenta `browser`, que continua isolada no Playwright. O servidor registra `desktop` no Linux e no Windows com `ECHOFLOW_DESKTOP=1`; este guia detalha o caminho Ubuntu.

## Instalar e executar

Requisitos Ubuntu: Python 3 do sistema, PyGObject (`python3-gi`), GStreamer (`gir1.2-gstreamer-1.0`, `gstreamer1.0-pipewire`, `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good`), sessão gráfica com portal RemoteDesktop/ScreenCast. O Ubuntu de desenvolvimento já possuía esses componentes; o projeto não instala pacotes de sistema automaticamente. O executável padrão é `/usr/bin/python3`; `ECHOFLOW_PYTHON` permite especificar outro ambiente com GI.

```sh
npm ci
npm run desktop:session
```

Digite uma ação JSON por linha:

```json
{"action":"open"}
{"action":"screenshot"}
{"action":"click","x":200,"y":200}
{"action":"type","text":"EchoFlow OK"}
{"action":"key","keys":["Control","a"]}
{"action":"scroll","dy":100}
{"action":"drag","x":200,"y":200,"toX":300,"toY":300}
{"action":"wait","ms":500}
{"action":"stop"}
```

`open` exibe o diálogo do Ubuntu. Selecione um monitor e habilite controle remoto para usar entradas. O retorno informa `grantedDevices` e `inputGranted`: compartilhar tela sem permitir entradas pode produzir `devices=0`. Nesse caso captura funciona, mas entradas são recusadas. Cancelamento, ausência de frames, falha do worker e timeout encerram a sessão. Não há root, uinput, mudança de sessão gráfica ou alteração das permissões globais.

A ferramenta aceita também `move`, `double_click`, `right_click`, `close`. `key` suporta letras/números, Enter, Tab, Escape, Backspace, Delete, setas, Home, End e modificadores Control/Shift/Alt. Digitação Unicode depende do compositor/layout e precisa de verificação real.

## Coordenadas e observação

Use pixels da última imagem PNG retornada. A captura não é redimensionada. O backend converte pixels para o tamanho lógico informado pelo portal, relativo ao monitor selecionado. O backend Ubuntu permite múltiplos monitores autorizados por sessão, com `list_monitors`, `select_monitor` e argumento `monitor`; veja [o guia de duas telas](ubuntu-multimonitor.md). Mudanças de resolução/escala requerem nova captura antes da ação. Os 20 alvos foram validados no Ubuntu em escala `1:1` (`1440x900`) e em escala fracionária `1.25` / 125% (`1152x720` lógico, `1440x900` físico); esses dois resultados foram obtidos com monitor único (`HDMI-1`); duas telas físicas foram validadas depois em outra configuração ([duas telas](ubuntu-multimonitor.md)).

Cada ação aguarda 150 ms e solicita um frame novo (`keepalive-time=100` no PipeWire evita falso timeout quando a tela não sofre alteração visual); timeout de 5 segundos é erro, nunca sucesso com imagem anterior. A aplicação pode demorar mais para reagir: use `wait`/`screenshot` para observar. A captura confirma o estado visual, não prova sozinha que o aplicativo cumpriu o objetivo.

## Interrupção, métricas e auditoria

`stop`/`close` desconectam imediatamente o worker e a sessão do portal, inclusive durante uma solicitação pendente, registrando o motivo (`reason`/`stopReason`). Ctrl+C no terminal de validação fecha o transporte. Também é possível interromper pelo indicador de compartilhamento do Ubuntu. Não há atalho global próprio nesta versão.

Uma sessão dura no máximo 5 minutos e 100 chamadas, incluindo `open`; uma solicitação dura no máximo 55 segundos. `wait` aceita até 5 segundos, `type` até 1000 caracteres. Ações concorrentes são rejeitadas, sem fila; somente `stop` interrompe a ação atual. Depois de interrupção, erro ou limite é necessário novo `open`. Um erro posterior à injeção pode significar que a ação ocorreu mas a captura falhou; observe antes de repetir uma ação com efeitos externos.

Cada resposta retorna `step` e `durationMs` para medição de latência local. Quando `ECHOFLOW_AUDIT_DIR` está definido (ativado por padrão em `npm run desktop:session`), o servidor grava as capturas numeradas (`001-open.png`, etc.) e o log de trajetória `desktop.jsonl` com `timestamp`, `step`, `platform`, `harness` (`ECHOFLOW_HARNESS`), `action`, `params`, `before`, `after`, `durationMs`, `ok`, `result`/`error` e `stopReason`.

## Evidências e limites

Testes de contrato/lifecycle com worker simulado verificam validação, interrupção, concorrência, limites, timeout, revogação, métricas e log de trajetória (`desktop.jsonl`). Eles não comprovam movimento físico.

Execução guiada validada em Ubuntu 26.04 / GNOME 50.1 (Wayland, portal 1.21.1, monitor único `HDMI-1`):
- **Escala `1:1` (`1440x900` físico/lógico):** `npm run acceptance:desktop` aprovou com `grantedDevices=3` (`inputGranted=true`), 12/12 ações básicas, confirmação `"EchoFlow OK"`, download CSV exato, reset, **20/20 alvos acertados**, bloqueio pós-`stop` (`postStopError=true`) e **40/40 ações pós-`open` abaixo de 1 s** (`min=178 ms`, `avg=253 ms`, `p95=276 ms`, `max=568 ms`; `open`: `6044 ms`). Evidências em [report.json](evidence/desktop-ubuntu/report.json) e [desktop.jsonl](evidence/desktop-ubuntu/desktop.jsonl) (reavaliadas com o grader corrigido).
- **Escala fracionária `1.25` / 125% (`1440x900` físico, `1152x720` lógico):** `ECHOFLOW_DESKTOP_SCALE=1.25 npm run acceptance:desktop` aprovou com `portalScaleX=1.25`, `portalScaleY=1.25`, `devicePixelRatio=1.25`, `pxPerCssX≈1.562`, todas as 12 ações, **20/20 alvos acertados** e **40/40 ações pós-`open` abaixo de 1 s** (`min=161 ms`, `avg=261 ms`, `p95=290 ms`, `max=558 ms`; `open`: `4637 ms`), restaurando a escala `1.0` ao encerrar. Evidência em [report-scale-125.json](evidence/desktop-ubuntu/report-scale-125.json).

Permanecem pendentes: escala mista física e as baterias de Codex no Windows, Claude Code no Ubuntu e Antigravity desktop no Windows ([decisões](decisoes.md)). Duas telas físicas no Ubuntu: ver [ubuntu-multimonitor.md](ubuntu-multimonitor.md).

O comando interativo e o runner gravam imagens pessoais e logs somente em `artifacts/desktop-*` (ignorado pelo Git). Nunca publicar capturas da área de trabalho pessoal.

## Suite guiada de aceitação e calibração (20 alvos)

Para exercitar de forma reproduzível todas as ações (`open`, `move`, `click`, `double_click`, `right_click`, `type`, `key`, `scroll`, `drag`, `wait`, `screenshot`, `stop`), confirmação/download/reset, captura pós-ação, latência (`durationMs`), log `desktop.jsonl` e os 20 alvos em uma única execução no Ubuntu Wayland:

```sh
npm run acceptance:desktop
```

O script sobe a fixture `/desktop`, solicita o consentimento no diálogo do Ubuntu (habilite **Permitir controle remoto** além de selecionar o monitor), abre o Chromium visível e maximizado, calibra automaticamente origem e escala (`pxPerCssX`, `pxPerCssY`, `devicePixelRatio`), executa toda a sequência via MCP `desktop` e salva `report.json`, `desktop.jsonl`, screenshots e `echoflow-sample.csv` em `artifacts/desktop-acceptance-<timestamp>`. Esse teste ainda exige que um operador aprove o diálogo do portal no início. Com `ECHOFLOW_DESKTOP_SCALE=1.25`, aplica temporariamente escala fracionária no Mutter via D-Bus (`ApplyMonitorsConfig`, método `1`) e restaura a escala original no `finally`.

## Métricas e backend Windows

- **Métricas consolidadas (`MVP-09`):** execute `npm run metrics` para gerar a tabela e o resumo JSON das execuções versionadas em [docs/metricas.md](metricas.md).
- **Backend Windows (`scripts/desktop/windows.ps1`):** worker PowerShell/Win32 selecionado automaticamente no `win32` com `ECHOFLOW_DESKTOP=1`; DPI per-monitor-v2, múltiplos monitores, `SendInput` com verificação de erro e liberação de entradas no `stop`. Captura física em duas telas e entradas físicas validadas. Ver [windows-desktop.md](windows-desktop.md).

Fontes: [RemoteDesktop](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html), [ScreenCast](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html).

## Modelo controlando o desktop

O runner `npm run acceptance:desktop:autonomous` foi validado no Ubuntu: o modelo escolheu 8 chamadas desktop bem-sucedidas pelas screenshots e completou confirmação, download, reset e parada. A primeira abertura expirou e foi recuperada pelo modelo após consentimento. Consulte [execução e limites](codex-desktop-autonomous.md). Não houve novo teste físico Windows nem múltiplos monitores.

A bateria Codex desktop Ubuntu passou **10/10 rodadas independentes**, sem falhas/timeouts de abertura, após a correção de concorrência/persistência `accdf9b`. [Evidências e limites](evidence/codex-desktop-repeatability-ubuntu/README.md). A revisão identificou [pendências específicas do Windows](revisao-desktop.md), incluindo limpeza de entradas no encerramento forçado; CI verde não as comprova resolvidas.

## Múltiplos monitores Ubuntu

Implementação com múltiplos streams e coordenadas por monitor em [duas telas](ubuntu-multimonitor.md). Os resultados históricos acima foram obtidos com monitor único; não são evidência do suporte novo. A seleção da tela não muda o foco de teclado.
