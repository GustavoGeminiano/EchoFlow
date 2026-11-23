# EchoFlow

Servidor MCP local para o projeto EchoFlow (`TypeScript`, transporte `stdio`, ferramenta `diagnostics` e backends experimentais `browser` e `desktop` sob opt-in explícito).

Repositório: https://github.com/giuliagranado/EchoFlow

## Guias principais

- **Instalação e uso (<15 min, Ubuntu e Windows):** [docs/instalacao-e-uso.md](docs/instalacao-e-uso.md)
- **Roteiro de demonstração e entrega:** [docs/roteiro-demonstracao.md](docs/roteiro-demonstracao.md)
- **Memória do projeto no GitHub:** [AGENTS.md](AGENTS.md) e [docs/projeto/README.md](docs/projeto/README.md) (Issues `#10`–`#27`, Milestones 1–4 e [GitHub Project](https://github.com/users/GustavoGeminiano/projects/1))

## Instalar e testar (Ubuntu e Windows)

Instale Node.js 20 ou superior e npm. Na raiz do projeto:

```sh
npm ci
npm run build:win-worker   # opcional, só Windows (requer Rust); sem ele o worker PowerShell é usado
npm test
npx playwright install chromium
npm run test:browser
```

Para executar o servidor MCP manualmente (`stdio`, aguarda mensagens em `stdin`):

```sh
npm start
```

Para integrar a um cliente MCP (Codex, Antigravity ou Claude Code), aponte para `node` e para o caminho absoluto de `dist/index.js` gerado por `npm run harness:config` após `npm run build`:

```json
{
  "command": "node",
  "args": ["/caminho/absoluto/EchoFlow/dist/index.js"]
}
```

No Windows, use por exemplo `C:/projetos/EchoFlow/dist/index.js`. Se `node` não estiver no `PATH` do harness, informe o caminho absoluto do executável.

## Novidades da v0.2.0

- **Perfis de execução** `ECHOFLOW_PROFILE` / `--profile eco|balanced|max` ([`src/profiles.ts`](src/profiles.ts)): `eco` prioriza UI Automation e só devolve imagem quando pedida (JPEG 1024), `balanced` usa JPEG 1280 (melhor acerto por token na varredura de grounding), `max` mantém PNG nativo para apps visuais densos. Opções por chamada e `ECHOFLOW_CAPTURE_*` têm precedência.
- **Captura enxuta:** `format`/`quality`/`maxWidth`/`scale`, `includeImage: false` e `crop` nativo (zoom 1:1 em pixels da última captura, com `cropNative`).
- **`npm run fast:run`** ([`scripts/fast-run.mjs`](scripts/fast-run.mjs)): `DesktopSession` em processo, guiado por VLM local (Ollama), OpenAI-compatível ou Anthropic, com janela deslizante de imagens (`ImageHistoryBuffer`, 4 imagens no `balanced`) estável para cache de prompt.
- **`target_act`** (`ECHOFLOW_EXECUTOR=1`): executor híbrido que acha o alvo por UI Automation (`elements` + `click_mark`, sem tokens de visão) e só recorre ao grounding visual quando falha.
- **Host ACP quente do Antigravity:** um único processo `agy` ACP por bateria em `benchmark`, `harness:run` e no app (`--acp`), sem editar `mcp_config.json` global.
- **Replay resiliente** (`npm run task:replay`): pré-condições de tela, âncoras UIA gravadas pelo `click_mark` e autocorreção de um passo (UIA, depois grounding local) antes do fallback completo.
- **Worker Windows nativo em Rust** ([docs/windows-desktop.md](docs/windows-desktop.md#worker-nativo-em-rust-v020)): `npm run build:win-worker` gera `dist/echoflow-win-worker.exe` (DXGI + UIA3), 2,6–25× mais rápido que o PowerShell e usado automaticamente quando presente (`ECHOFLOW_WINDOWS_WORKER=auto|rust|ps1`), com fallback para `windows.ps1`.

## Estrutura

- `src/server.ts`: construção do servidor e registro das ferramentas (`diagnostics`, opt-in `desktop` e `browser`).
- `src/desktop.ts`: gerenciamento de sessão, limites (5 min / 100 chamadas / 55 s por ação), parada (`stop`) e auditoria `desktop.jsonl`.
- `scripts/desktop/portal.py`: worker Ubuntu Wayland (`xdg-desktop-portal` `RemoteDesktop` + `ScreenCast` + PipeWire, 1 e 2 monitores).
- `native/win-worker/`: worker Windows nativo em Rust (`echoflow-win-worker.exe`, mesmo protocolo do `windows.ps1`).
- `scripts/desktop/windows.ps1`: worker Windows PowerShell (`win32-user32`), fallback quando o binário Rust não existe.
- `src/index.ts`: inicialização do transporte `stdio`; logs somente em `stderr`.
- `test/*.test.mjs` e `e2e/*.test.mjs`: testes unitários, de protocolo MCP e E2E com Chromium.
- `.github/workflows/ci.yml`: CI em `ubuntu-latest` e `windows-latest` (no Windows também `cargo test` e o worker Rust); `.github/workflows/release.yml`: tags `v*` publicam `echoflow-win-worker-windows-x64.exe` + `SHA256SUMS.txt`.

O SDK oficial v1 foi fixado como base de compatibilidade do protocolo `2025-11-25`; migração para v2 deve ser avaliada antes de exigir capacidades novas. Referência: https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x

## Fluxo de contribuição

A gestão e continuidade do projeto ocorrem exclusivamente no GitHub ([AGENTS.md](AGENTS.md), [docs/projeto/README.md](docs/projeto/README.md) e [docs/projeto/sprints.md](docs/projeto/sprints.md)). Trabalhe em branches/PRs, execute `npm run check`, `npm test` e `npm run test:browser`, registre evidências na Issue correspondente e solicite revisão de outro integrante antes de marcar uma entrega como `Pronto`. Nunca versione credenciais ou capturas pessoais (`artifacts/`).

## Diagnóstico e cenário de aceitação

- Execute `npm run diagnose` para testar o protocolo com o cliente SDK. Consulte [as evidências da sprint 1](docs/validacao-sprint-1.md) e [o guia de retomada](docs/retomar-em-outra-maquina.md).
- Use `npm run environment` para inventário e `npm run harness:config` para gerar os caminhos locais de configuração.
- Execute `npm run fixture` e abra `http://127.0.0.1:4317`. Consulte [o cenário e seu reset](docs/cenario-aceitacao.md) e [a arquitetura MVP](docs/arquitetura-mvp.md).

## Fluxo pelo Codex, Antigravity e Claude Code

- **Codex (`browser`):** [CP2: execução e evidências](docs/codex-acceptance.md) (`npm run acceptance:codex`) e [execução autônoma em navegador](docs/codex-autonomous.md) (`npm run acceptance:autonomous`).
- **Controle nativo do desktop (`ECHOFLOW_DESKTOP=1`):**
  - Ubuntu monitor único (guiado e autônomo): [guia Ubuntu desktop](docs/ubuntu-desktop.md) e [Codex desktop autônomo](docs/codex-desktop-autonomous.md).
  - Ubuntu duas telas: [guia multi-monitor Ubuntu](docs/ubuntu-multimonitor.md) e [Codex autônomo em duas telas](docs/codex-dual-monitor-autonomous.md).
  - Antigravity / observador interativo: [aceitação desktop no Antigravity](docs/antigravity-desktop.md) (`npm run acceptance:desktop:harness`).
- **Métricas consolidadas:** [tabela de métricas](docs/metricas.md) (`npm run metrics`) e [revisão técnica do desktop](docs/revisao-desktop.md).

## Contexto anterior e licença

A [visão original](docs/visao-original.md) foi preservada como referência histórica.

Licença MIT: [LICENSE](LICENSE).
