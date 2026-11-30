# UI Automation e Set-of-Marks no Windows (`elements`, `marks`, `click_mark`)

O worker desktop do Windows (o worker em Rust, se estiver disponível, ou o fallback [`scripts/desktop/windows.ps1`](../scripts/desktop/windows.ps1)), exposto via ferramenta MCP `desktop` ([`src/desktop.ts`](../src/desktop.ts), com `ECHOFLOW_DESKTOP=1`), implementa a extração da árvore do **Windows UI Automation** (PDF-18) e a numeração visual *set-of-marks* nas capturas de tela (PDF-19).

## Ações e parâmetros

### `elements`
Extrai elementos da árvore de UI Automation (`System.Windows.Automation` / `UIAutomationClient` em Windows PowerShell 5.1) da **janela em primeiro plano** por padrão, ou da janela de nível superior cujo título contenha o parâmetro opcional `window`.

- `window` *(opcional, string, 1–200 caracteres não vazios)*: filtro case-insensitive por substring no título da janela.
- `marks` *(opcional, boolean)*: quando `true`, desenha as caixas e os números (`id`) sobre a captura retornada via `System.Drawing`.
- `monitor` *(opcional, inteiro >= 0)*: seleciona o monitor de destino antes de extrair e capturar.

Cada item em `elements` contém:
- `id`: número da marcação (baseado em 1).
- `name`: nome acessível do controle (truncado em 120 caracteres).
- `controlType`: tipo do controle UIA sem o prefixo `ControlType.` (ex.: `Button`, `Edit`, `Hyperlink`, `CheckBox`).
- `automationId`: identificador `AutomationId` quando disponível.
- `bounds`: `{ x, y, width, height }` em **pixels físicos da captura do monitor selecionado** (subtraídos `left`/`top` do monitor; o worker roda com DPI awareness `per-monitor-v2`).
- `center`: `{ x, y }` do centro do elemento nas mesmas coordenadas do monitor.

### `screenshot` com `marks: true`
Quando `marks: true` é passado em `screenshot`, a imagem PNG retornada inclui os contornos e números das marcações do último resultado de `elements` no monitor selecionado (ou extrai da janela em foco caso ainda não haja elementos capturados para esse monitor).

### `click_mark`
- `mark` *(obrigatório, inteiro >= 1)*: move o cursor e executa clique esquerdo no `center` da marcação correspondente ao último resultado de `elements`.
- Falha com erro explícito se não houver `elements` anterior, se o monitor atual diferir do monitor da última captura de elementos, ou se `mark` estiver fora do intervalo `1..N`.

## Limites e comportamento

- **Apenas Windows:** no Ubuntu ([`scripts/desktop/portal.py`](../scripts/desktop/portal.py)), `elements`, `click_mark` e `marks: true` retornam o erro `'elements/marks are implemented only on Windows (UI Automation); AT-SPI pending'`.
- **Filtro e teto de elementos:** apenas elementos habilitados (`IsEnabled`), visíveis em tela (`!IsOffscreen`) e cuja área intersecta o monitor selecionado são retornados. O resultado é limitado a **200 elementos**, priorizando controles interativos (`Button`, `Edit`, `CheckBox`, `ComboBox`, `Hyperlink`, `ListItem`, `MenuItem`, `RadioButton`, `TabItem`, `TreeItem`, `Slider`, `Spinner`, `SplitButton`, `DataItem` e `Document` editável) e ignorando contêineres estruturais (`Window`, `Pane`, `RootWebArea`, etc.). A travessia limita-se a 4.000 nós / 4,5 s por chamada.
- **Aplicações Chromium/Electron:** o renderizador ativa a árvore UIA sob demanda na primeira consulta; quando uma janela `Chrome_WidgetWin*` ainda não expôs `Document`, o worker aguarda brevemente e repete a travessia uma vez.
- **Limites da sessão:** permanecem os limites globais da ferramenta `desktop` (5 minutos / 100 ações por sessão, 55 s por chamada, `stop` sempre disponível).

## Nota de privacidade

> **Atenção:** Os campos `name`, `windowTitle`, `automationId` e as imagens anotadas com `marks: true` podem conter conteúdo pessoal ou confidencial exibido nas janelas abertas (assuntos de e-mail, documentos, títulos de abas, notificações). **Nunca comite** saídas reais da área de trabalho, capturas pessoais ou títulos de janelas reais no repositório; utilize apenas a fixture isolada (`/desktop`) para testes e evidências publicáveis.

## Testes

```powershell
npm run build
node --test test/desktop.test.mjs
$env:ECHOFLOW_WINDOWS_CAPTURE_TEST='1'; node --test test/windows-worker.test.mjs
```
