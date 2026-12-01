# EchoFlow App — Protótipo Local (CP6: PDF-38 a PDF-44)

Interface web local servida pelo próprio EchoFlow para digitar tarefas livres, confirmar critérios de pronto antes de executar, acompanhar capturas e passos do agente em tempo real via SSE, salvar trajetórias como `task.json` e reexecutar tarefas gravadas após preview explícito.

---

## PDF-39 — Escolha de framework e alternativas rejeitadas

### Decisão adotada

**Servidor `node:http` nativo do Node.js (≥ 20) + uma página estática HTML/CSS/JS em `app/` (`index.html`, `styles.css`, `app.js`), sem novas dependências npm e sem etapa de build.**

Motivos:

1. **Zero dependências novas e zero build step**: o repositório já depende de Node.js ≥ 20; manter `app/` em HTML/CSS/JS padrão elimina bundlers, compilação extra de frontend no CI e risco de quebra de cadeia de dependências.
2. **Integração direta com o ecossistema EchoFlow**: `app/server.mjs` importa diretamente as funções de [`scripts/task.mjs`](../scripts/task.mjs) (`recordTask`, `replayTask`, `validateTask`) e dispara [`scripts/harness-run.mjs`](../scripts/harness-run.mjs) e o servidor MCP (`dist/index.js`) no mesmo runtime.
3. **Streaming nativo via SSE**: `Server-Sent Events` sobre `node:http` entrega novas linhas de `desktop.jsonl` / `browser.jsonl` e URLs de PNGs sem WebSockets nem bibliotecas extras.
4. **Portabilidade imediata entre Ubuntu e Windows**: funciona igualmente nos dois sistemas sem toolchain adicional.

### Alternativas rejeitadas

| Alternativa | Por que foi rejeitada |
| --- | --- |
| **React + Vite** | Exigiria adicionar múltiplas dependências (`react`, `react-dom`, `vite`, plugins) e uma etapa extra de build/watch no `package.json`, CI e instaladores. Para poucas telas lineares com estado local simples, o custo de manutenção e build não traz ganho proporcional. |
| **Tauri** | Exigiria toolchain Rust (`cargo`/`rustc`) e dependências nativas por sistema (WebView2 no Windows, WebKitGTK no Ubuntu), além de empacotamento binário por plataforma. Como o EchoFlow já requer Node.js ≥ 20 para o servidor MCP e Playwright, Tauri duplicaria complexidade sem eliminar o requisito de Node. |

---

## PDF-38 — Telas

O app segue o [`DESIGN.md`](../DESIGN.md): fundo escuro, linhas finas, azul como único destaque, vermelho só para parada e falha e âmbar só para avisos. Ele respeita `prefers-reduced-motion` e funciona pelo teclado (`Tab`, setas nas abas e `Alt+1` a `Alt+3`).

São **três seções**. Confirmar e revisar são etapas dentro delas, e não abas:

| Seção | Atalho | Etapas |
| --- | --- | --- |
| **Nova tarefa** | `Alt+1` | Descrever e confirmar o critério de pronto |
| **Ao vivo** | `Alt+2` | Acompanhar a execução |
| **Tarefas salvas** | `Alt+3` | Escolher uma tarefa e revisar antes de repetir |

Durante uma execução, o botão **Parar** fica na barra do topo em todas as telas. `Esc` faz o mesmo quando a janela do app está em foco. Enquanto o pedido está em andamento, o botão mostra **Parando…**. Se o pedido falhar, o app mostra o erro e mantém o botão e o `Esc` ativos para uma nova tentativa.

Um ponto azul em **Ao vivo** e o título da janela também mostram que há uma execução. Os avisos aparecem embaixo, longe do **Parar**, e não somem enquanto o cursor ou o foco está neles.

**Tema claro.** O botão de sol e lua na barra do topo, à esquerda do status, troca para o tema claro (branco e verde) e de volta. O escuro é o padrão para todos, mesmo com o sistema em modo claro. A escolha fica salva no navegador (`localStorage`, chave `echoflow-theme`) e é aplicada antes do primeiro desenho da página, por um script curto no `<head>`. Como o navegador guarda isso por endereço, ela vale para `http://127.0.0.1:4320` e continua depois de reiniciar o app na mesma porta, mesmo com um token novo. Abrir por outra porta (`--port`, `ECHOFLOW_APP_PORT`) ou por `localhost` começa no escuro de novo. Se o navegador bloquear o armazenamento, o botão funciona só até fechar a página. O botão nunca cobre nem desloca o **Parar**.

### Nova tarefa: descrever (PDF-38 / PDF-40)

```text
EchoFlow   [Nova tarefa]  Ao vivo  Tarefas salvas                  (Pronto)

●──────────○──────────○
Descrever  Confirmar  Acompanhar

O que o agente deve fazer?                     Comece por um exemplo
+------------------------------------------+   Consolidar um CSV na planilha
| Diga o que fazer, em quais programas...  |   Preencher e baixar um arquivo
+------------------------------------------+   Só olhar, sem alterar arquivos
Agente          Onde executar     Monitor
[Claude Code v] [Neste comput. v] [Monitor 0 v]
> Opções avançadas (uso de imagens: eco, balanced ou max)
Nada é executado antes da sua confirmação.  [Continuar]
```

`Ctrl+Enter` abre a confirmação, mas não inicia o agente. Se um exemplo substituir um texto já escrito, o aviso oferece **Desfazer**.

### Nova tarefa: confirmar o critério de pronto (PDF-42)

Mostra o objetivo, a configuração e, ao executar neste computador, os limites padrão da sessão. O critério de pronto pode ser editado. **Confirmar e executar** só é liberado depois que a autorização é marcada.

### Ao vivo (PDF-40)

```text
EchoFlow   Nova tarefa  [Ao vivo]  Tarefas salvas   (Em execução) [Parar Esc]

Objetivo da tarefa
Critério de pronto: ...
Agente · onde roda · monitor · perfil
+--------------------------------------------------------------------------+
| O agente terminou       (só depois da execução)            [Nova tarefa] |
| Salvar para repetir depois                  [nome...]    [Salvar tarefa] |
+--------------------------------------------------------------------------+
+--------------------------------------------------------------------------+
| Rota                    Passos · Tempo · code · uia · vision · Erros      |
| code / uia / vision     (cada estação seleciona um passo)                 |
+--------------------------------------------------------------------------+
+--------------------------------------+ +---------------------------------+
| Captura ao vivo  [x] Seguir última   | | Passos                          |
| [captura]                            | | 1. Abrir  [code]         620 ms |
|                                      | | > Saída do agente               |
+--------------------------------------+ +---------------------------------+
```

- **Sem execução:** a tela só oferece começar uma tarefa ou ver as salvas.
- **Passos:** a lista acompanha a execução, a menos que a pessoa role para cima ou escolha um passo. Marcar **Seguir última captura** volta ao passo mais recente. Cada passo tem um nome em português e, abaixo, a ação e os parâmetros do log.
- **Fim:** o app diz se a execução terminou, foi parada ou teve erro. **Terminou** só significa que ela acabou sem erro. O resultado ainda precisa ser comparado com o critério de pronto.
- **Conexão:** o aviso **Reconectando…** só aparece se a conexão cair.

A linha de cada passo na **Rota** é inferida pela ação auditada (`laneOf` em `app/app.js`), já que a auditoria não registra a decisão do roteador: `code` = não toca a tela (`open`, `wait`, `stop`, `download`…); `uia` = teclado, seletor, `mark` ou elemento de acessibilidade (`type`, `key`, `click_mark`, `fill`…); `vision` = depende de pixels (`screenshot`, cliques por coordenada `x,y`, `wait_until` com `screen_*`). O contador de `vision` é o sinal de custo: são os passos que gastam captura/tokens de imagem.

### Tarefas salvas: escolher e revisar (PDF-41 / PDF-43)

Cada tarefa mostra onde roda, quantos passos tem e quantos alteram conteúdo. **Revisar e repetir** abre todos os passos gravados. Os que digitam texto ou pressionam teclas como Enter e Delete aparecem em âmbar, com o aviso **altera conteúdo**. Antes de repetir, é preciso escolher o que fazer se a tela estiver diferente (parar ou continuar com um agente) e confirmar a revisão.

---

## Segurança local

- **Bind exclusivo em loopback**: o servidor escuta apenas em `127.0.0.1` (padrão `4320`, ajustável por `--port` ou `ECHOFLOW_APP_PORT`).
- **Proteção contra DNS rebinding**: toda requisição valida o cabeçalho `Host` (`127.0.0.1`, `localhost` ou `[::1]`) e retorna `403` para qualquer outro host. Requisições mutáveis (`POST`) também validam `Origin`.
- **Token aleatório obrigatório em todas as rotas**: a cada inicialização é gerado um token de 24 bytes em hexadecimal (`/?token=...`), validado com `crypto.timingSafeEqual` em **todas** as requisições — página HTML, CSS, JS, endpoints `/api/*`, stream SSE (`/api/runs/:id/events`) e imagens PNG. Não usa cookies de sessão.
- **Confirmações obrigatórias no servidor**:
  - `POST /api/runs` recusa (`400`) iniciar sem `criterionConfirmed: true` e `criterion` não vazio (PDF-42).
  - `POST /api/tasks/:id/replay` recusa (`400`) reexecutar sem `confirmed: true` (PDF-43).
- **Botão STOP**: `POST /api/runs/:id/stop` encerra toda a árvore de processos do harness (`taskkill /T /F` no Windows; grupo de processo no Linux/POSIX) e chama a ação MCP `desktop` `{ action: "stop" }` no modo desktop.

---

## Como iniciar o app (Modo aplicativo desktop e modo servidor)

### Modo aplicativo desktop (recomendado — Windows e Linux)

O comando abaixo verifica Node ≥ 20, executa automaticamente `npm ci` e `npm run build` caso faltem ou estejam desatualizados, enriquece o `PATH` com diretórios padrão de Node/harnesses (`nvm`, `fnm`, `volta`, `npm`, `.gemini/bin`, `.claude/bin`, `artifacts/tools`), inicia o servidor local em `127.0.0.1` e abre uma janela dedicada do aplicativo (Edge, Chrome, Brave ou Chromium do Playwright em `--app=` com perfil isolado):

```sh
npm run app
```

Atalhos diretos na raiz do repositório (sem precisar abrir terminal ou saber comandos):

- **Windows:** clique duas vezes em [`EchoFlow.vbs`](../EchoFlow.vbs) (abre sem janela de terminal quando já compilado) ou execute [`EchoFlow.cmd`](../EchoFlow.cmd).
- **Linux:** execute [`./EchoFlow.sh`](../EchoFlow.sh) (ou use o lançador de aplicativos criado por `scripts/install.sh`).

Ao fechar a janela do aplicativo, o servidor local e o perfil temporário da janela são encerrados automaticamente.

### Pré-voo automático e configuração local (`app/env-setup.mjs`)

Ao abrir a Tela 1, o painel **Ambiente** consulta `GET /api/preflight` e exibe o estado real de Node, `dist/`, backend desktop (Win32/Rust ou Ubuntu Wayland PipeWire), Claude Code (`claude`), Antigravity (`agy`), Ollama local (`fast-run`) e Chromium.

- **Instalação com 1 clique:** caso `claude` ou o Chromium do Playwright não estejam presentes, é possível instalá-los localmente em `artifacts/tools` diretamente pelo painel sem alterar o `PATH` global do sistema.
- **Caminhos personalizados:** os caminhos salvos via interface ficam exclusivamente em `artifacts/app-config.json` (ignorado pelo Git).
- **Ollama local (`fast-run`):** quando o Ollama estiver ativo em `http://127.0.0.1:11434`, o seletor de harness habilita a opção **Ollama local (fast-run)** no modo Desktop real.

### Modo servidor apenas (sem abrir janela)

```sh
npm run app:server
# ou diretamente:
node app/desktop.mjs --no-window
node app/server.mjs --port 4330
```

O terminal imprime o endereço completo com o token da sessão:

```text
http://127.0.0.1:4320/?token=<token-aleatorio>
```

Variáveis de ambiente opcionais:

- `ECHOFLOW_APP_PORT`: porta local em `127.0.0.1` (padrão `4320`, ou porta livre automática no `desktop.mjs` se `4320` estiver ocupada).
- `ECHOFLOW_TASKS_DIR`: diretório onde `task.json` salvos são lidos/gravados (padrão `artifacts/tasks`).
- `ECHOFLOW_APP_RUNS_DIR`: diretório onde auditorias de execução ao vivo são gravadas (padrão `artifacts/app-runs`).
- `ECHOFLOW_CLAUDE_BIN` / `ECHOFLOW_AGY_BIN`: sobrescreve o binário do harness.
- `ECHOFLOW_OLLAMA_URL` / `ECHOFLOW_LOCAL_VLM_MODEL`: sobrescreve o endpoint e modelo do Ollama local.

---

## PDF-44 — Instaladores (Windows e Ubuntu)

Os instaladores são **idempotentes** e **nunca alteram automaticamente** arquivos globais de harness (`~/.claude*`, `~/.gemini/config/mcp_config.json`): apenas imprimem os comandos produzidos por `node scripts/harness-config.mjs --desktop`.

### Windows (PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/install.ps1
# Sem confirmação interativa para criar o atalho no Menu Iniciar:
powershell -ExecutionPolicy Bypass -File scripts/install.ps1 -Yes
# Para gerar EchoFlow-App.cmd na raiz em vez do .lnk no Menu Iniciar:
powershell -ExecutionPolicy Bypass -File scripts/install.ps1 -Yes -LocalCmd
```

### Ubuntu (Bash)

```bash
bash scripts/install.sh
# Sem confirmação interativa para criar ~/.local/share/applications/echoflow.desktop:
bash scripts/install.sh --yes
```

Ambos verificam Node.js ≥ 20, executam `npm ci`, `npx playwright install chromium`, `npm run build`, exibem os comandos de configuração dos harnesses e perguntam antes de criar o atalho para o aplicativo (`EchoFlow.vbs` no Menu Iniciar do Windows; `EchoFlow.sh` com ícone [`app/icon.svg`](../app/icon.svg) e `Terminal=false` no Ubuntu, salvo `-Yes` / `--yes`).
