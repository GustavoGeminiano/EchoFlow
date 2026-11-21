# Instalação e Uso do EchoFlow (Ubuntu e Windows)

Guia consolidado (`MVP-16`) para instalar, validar e executar o servidor MCP **EchoFlow** em menos de 15 minutos no **Ubuntu (Wayland)** e no **Windows 10/11**, cobrindo **Codex**, **Antigravity** e **Claude Code**.

---

## 1. Pré-requisitos por sistema

### Comuns (Ubuntu e Windows)
- **Git** e **Node.js 20+** (testado em Node `v20.18.0`, CI Node `22` e Windows local Node `v24.18.0`).
- Navegador **Chromium** do Playwright (instalado pelo comando `npx playwright install chromium` para rodar as fixtures e testes E2E).

### Ubuntu (Wayland / GNOME)
- Sessão gráfica Wayland com **XDG Desktop Portal** (`RemoteDesktop` + `ScreenCast`), **Python 3** do sistema, **PyGObject** (`python3-gi`) e **GStreamer/PipeWire** (`gir1.2-gstreamer-1.0`, `gstreamer1.0-pipewire`, `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good`).
- Caso o Python do sistema esteja em outro caminho, defina `ECHOFLOW_PYTHON`.

### Windows 10/11
- **PowerShell** (`powershell.exe`, padrão do Windows) com `System.Windows.Forms` e `System.Drawing` para o worker Win32 (`scripts/desktop/windows.ps1`), incluindo DPI `per-monitor-v2`, injeção via `SendInput` e UI Automation (`elements`, `marks`, `click_mark`; detalhes em [windows-desktop.md](windows-desktop.md) e [windows-uia.md](windows-uia.md)).
- Sessão de desktop **desbloqueada e interativa** (o Win32 não injeta cliques em tela bloqueada ou UAC elevado, salvo processo elevado).
- Caso a `ExecutionPolicy` do PowerShell bloqueie `npm.ps1` ou `npx.ps1`, execute explicitamente `npm.cmd` e `npx.cmd`.

---

## 2. Instalação e verificação local (~3 minutos)

Clone o repositório e execute a validação inicial (sem controle físico do desktop):

```sh
git clone https://github.com/giuliagranado/EchoFlow.git
cd EchoFlow
npm ci
npm test
npx playwright install chromium
npm run test:browser
```

Para inventariar o ambiente, validar o protocolo MCP via `stdio` e gerar o bloco JSON com caminhos absolutos da sua máquina:

```sh
npm run environment
npm run diagnose
npm run harness:config
```

Opcionalmente, no Windows 10/11 (após `npx playwright install chromium` e `npm run build`), você pode validar captura física multi-monitor e UI Automation (`elements`, `marks`, `click_mark`) ao vivo em um PowerShell **interativo** (não mexa no mouse nem no teclado durante o teste; não funciona dentro de sandboxes/sessões isoladas não interativas):

```powershell
$env:ECHOFLOW_WINDOWS_CAPTURE_TEST='1'; node --test test/windows-worker.test.mjs
```

> **Importante:** Nunca copie caminhos de máquina de outro integrante. Execute `npm run harness:config` localmente e recompile (`npm run build`) sempre que atualizar o código.

---

## 3. Configuração dos Harnesses

Por segurança, o servidor MCP expõe apenas a ferramenta de leitura `diagnostics` por padrão. O controle real de tela/mouse/teclado (`desktop`) só é registrado com opt-in explícito:

```json
"env": {
  "ECHOFLOW_DESKTOP": "1",
  "ECHOFLOW_HARNESS": "<nome-do-harness>",
  "ECHOFLOW_AUDIT_DIR": "/caminho/absoluto/para/artifacts/audit"
}
```

### Codex CLI
- **Registro global básico (somente `diagnostics`):**
  ```sh
  codex mcp add echoflow -- <caminho-node> <caminho-repo>/dist/index.js
  codex mcp get echoflow
  ```
- **Aceitação autônoma isolada (`desktop` via CLI):** o runner `npm run acceptance:desktop:autonomous` configura um `codex exec --ephemeral --ignore-user-config` temporário com `--disable shell_tool`, `--disable multi_agent` e apenas `desktop` habilitado, sem alterar a configuração global do usuário. Veja [execução autônoma Codex](codex-desktop-autonomous.md) e [execução em duas telas](codex-dual-monitor-autonomous.md).

### Antigravity
- Em `~/.gemini/config/mcp_config.json` (ou equivalente da sua instalação), adicione `ECHOFLOW_DESKTOP="1"`, `ECHOFLOW_HARNESS="antigravity-desktop"`, `ECHOFLOW_AUDIT_DIR` e, para sessões de duas telas, `ECHOFLOW_SESSION_MS="420000"`.
- Recarregue o servidor MCP e execute o observador externo:
  ```sh
  npm run build
  npm run acceptance:desktop:harness
  ```
- Pelo runner CLI autônomo (detalhes em [harness-autonomous.md](harness-autonomous.md)): `npm run acceptance:agy` (navegador), `npm run acceptance:agy:repeat`, `npm run acceptance:agy:desktop` e `npm run acceptance:agy:desktop:repeat`.
- Consulte o passo a passo completo em [aceitação no Antigravity](antigravity-desktop.md). Ao terminar os testes, remova `ECHOFLOW_DESKTOP` (ou volte para `"0"`).

### Claude Code
- **Registro local básico:**
  ```sh
  claude mcp add --scope local --transport stdio echoflow -- <caminho-node> <caminho-repo>/dist/index.js
  claude mcp list
  ```
- **Aceitação desktop (`MVP-13`):** utilize o observador compartilhado com `ECHOFLOW_HARNESS_NAME=claude-code` (`npm run acceptance:desktop:harness`) ou os runners CLI dedicados integrados na `main` com `--output-format stream-json --strict-mcp-config --tools "" --allowedTools mcp__echoflow__desktop`: `npm run acceptance:claude:desktop`, `npm run acceptance:claude:desktop:repeat` e `npm run acceptance:claude:repeat` (veja [harness-autonomous.md](harness-autonomous.md)).

---

## 4. Executando os cenários de aceitação

1. **Fixture isolada em navegador (sem controle desktop real):**
   ```sh
   npm run fixture
   # Abre http://127.0.0.1:4317 (veja docs/cenario-aceitacao.md)
   ```
2. **Sessão interativa manual da ferramenta `desktop` (`ECHOFLOW_DESKTOP=1`):**
   ```sh
   npm run desktop:session
   ```
   Envie `{"action":"open"}` primeiro; no Ubuntu, aceite o diálogo selecionando o(s) monitor(es) e ativando **Permitir interação remota**; depois envie ações JSON (`screenshot`, `click`, `type`, `list_monitors`, `select_monitor`, `stop`).
3. **Suíte guiada determinística (20 alvos + 12 ações):**
   - Monitor único: `npm run acceptance:desktop` ([guia Ubuntu](ubuntu-desktop.md)).
   - Duas telas Ubuntu: `node scripts/desktop-multimonitor-acceptance.mjs` ([guia multi-monitor](ubuntu-multimonitor.md)).
4. **Aceitação autônoma com modelo + observador externo:**
   - Codex monitor único: `npm run acceptance:desktop:autonomous`
   - Codex duas telas: `ECHOFLOW_DUAL_MONITOR=1 npm run acceptance:desktop:autonomous`
   - Bateria de repetibilidade (10 rodadas): `npm run acceptance:desktop:repeat`
   - Harnesses interativos (Antigravity / Claude Code): `npm run acceptance:desktop:harness` (adicione `ECHOFLOW_DUAL_MONITOR=1` para duas telas).

---

## 5. Troubleshooting rápido

| Sintoma | Causa provável | Como resolver |
| --- | --- | --- |
| Erro `Call open first` ao chamar `list_monitors` / `select_monitor` | O modelo chamou descoberta antes de abrir a sessão | Chamar `action="open"` **primeiro**; ele já retorna `monitors` e a captura inicial. |
| `Portal consent timed out` / `devices=0` no Ubuntu | Diálogo do portal passou de 45 s ou faltou ativar **Permitir interação remota** | Reabrir com `open`, selecionar a(s) tela(s) e marcar **Permitir controle remoto** antes de compartilhar. |
| 1º clique em `Reiniciar` não limpa o formulário após baixar o CSV | O pop-up/bolha de download do Chromium ficou sobre ou absorveu o 1º clique | Conferir o screenshot após o clique em `Reiniciar` e clicar novamente caso o texto ainda não mostre `Aguardando confirmação`. |
| Timeout em duas telas no Antigravity (`240 s` / `300 s`) | Cada turno interativo leva ~19–21 s no modelo + tempo de diálogo, embora o MCP responda em ~245 ms | Validar 1 tela primeiro (~140 s); em 2 telas usar `ECHOFLOW_TIMEOUT_MS=420000` e `ECHOFLOW_SESSION_MS=420000`. |
| Digitação foi para a janela errada após `select_monitor` | Selecionar/capturar um monitor não muda o foco de teclado no compositor | Clicar explicitamente dentro do campo `#message` da janela desejada antes de `type` ou `key`. |
| Janela encoberta em 2 telas (`HDMI-1` / `DP-1`) | Outra janela ficou em primeiro plano sobre a fixture | Não sobrepor outras janelas às fixtures durante o ensaio; o agente deve parar e relatar honestamente se a fixture não estiver visível. |
| Falha no Windows com UAC ou tela bloqueada | Sessão sem desktop ativo ou janela de privilégio elevado | Manter a sessão Windows desbloqueada e testar com a janela da fixture em foco normal de usuário. |
| `npm.ps1` / `npx.ps1` bloqueado por `ExecutionPolicy` no PowerShell | Política de scripts do PowerShell restringe wrappers `.ps1` | Executar `npm.cmd` e `npx.cmd` explicitamente (ou ajustar `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`). |
| `CopyFromScreen` retorna `"Identificador inválido"` no Windows | Processo rodou em sessão/sandbox isolado não interativo ou tela bloqueada | Executar o comando em um PowerShell interativo na sessão de desktop desbloqueada do usuário. |

---

## 6. Fluxo de memória no GitHub (Issues, Milestones e Project)

A memória do projeto fica integralmente no GitHub (não utilize Notion):
- **Regras permanentes para IAs e equipe:** [AGENTS.md](../AGENTS.md) e [docs/projeto/README.md](projeto/README.md).
- **Sprints e critérios de saída:** [docs/projeto/sprints.md](projeto/sprints.md).
- **Quadro Kanban / Tabela:** https://github.com/users/GustavoGeminiano/projects/1
- **Issues (`MVP-01` a `MVP-17`):** `gh issue list -R giuliagranado/EchoFlow --state all`
- **Métricas consolidadas:** `npm run metrics` (comparar com [docs/metricas.md](metricas.md)).

> **Privacidade:** Nunca versione capturas de tela pessoais (`artifacts/` está no `.gitignore`) nem tokens/credenciais.
