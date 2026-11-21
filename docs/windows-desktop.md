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
| 12 ações físicas (`move`, `click`, `double_click`, `right_click`, `type`, `key`, `scroll`, `drag`, `wait`, `screenshot`, `stop`), confirmação, download, reset | ✔ 20/11/2026 nos dois monitores | [desktop-windows](evidence/desktop-windows/) |
| 20 alvos por tela, escala mista | ✔ DISPLAY1 100%: 20/20; DISPLAY2 150% (`devicePixelRatio=1.5`, calibração 1,5 px/CSS): 20/20; 42/42 ações < 1 s (média 299–300 ms) | idem |
| Ação após `stop` rejeitada | ✔ | idem |
| Claude Code controlando o desktop real (modelo escolhe as coordenadas pelas capturas) | ✔ **10/10** rodadas independentes, `claude-sonnet-5-5`, US$ 1,37 no total | [claude-desktop-windows](evidence/claude-desktop-windows/report.json) |
| Liberação de tecla/botão presos após `stop` durante arraste | implementado (`-ReleaseOnly`), não exercitado no meio de um arraste | — |

**Correção encontrada no teste físico:** a primeira versão montava as structs `INPUT` em PowerShell (`$inp.u.mi.dwFlags = ...`). O PowerShell altera uma cópia da struct aninhada, então o `SendInput` recebia eventos vazios, contava-os como inseridos e nada acontecia. Isso também anulava o `-ReleaseOnly`. As structs agora são montadas em C# (`EchoFlowWin.Native.Mouse/Key`). Os testes com worker simulado não pegavam isso; só o teste físico pegou.

**Janela por cima:** o Windows não deixa um processo em segundo plano trazer a própria janela para frente (*foreground lock*). Os runners deixam a janela da fixture *topmost* com [`win-raise.ps1`](../scripts/desktop/win-raise.ps1). Antes de qualquer clique, fazem um `move` e exigem que a página registre o ponteiro, senão abortam sem clicar. Essa trava impediu, no primeiro teste, um clique na janela do T3 Code que estava por cima.

Suíte física (deixe mouse e teclado livres; `ECHOFLOW_DESKTOP_MONITOR` escolhe a tela):

```powershell
npm run build
$env:ECHOFLOW_DESKTOP_MONITOR='1'; node scripts/desktop-acceptance.mjs
npm run acceptance:claude:desktop          # uma rodada do modelo
npm run acceptance:claude:desktop:repeat   # bateria de 10
```

Teste de captura reproduzível (só captura, nunca injeta entrada):

```powershell
npm run build
$env:ECHOFLOW_WINDOWS_CAPTURE_TEST='1'; node --test test/windows-worker.test.mjs
```

## Pendências

Pendentes: bateria Antigravity pelo desktop real (`npm run acceptance:agy:desktop:repeat`, com a configuração global do `agy` restaurada ao fim), arraste entre monitores no Windows e hotplug. O teste de duas telas `desktop-multimonitor-acceptance.mjs` continua específico do GNOME. Não publicar capturas da área de trabalho pessoal.
