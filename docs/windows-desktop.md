# Controle nativo do Windows

O MCP `desktop` (com `ECHOFLOW_DESKTOP=1`) usa no Windows o worker PowerShell/Win32 [`scripts/desktop/windows.ps1`](../scripts/desktop/windows.ps1), iniciado por `src/desktop.ts`. Não há diálogo de consentimento como no Ubuntu: o controle começa no `open`. Mesmas ações, limites e auditoria do [guia Ubuntu](ubuntu-desktop.md) (5 min / 100 chamadas por sessão, 55 s por chamada, `stop` sempre disponível, `ECHOFLOW_AUDIT_DIR`).

## Como funciona

- **DPI:** o worker ativa *per-monitor-v2* (`SetProcessDpiAwarenessContext(-4)`, com fallback para `SetProcessDPIAware`) antes de qualquer chamada de tela. Capturas, limites e cursor usam pixels físicos; o retorno informa `dpiAwareness`.
- **Monitores:** `list_monitors`, `select_monitor` e o argumento `monitor` seguem o contrato do Ubuntu. IDs começam em zero: principal primeiro, depois por posição (X, Y). Cada item traz `deviceName`, `primary`, `left`, `top`, `width`, `height`. As coordenadas `x/y` são pixels **da captura do monitor selecionado**; o worker soma `left/top` do monitor. `drag` aceita `toMonitor`.
- **Entrada:** `SendInput` para mouse e teclado; `SetCursorPos` para posicionar. Falhas dessas APIs (retorno zero / menos eventos inseridos) viram erro com o código Win32, em vez de sucesso silencioso.
- **Parada:** `stop`/`close`, erro ou limite encerram o worker e disparam `windows.ps1 -ReleaseOnly`, que solta Control/Shift/Alt (e variantes esquerda/direita) e os botões esquerdo/direito do mouse. Isso cobre o caso de matar o worker no meio de um arraste ou atalho ([revisão](revisao-desktop.md)).

## Validação nesta versão

| Item | Resultado | Evidência |
| --- | --- | --- |
| Sintaxe PowerShell | CI Windows (parser) | `test/desktop.test.mjs` |
| `-ReleaseOnly` sai com código 0 | teste automatizado | `test/desktop.test.mjs` |
| Captura física em duas telas, sem injetar entrada | ✔ 20/11/2026, Windows 11 Pro 10.0.26300: `per-monitor-v2`, DISPLAY1 1920x1080 em (0,0) principal, DISPLAY2 1920x1080 em (1920,102); capturas com o tamanho físico de cada tela e conteúdo distinto (hash SHA-256 do monitor 1 ≠ monitor 0), 227–324 ms após o `open`; ação após `stop` rejeitada | [windows-capture/report.json](evidence/windows-capture/report.json) |
| `move`, `click`, `type`, `key`, `scroll`, `drag` físicos | **pendente** | — |
| 20 alvos por tela / escala mista (DISPLAY2 aparece como 1280x720 para processo sem DPI awareness, indicando ~150%) | **pendente** | — |
| Liberação de tecla/botão presos após `stop` durante arraste | **pendente** (implementado, não exercitado fisicamente) | — |

Teste de captura reproduzível (só captura, nunca injeta entrada):

```powershell
npm run build
$env:ECHOFLOW_WINDOWS_CAPTURE_TEST='1'; node --test test/windows-worker.test.mjs
```

## Próximo teste físico

Em máquina Windows de teste (sem trabalho aberto), com mouse e teclado livres: `npm run desktop:session` e as ações do [guia Ubuntu](ubuntu-desktop.md), depois a suíte de 20 alvos em cada monitor. A suíte guiada `npm run acceptance:desktop` só usa Mutter/D-Bus para a troca opcional de escala (`ECHOFLOW_DESKTOP_SCALE`) e nunca foi executada no Windows; o teste de duas telas (`desktop-multimonitor-acceptance.mjs`) depende do GNOME. Não publicar capturas da área de trabalho pessoal.
