# Aceitação desktop no Claude Code (MVP-13)

Este documento descreve o runner e o avaliador independente do **Claude Code** (`MVP-13`) sobre o servidor MCP `echoflow` (`ECHOFLOW_DESKTOP=1`) no **Ubuntu Wayland** (`xdg-desktop-portal`) e no **Windows** (`win32-user32`).

## Estado atual

- **Implementado e verificado em testes automatizados (contrato e saída `stream-json` simulada):**
  - Runner não interativo `scripts/claude-desktop-autonomous.mjs` (`node scripts/claude-desktop-autonomous.mjs`) suportando monitor único e `ECHOFLOW_DUAL_MONITOR=1` em Linux e Windows.
  - Flags verificadas com `@anthropic-ai/claude-code` `2.1.197` (`npx --no-install @anthropic-ai/claude-code --help`):
    - `-p --verbose --output-format stream-json --no-session-persistence`
    - `--strict-mcp-config --mcp-config <mcp-config.json>` (isola exclusivamente o servidor `echoflow`)
    - `--tools "" --allowedTools mcp__echoflow__desktop --permission-mode dontAsk` (desabilita ferramentas internas como `Bash`, `Read`, `Edit`, etc.)
  - Avaliadores `gradeClaudeDesktopAutonomous` e `gradeDualClaudeDesktopAutonomous` em `scripts/claude-desktop-autonomous.mjs`, combinando `gradeHarnessDesktop`/`gradeDualHarnessDesktop` com validação da trilha `stream-json` (`modelExitedSuccessfully`, `onlyDesktopTools`, `auditedModelActions`, `modelStoppedSession`).
  - Testes unitários e adversariais em `test/claude-desktop-autonomous.test.mjs`.
- **Windows:** desktop real validado em [10/10](evidence/claude-desktop-windows/report.json).
- **Pendente:** execução física no Ubuntu e revisão independente de outro integrante.

## Como executar (requer sessão autenticada do Claude Code e operador humano para consentimento no Ubuntu)

### Monitor único

```sh
npm run build
node scripts/claude-desktop-autonomous.mjs
```

### Duas telas físicas

```sh
npm run build
ECHOFLOW_DUAL_MONITOR=1 node scripts/claude-desktop-autonomous.mjs
```

No Ubuntu Wayland, aceite o diálogo de compartilhamento de tela e controle remoto quando `action="open"` for chamado; no Windows, deixe mouse e teclado livres até a conclusão.

### Variáveis de ambiente opcionais

- `ECHOFLOW_CLAUDE_BIN`: caminho explícito para o executável `claude` (caso não esteja no `PATH` nem no cache `~/.npm/_npx`).
- `ECHOFLOW_CLAUDE_MODEL`: alias ou ID do modelo repassado em `--model`.
- `ECHOFLOW_TIMEOUT_MS`: tempo limite do processo (padrão `240000` em 1 tela, `360000` em 2 telas).
- `ECHOFLOW_SESSION_MS`: teto de sessão no worker MCP (padrão `300000`).

### Alternativa interativa via observador compartilhado

Se preferir rodar o Claude Code interativamente (em vez do runner `-p --output-format stream-json`), use o observador genérico:

```sh
ECHOFLOW_HARNESS_NAME=claude-code \
ECHOFLOW_HARNESS=claude-code-desktop \
ECHOFLOW_AUDIT_DIR=/caminho/absoluto/para/artifacts/claude-audit \
  npm run acceptance:desktop:harness
```

Configure `echoflow` no escopo local do Claude Code apontando para `dist/index.js` com `ECHOFLOW_DESKTOP=1`, `ECHOFLOW_HARNESS=claude-code-desktop` e `ECHOFLOW_AUDIT_DIR`.

## Critérios de aprovação

O avaliador verifica:
1. Saída limpa do processo Claude Code (`exitCode === 0`, evento `result` com `subtype: "success"` e `is_error !== true`).
2. Uso exclusivo da ferramenta `mcp__echoflow__desktop` (qualquer `tool_use` de `Bash`, `Read`, `mcp__echoflow__browser` etc. reprova `onlyDesktopTools`).
3. Correspondência exata de ordem e parâmetros entre os `tool_use` bem-sucedidos no `stream-json` e os registros `ok: true` em `desktop.jsonl` (`auditedModelActions`).
4. Assinatura PNG, dimensões e unicidade de cada captura por passo (`freshScreenshots`).
5. Confirmação visível (`EchoFlow OK`), download byte a byte de `echoflow-sample.csv` (ou `sample-0.csv` / `sample-1.csv` em 2 telas), reset posterior dentro da janela `[open, stop + 2s]` e chamada explícita a `stop`.
