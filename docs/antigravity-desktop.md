# Aceitação desktop Ubuntu no Antigravity

Este fluxo prepara a validação de desktop real no **Antigravity** (`MVP-12`) sobre o backend Ubuntu Wayland (`xdg-desktop-portal` + PipeWire). Ele também pode ser reutilizado em outros harnesses interativos via `ECHOFLOW_HARNESS_NAME`.

## Estado atual

- **Implementado e verificado em testes automatizados:**
  - Instrução explícita `action="open"` antes de `list_monitors`/`select_monitor` na descrição da ferramenta MCP `desktop` (`src/desktop.ts`).
  - Suporte a `ECHOFLOW_SESSION_MS` em `src/desktop.ts` para ajustar o teto da sessão quando necessário em duas telas.
  - Observador/runner externo `scripts/harness-desktop-acceptance.mjs` (`npm run acceptance:desktop:harness`) para monitor único (timeout padrão `240000 ms`) ou `ECHOFLOW_DUAL_MONITOR=1` (timeout padrão `420000 ms`), com aviso explícito sobre o pop-up de download do Chromium poder interceptar o 1º clique em `Reiniciar`.
  - Avaliador independente `scripts/grade-harness-desktop.mjs`, testes unitários/contrato em `test/grade-harness-desktop.test.mjs` e teste E2E headless com worker simulado em `e2e/harness-desktop-acceptance.test.mjs`.
- **Evidências diagnósticas em 2 telas (timeout):**
  - Duas tentativas físicas em duas telas no Ubuntu estão preservadas em [evidências diagnósticas em 2 telas](evidence/antigravity-dual-monitor-ubuntu/README.md) (`success: false`, `timedOut: true`).
  - Embora o servidor MCP responda em `~245–255 ms` após `open`, cada turno no harness interativo leva `~19–21 s` (além de até `~39,5 s` no diálogo de consentimento do portal). Recomenda-se validar **1 tela primeiro** (`~140 s`, cabe com folga nos `240–300 s`) antes de rodar em **2 telas** com `ECHOFLOW_TIMEOUT_MS=420000` e `ECHOFLOW_SESSION_MS=420000`.
- **Pendente:** habilitação manual do opt-in no Antigravity com usuário, conclusão da validação física ao vivo no Ubuntu (1 tela e 2 telas), execução Windows e revisão independente de outro integrante.

## Configuração opt-in no Antigravity

Por padrão, `~/.gemini/config/mcp_config.json` mantém apenas `diagnostics`. Para testar controle físico do desktop no Antigravity em uma máquina já autenticada, defina explicitamente na entrada `echoflow` (em diretório isolado, sem versionar capturas pessoais):

```json
{
  "mcpServers": {
    "echoflow": {
      "command": "/caminho/para/node",
      "args": ["/caminho/para/EchoFlow/dist/index.js"],
      "env": {
        "ECHOFLOW_DESKTOP": "1",
        "ECHOFLOW_HARNESS": "antigravity-desktop",
        "ECHOFLOW_AUDIT_DIR": "/caminho/absoluto/para/artifacts/antigravity-audit",
        "ECHOFLOW_SESSION_MS": "420000"
      }
    }
  }
}
```

Recarregue ou reinicie o servidor MCP `echoflow` após alterar a configuração, e remova `ECHOFLOW_DESKTOP` (ou volte para `"0"`) quando concluir os testes.

## Executar o observador externo

Em monitor único (recomendado validar primeiro, duração típica ~140 s):

```sh
npm run build
ECHOFLOW_AUDIT_DIR=/caminho/absoluto/para/artifacts/antigravity-audit \
  ECHOFLOW_HARNESS=antigravity-desktop \
  npm run acceptance:desktop:harness
```

Em duas telas físicas no Ubuntu (timeout padrão `420000 ms`):

```sh
ECHOFLOW_DUAL_MONITOR=1 \
ECHOFLOW_TIMEOUT_MS=420000 \
ECHOFLOW_AUDIT_DIR=/caminho/absoluto/para/artifacts/antigravity-audit \
  ECHOFLOW_HARNESS=antigravity-desktop \
  npm run acceptance:desktop:harness
```

O script cria um diretório novo em `artifacts/antigravity-desktop-*`, abre a(s) janela(s) da fixture no Chromium visível, grava `prompt.txt` e imprime um resumo JSON informando o caminho de `promptFile`. Envie o texto de `prompt.txt` para o turno no Antigravity, autorize o diálogo do Ubuntu com **Permitir controle remoto** rapidamente e deixe mouse/teclado livres até o modelo concluir confirmação (`EchoFlow OK`), download do CSV, reset (repetindo o clique em `Reiniciar` se a bolha de download do Chromium absorver o primeiro) e `action="stop"`.

## Avaliação e transparência de limites

- `scripts/grade-harness-desktop.mjs` fatia apenas as linhas novas adicionadas a `desktop.jsonl` após o início do runner, valida assinatura/dimensões/unicidade de todos os PNGs gerados em `auditDir`, exige `open` com `inputGranted=true` e `grantedDevices=3`, `click`/`type`/`stop`, confirmação e reset em ordem e dentro da janela `[open, stop + 2s]`, e bytes/SHA-256 exatos de `echoflow-sample.csv`.
- Por ser um harness interativo (sem trace CLI fechado como `--disable shell_tool` do `codex exec`), o runner registra `interactiveHarness: true` e `toolRestrictionVerifiedByCliTrace: false`. A verificação de que não houve atalhos via shell, browser MCP ou outros MCPs depende da transcrição/auditoria da sessão e de revisão humana antes de considerar `MVP-12` aprovado no Ubuntu.
