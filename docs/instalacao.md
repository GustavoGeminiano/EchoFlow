# Instalação e primeiro teste (MVP-16)

> **Guia antigo.** O guia atual é [instalacao-e-uso.md](instalacao-e-uso.md).

Meta: outra pessoa instala e conclui o teste guiado em menos de 15 minutos por sistema. Ainda não medido com uma pessoa de fora; registre o tempo real em `docs/planejamento.md` quando fizer.

## 1. Pré-requisitos (≈5 min)

| | Windows 11 | Ubuntu 24.04+ (Wayland) |
| --- | --- | --- |
| Node.js 20+ e Git | `winget install OpenJS.NodeJS.LTS Git.Git` | `sudo apt install nodejs npm git` (ou nvm) |
| Harness | Claude Code (`claude`) e/ou Antigravity CLI (`agy`) logados | idem |
| Extra | — | `python3-gi gir1.2-gstreamer-1.0 gstreamer1.0-pipewire gstreamer1.0-plugins-base gstreamer1.0-plugins-good` |

## 2. Instalar o EchoFlow (≈3 min)

```sh
git clone https://github.com/giuliagranado/EchoFlow.git
cd EchoFlow
npm ci
npx playwright install chromium
npm test
```

Esperado: todos os testes passam (um teste de captura física fica `skipped` sem `ECHOFLOW_WINDOWS_CAPTURE_TEST=1`).

## 3. Conectar ao harness (≈2 min)

```sh
npm run build
npm run harness:config -- --desktop
```

Copie e rode o comando impresso para o seu harness, por exemplo:

```sh
claude mcp add --scope local --transport stdio echoflow -e ECHOFLOW_DESKTOP=1 -- <node> <EchoFlow>/dist/index.js
agy mcp add -e ECHOFLOW_DESKTOP=1 echoflow <node> <EchoFlow>/dist/index.js
```

Sem `--desktop`, o servidor expõe só `diagnostics`. Na conversa, peça: "chame a ferramenta diagnostics do echoflow". A resposta deve trazer `platform` e `desktopControl.implemented: true`.

## 4. Teste guiado (≈3 min)

Feche o que for pessoal na tela principal e deixe mouse e teclado livres.

```sh
node scripts/desktop-acceptance.mjs        # 20 alvos, sem modelo
npm run acceptance:claude:desktop          # o modelo do Claude Code faz a tarefa sozinho
npm run acceptance:agy:desktop             # idem com Antigravity
```

No Ubuntu, aceite o diálogo do sistema e marque **Permitir controle remoto**. No Windows não há diálogo: o controle começa no `open`. Cada comando imprime `success` e o caminho do `report.json` em `artifacts/`.

## Problemas comuns

- **`Executable doesn't exist ... ms-playwright`**: rode `npx playwright install chromium`.
- **`Fixture window is not under the pointer; refusing to click`** (Windows): outra janela está por cima, ou o Chromium abriu em outra tela. Use `ECHOFLOW_DESKTOP_MONITOR=<id>`.
- **`Refusing to run: ... already has an "echoflow" MCP server`** (agy): o runner não sobrescreve sua entrada. Rode `agy mcp remove echoflow` e tente de novo, ou rode o runner com a entrada removida.
- **Ubuntu `grantedDevices=0`**: você compartilhou a tela sem permitir controle remoto.
