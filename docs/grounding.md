# Grounding Visual (PDF-20, PDF-22 e PDF-23)

Este documento descreve a interface trocável de modelos de grounding (**PDF-20**), o conjunto de 50 screenshots rotulados (**PDF-22**) e o procedimento de avaliação comparativa entre modelos grande e pequeno (**PDF-23**).

## 1. Interface de modelo (`scripts/grounding/providers.mjs`)

Todos os provedores implementam a mesma interface via `createProvider(name, options)`:

```js
const provider = createProvider('claude', { model: 'haiku' });
const result = await provider.locate({ imagePath, width, height, instruction });
// result -> { x, y, raw, usage, costUsd, latencyMs }
```

- **Entrada**: `{ imagePath, width, height, instruction }` (dimensões da imagem em pixels e instrução em pt-BR).
- **Saída**: `{ x, y, raw, usage, costUsd, latencyMs }`, onde `(x, y)` é o ponto inteiro em pixels dentro da imagem (origem `(0, 0)` no canto superior esquerdo).
- **Seleção de modelo**: prioridade `options.model` > variável de ambiente `ECHOFLOW_GROUNDING_MODEL` > padrão do provedor.

### Provedores disponíveis

| Provedor | Como funciona | Padrão de modelo | Observações |
| --- | --- | --- | --- |
| `claude` | Executa `claude -p --input-format stream-json --output-format stream-json --verbose --tools "" --strict-mcp-config --permission-mode dontAsk --no-session-persistence --model <m>`, enviando 1 mensagem `user` em `stream-json` no `stdin` com bloco `image` (`base64`) + instrução. Exige JSON estrito `{"x":int,"y":int}` e lê `total_cost_usd` do evento `result`. | `sonnet` | Binário configurável via `ECHOFLOW_CLAUDE_BIN`. |
| `agy` | Executa `agy -p "<instrução> Image: <caminho absoluto>" --output-format stream-json --dangerously-skip-permissions [--model m]`. O modelo lê o arquivo com `read_file` e a resposta JSON é extraída do evento final `{ event: 'result', result: { response } }`. | padrão do `agy` (sem `--model`) | Binário configurável via `ECHOFLOW_AGY_BIN`. |
| `ollama` | Faz `POST` para `http://127.0.0.1:11434/api/generate` (ou `ECHOFLOW_OLLAMA_URL`) com `images` em base64, `format: "json"` e `stream: false`. | `qwen2.5vl:7b` | Útil para VLMs locais quando Ollama/GPU estiverem disponíveis (PDF-21). |
| `mock` | Retorna o centro geométrico da `bbox` correspondente em `labels.jsonl` (custo `0`). | `mock` | Usado em testes automatizados e validação do pipeline. |

## 2. Dataset rotulado (`fixtures/grounding/index.html` e `scripts/grounding/make-dataset.mjs`)

O gerador determinístico usa Playwright em **Chromium headless** para renderizar `fixtures/grounding/index.html?seed=<n>` em diferentes resoluções (`960x640`, `1024x700`, `1152x720`, `1280x720`, `1280x800`), temas e densidades.

- **Layouts cobertos**: formulários (`form`), barras de ferramentas + tabela (`toolbar-list`), diálogos modais (`dialog`), menus suspensos (`menu`) e painéis de configuração (`settings`).
- **Tipos de alvo**: botões (`button`), campos de texto (`input`), links (`link`), botões de ícone (`icon-button`) e itens de menu (`menu-item`).
- **Distratores**: rótulos semelhantes em outras áreas da tela (ex.: botão `Salvar` no fundo atrás de um diálogo modal com seu próprio `Salvar`).
- **Saída padrão**: 50 imagens `datasets/grounding/01.png` … `50.png` (~2,03 MB no total, abaixo de 3 MB, versionadas junto ao repositório) e `datasets/grounding/labels.jsonl` no formato:

```json
{"id":"01","image":"01.png","width":960,"height":640,"instruction":"clique no botão 'Limpar campos' no rodapé do formulário","bbox":{"x":657,"y":398,"width":123,"height":36}}
```

Para regenerar o dataset:

```bash
node scripts/grounding/make-dataset.mjs --count 50
```

## 3. Como rodar a avaliação comparativa (PDF-23)

O script `scripts/grounding/eval.mjs` executa `locate` para cada item, verifica se o ponto `(x, y)` cai dentro da `bbox` (`hit`) e grava os artefatos em `artifacts/grounding-<provider>-<model>-<ts>/`:

- `results.jsonl`: resultado detalhado item a item (`predicted`, `hit`, `latencyMs`, `costUsd`, `usage`, `raw`, `error`).
- `summary.json`: `{ n, accuracy, meanLatencyMs, totalCostUsd, hits, errors, provider, model, timestamp, dataset }`.

### Exemplos de execução

1. **Sanidade sem custo (`mock`)**:
   ```bash
   node scripts/grounding/eval.mjs --provider mock
   ```
2. **Modelo pequeno vs. modelo grande via Claude Code (PDF-23)**:
   ```bash
   node scripts/grounding/eval.mjs --provider claude --model haiku
   node scripts/grounding/eval.mjs --provider claude --model sonnet
   ```
3. **Subconjunto rápido (`--limit`)**:
   ```bash
   node scripts/grounding/eval.mjs --provider claude --model haiku --limit 10
   ```
4. **Antigravity CLI (`agy`) ou VLM local (`ollama`)**:
   ```bash
   node scripts/grounding/eval.mjs --provider agy
   node scripts/grounding/eval.mjs --provider ollama --model qwen2.5vl:7b
   ```

Com os dois `summary.json` gerados em `artifacts/`, compare `accuracy`, `meanLatencyMs` e `totalCostUsd` (e inspecione os erros por `layout`/`targetType` cruzando `results.jsonl` com `labels.jsonl`) para embasar a decisão do executor padrão (**PDF-24**).

## Resultados PDF-23 (20/11/2026, Windows 11, RX 7600 8 GB)

Dataset: 50 telas sintéticas de `datasets/grounding/` (pt-BR). Acerto = ponto dentro da caixa rotulada. Modelos locais via Ollama 0.40.16 na GPU, com a config de amostragem oficial embutida no Modelfile.

| Modelo | Onde roda | Acerto | Latência média | Custo (50 itens) |
| --- | --- | ---: | ---: | ---: |
| Claude Sonnet 5.5 (`claude -p`) | API | **50/50** | 3,3 s | US$ 1,93 |
| Claude Haiku 5.5 | API | 47/50 | 3,6 s | US$ 0,10 |
| **LFM3-VL-2B** (`lfm3-vl`, Q4_K_M), prompt de caixa nativa 0–1000 | local | **50/50** | **0,73 s** | 0 |
| LFM3-Omni-2B (`lfm3-omni`), prompt de caixa nativa | local | 45/50 | 0,78 s | 0 |
| LFM3-VL-2B com o prompt genérico de ponto JSON | local | 37/50 (6 respostas mal formadas) | 0,73 s | 0 |
| Qwen3-VL-2B (`qwen3-vl:2b`) | local | 45/50 | 5,9 s | 0 |
| LFM2.5-VL 1.6B / 3B (Q8_0; removidos depois) | local | 1/50 / 3/50 | 6–7 s | 0 |

Leituras:
- O dataset é fácil para modelos grandes: o Sonnet satura em 100%. Para separar melhor os modelos, o próximo passo é um conjunto mais difícil, com ícones sem texto, rótulos duplicados e telas reais de apps.
- O formato do prompt pesa mais que o tamanho do modelo. Com sua caixa nativa, o LFM3-VL sobe de 74% para 100%. O provider `ollama` usa o prompt de caixa para `lfm3*`; `ECHOFLOW_GROUNDING_PROMPT=point` força o prompt genérico.
- O LFM3-VL roda 4,5× mais rápido que o Sonnet e sem custo. Ele é o padrão do provider `ollama`.
