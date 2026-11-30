# Controle nativo do Windows

O MCP `desktop` (com `ECHOFLOW_DESKTOP=1`) usa no Windows o worker nativo em Rust [`native/win-worker`](../native/win-worker/) quando compilado e, senão, o worker PowerShell/Win32 [`scripts/desktop/windows.ps1`](../scripts/desktop/windows.ps1), ambos iniciados por `src/desktop.ts` ([detalhes](#worker-nativo-em-rust-v020)). Não há diálogo de consentimento como no Ubuntu: o controle começa no `open`. Mesmas ações, limites e auditoria do [guia Ubuntu](ubuntu-desktop.md) (5 min / 100 chamadas por sessão, 55 s por chamada, `stop` sempre disponível, `ECHOFLOW_AUDIT_DIR`).

## Como funciona

- **DPI:** o worker ativa *per-monitor-v2* (`SetProcessDpiAwarenessContext(-4)`, com fallback para `SetProcessDPIAware`) antes de qualquer chamada de tela. Capturas, limites e cursor usam pixels físicos; o retorno informa `dpiAwareness`.
- **Monitores:** `list_monitors`, `select_monitor` e o argumento `monitor` seguem o contrato do Ubuntu. IDs começam em zero: principal primeiro, depois por posição (X, Y). Cada item traz `deviceName`, `primary`, `left`, `top`, `width`, `height`. As coordenadas `x/y` são pixels **da captura do monitor selecionado**; o worker soma `left/top` do monitor. `drag` aceita `toMonitor`.
- **Entrada:** `SendInput` para mouse e teclado; `SetCursorPos` para posicionar. Falhas dessas APIs (retorno zero / menos eventos inseridos) viram erro com o código Win32, em vez de sucesso silencioso.
- **Parada:** `stop`/`close`, erro ou limite encerram o worker e disparam `-ReleaseOnly` no worker ativo (`echoflow-win-worker.exe` ou `windows.ps1`), que solta Control/Shift/Alt (e variantes esquerda/direita) e o botão esquerdo e, se estiver pressionado, o direito do mouse. Isso cobre o caso de matar o worker no meio de um arraste ou atalho ([revisão](revisao-desktop.md)).

## Worker nativo em Rust (v0.2.0)

[`native/win-worker`](../native/win-worker/) é um executável único (`echoflow-win-worker.exe`, 0.47 MB, sem runtime) que fala o **mesmo protocolo JSON-lines** do `windows.ps1`: mesmas ações (`open`, `screenshot` com `format`/`quality`/`maxWidth`/`scale`/`crop`/`marks`, `elements`, `click_mark`, `steps`, `wait_until`, `expect`...), mesmas mensagens de erro, `backend: "win32-user32"` e o mesmo contrato de coordenadas (`width`/`height`, `coordinateWidth`, `scale`, `crop`/`cropNative`, `coordinateSpace: "screenshot-pixels"`). Acrescenta `worker: "rust-native"` e `workerTiming` (`actionMs`, `settleMs`, `captureMs`, `captureBackend`).

- **Seleção:** `ECHOFLOW_WINDOWS_WORKER=auto` (padrão) usa `dist/echoflow-win-worker.exe` ou `native/win-worker/target/release/echoflow-win-worker.exe` quando existe e cai para o `windows.ps1` quando não. `rust` exige o binário (erro pedindo `npm run build:win-worker`); `ps1`/`powershell` ou `ECHOFLOW_POWERSHELL` definido forçam o PowerShell.
- **Build:** `npm run build:win-worker` (Rust estável; `cargo build --release` + cópia para `dist/`). `npm run build` continua só `tsc`. A release `v*` publica `echoflow-win-worker-windows-x64.exe` + `SHA256SUMS.txt`.
- **Captura:** DXGI Desktop Duplication por monitor, com cópia do último frame (sem mudança = frame em cache) e fallback automático para GDI `BitBlt` + `CreateDIBSection` reutilizada (RDP, saída girada/HDR, `ACCESS_LOST` sem recuperação). `ECHOFLOW_WIN_CAPTURE=gdi` força o GDI. Redimensionamento bilinear (com pré-redução em caixa acima de 2×), PNG/JPEG e marcas desenhados em Rust.
- **UIA3:** `IUIAutomation` + `IUIAutomationCacheRequest` (mesmas propriedades, filtro *control view*, níveis interativos, limite de 200, ordem `(y, x, largura)`, guarda de 4000 nós / 4,5 s e nova tentativa no Chromium). `elements` vazio é `[]` (o PowerShell devolve `{}`).
- **Parada:** `-ReleaseOnly` / `--release-only` (ou `ECHOFLOW_RELEASE_ONLY=1`) solta modificadores e botões e sai em ~15 ms; `DesktopSession.stop()` dispara o mesmo modo para os dois workers.

Comparação lado a lado (23/11/2026, Windows 11 Pro 10.0.26300, Ryzen 5 5600, 2 monitores 1920x1080, fixture `/desktop` em Chromium maximizado; mesmo JSON-lines direto no worker, sem MCP):

| Operação (mediana de 5, ms) | Rust nativo | PowerShell | Ganho |
| --- | ---: | ---: | ---: |
| `open` (spawn + 1º frame PNG) | 107.3 | 583.9 | 5.4× |
| `screenshot` PNG nativo 1920x1080 | 15.6 | 83.3 | 5.3× |
| `screenshot` JPEG 1280 q75 | 17.7 | 65.6 | 3.7× |
| `screenshot` `crop` 64x48 | 1.4 | 32.6 | 22.8× |
| `elements` Chromium, `includeImage:false` | 66.3 | 174.6 | 2.6× |
| `elements` Chromium, JPEG 1280 | 66.6 | 113.9 | 1.7× |
| `wait_until` `screen_stable` (400 ms) | 405.6 | 496.6 | 1.2× |
| `-ReleaseOnly` (processo frio até sair) | 14.5 | 364.5 | 25.2× |

Lista de `elements` idêntica à do PowerShell na mesma janela (55/55 itens, 0 diferenças) e frame DXGI idêntico pixel a pixel ao GDI. `wait_until screen_stable` é limitado pelo próprio `stableMs`; o worker Rust acorda exatamente ao fim dele em vez de no próximo ciclo de 175 ms.

## Validação nesta versão

| Item | Resultado | Evidência |
| --- | --- | --- |
| Sintaxe PowerShell | CI Windows (parser) | `test/desktop.test.mjs` |
| `-ReleaseOnly` sai com código 0 | teste automatizado (PowerShell e Rust) | `test/desktop.test.mjs`, `test/windows-rust-worker.test.mjs` |
| Captura física em duas telas, sem injetar entrada | ✔ 20/11/2026, Windows 11 Pro 10.0.26300: `per-monitor-v2`, DISPLAY1 1920x1080 em (0,0) principal, DISPLAY2 1920x1080 em (1920,102); capturas com o tamanho físico de cada tela e conteúdo distinto (hash SHA-256 do monitor 1 ≠ monitor 0), 227–324 ms após o `open`; ação após `stop` rejeitada | [windows-capture/report.json](evidence/windows-capture/report.json) |
| 12 ações físicas (`move`, `click`, `double_click`, `right_click`, `type`, `key`, `scroll`, `drag`, `wait`, `screenshot`, `stop`), confirmação, download, reset | ✔ 20/11/2026 nos dois monitores | [desktop-windows](evidence/desktop-windows/) |
| 20 alvos por tela, escala mista | ✔ DISPLAY1 100%: 20/20; DISPLAY2 150% (`devicePixelRatio=1.5`, calibração 1,5 px/CSS): 20/20; 42/42 ações < 1 s (média 299–300 ms) | idem |
| Ação após `stop` rejeitada | ✔ | idem |
| Claude Code controlando o desktop real (modelo escolhe as coordenadas pelas capturas) | ✔ **10/10** rodadas independentes, `claude-sonnet-5-5`, US$ 1,37 no total | [claude-desktop-windows](evidence/claude-desktop-windows/report.json) |
| Liberação de tecla/botão presos após `stop` durante arraste | implementado (`-ReleaseOnly`), não exercitado no meio de um arraste | — |

**Correção encontrada no teste físico:** a primeira versão montava as structs `INPUT` em PowerShell (`$inp.u.mi.dwFlags = ...`). O PowerShell altera uma cópia da struct aninhada, então o `SendInput` recebia eventos vazios, contava-os como inseridos e nada acontecia. Isso também anulava o `-ReleaseOnly`. As structs agora são montadas em C# (`EchoFlowWin.Native.Mouse/Key`). Os testes com worker simulado não pegavam isso; só o teste físico pegou.

**Menu aberto pelo `stop` (30/11/2026):** os dois workers sempre enviavam o evento de soltar o botão direito. Sem o botão pressionado, o Windows abria o menu de contexto do programa embaixo do ponteiro. Agora esse evento só é enviado se `GetAsyncKeyState` indicar que o botão está pressionado. Em uma página de teste no Windows 11, cada worker passou em 3 de 3 checagens: nenhum menu abriu, e o botão esquerdo com Ctrl e o botão direito foram soltos quando estavam pressionados. O worker Rust anterior, usado como controle, ainda abria o menu. Esse script de teste não está no repositório. Os testes automáticos conferem quais eventos são enviados, mas não a leitura do botão pelo `GetAsyncKeyState`, que só foi verificada nessa página.

**Aceitação com Claude Code em 30/11/2026:** foram 2 execuções locais com `claude-sonnet-5-5`, fora das 69 versionadas. A primeira **falhou**, antes da correção (`ea170ca`): a janela da fixture ficou atrás de outro programa, e o modelo parou sem clicar. Foi nela que o menu apareceu. A segunda, já com a correção (`4b59257`), passou nos 10 critérios.

**Janela que ficava atrás (30/11/2026):** às vezes, o Windows responde que o `SetWindowPos` funcionou, mas a janela continua atrás e sem a marca de fixada por cima (`WS_EX_TOPMOST`). Com uma página real e outro programa na frente, isso aconteceu em 9 de 9 tentativas sem modelo, conferidas pelos pixels da tela. A causa no Windows não foi encontrada. Agora o `win-raise.ps1` confere essa marca. Se ela faltar, ele minimiza e restaura a janela e tenta de novo. Se ainda falhar, para com um erro **antes de chamar o modelo**. Depois da mudança, a janela apareceu em 11 de 11 tentativas com uma página real e em 1 de 1 com uma página em branco. A aceitação com o modelo não foi repetida depois dessa mudança.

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
