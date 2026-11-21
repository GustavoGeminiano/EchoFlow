# Benchmark EchoFlow — 20 tarefas (PDF-32 / PDF-33)

Conjunto de 20 tarefas locais e autocontidas em `fixtures/benchmark/` com gabarito em [`fixtures/benchmark/tasks.json`](../fixtures/benchmark/tasks.json), comparador automático em [`scripts/benchmark-compare.mjs`](../scripts/benchmark-compare.mjs) e executor em [`scripts/benchmark.mjs`](../scripts/benchmark.mjs), preparando as execuções de taxa de sucesso (**PDF-36**) e análise de falhas (**PDF-37**).

Cada página mantém seu estado observável final em `window.__bench.state` para leitura externa (o modelo não tem acesso ao DOM) e é servida em loopback (`127.0.0.1`) pela rota `/bench/<id>` em [`scripts/acceptance-server.mjs`](../scripts/acceptance-server.mjs).

## Lista das 20 tarefas

| ID | Título | Habilidade testada | Regra (`compare`) | `browserCompatible` | Estado esperado (gabarito) |
| --- | --- | --- | --- | --- | --- |
| `01-form-multi` | Formulário multicampos | Preencher vários campos + envio | `exact` | Sim | `name`, `email`, `city`, `submitted: true` |
| `02-dropdown` | Seleção em dropdown | Abrir menu suspenso e aplicar opção | `exact` | Sim | `priority: "Alta"`, `applied: true` |
| `03-checkboxes` | Seleção múltipla com checkboxes | Marcar subconjunto exato e salvar | `set` | Sim | `permissions: ["Exportação", "Leitura"]`, `saved: true` |
| `04-radio` | Escolha única com botões de rádio | Selecionar rádio e confirmar | `exact` | Sim | `plan: "Profissional"`, `confirmed: true` |
| `05-dblclick-edit` | Duplo clique para editar célula | `dblclick` + edição inline + `Enter` | `subset` | Não | `row: "Servidor B"`, `status: "Ativo"`, `edited: true` |
| `06-context-menu` | Ação via menu de contexto | Clique direito + item de menu | `exact` | Não | `item: "Relatório Q4"`, `action: "Arquivar"`, `archived: true` |
| `07-drag-drop` | Arrastar item para zona | Arraste de ponteiro até zona alvo | `exact` | Não | `item: "Tarefa Urgente"`, `zone: "Em andamento"`, `dropped: true` |
| `08-scroll-find` | Rolar lista longa para selecionar item | Rolagem até o item `#042` + clique | `subset` | Não | `selectedId: "042"`, `selectedLabel: "Registro #042 — Chave Alfa"` |
| `09-ctrl-a-replace` | Selecionar tudo (`Ctrl+A`) e substituir | Atalho `Ctrl+A` sobre texto prévio | `exact` | Não | `code: "PRJ-2026-FINAL"`, `validated: true` |
| `10-tab-nav` | Navegação por teclado com `Tab` | Foco sequencial via `Tab` entre campos | `exact` | Não | `first: "A1"`, `second: "B2"`, `third: "C3"`, `usedTab: true`, `completed: true` |
| `11-numeric-input` | Entrada numérica | Valor decimal em campo numérico | `numeric` (`tol: 0.01`) | Sim | `value: 42.5`, `registered: true` |
| `12-table-sort` | Ordenar tabela pelo cabeçalho | Cliques no cabeçalho até ordem `desc` | `ordered` | Sim | `sortedBy: "points"`, `direction: "desc"`, `order: ["Elena", "Carlos", "Bruno", "Ana"]` |
| `13-confirm-modal` | Modal de confirmação | Abrir diálogo e confirmar exclusão | `exact` | Sim | `modalOpened: true`, `confirmed: true`, `backupStatus: "deleted"` |
| `14-copy-paste` | Copiar texto entre campos | Transferir token origem → destino | `exact` | Sim | `token: "ECHO-9482-ZXQ"`, `matched: true` |
| `15-search-pick` | Buscar e escolher resultado | Filtrar lista e clicar no item | `subset` | Sim | `picked: "Florianópolis - SC"`, `selected: true` |
| `16-slider` | Ajustar controle deslizante | Arrastar/ajustar range até ~75 | `numeric` (`tol: 2`) | Não | `volume: 75`, `applied: true` |
| `17-wizard` | Assistente multi-etapas | Avançar por 3 etapas até finalizar | `exact` | Sim | `step: 3`, `project: "Atlas"`, `environment: "Produção"`, `finished: true` |
| `18-download-gen` | Download de arquivo gerado | Gerar CSV via `Blob` e baixar | `subset` | Sim | `generated: true`, `downloaded: true`, `filename: "resumo-diario.csv"` |
| `19-delete-row` | Excluir uma linha específica | Remover apenas `"Marcos Lima"` | `ordered` | Sim | `remaining: ["Alice Rocha", "Beatriz Dias", "Daniel Costa"]`, `deleted: ["Marcos Lima"]` |
| `20-undo` | Botão de desfazer | Limpar rascunho e restaurar via Desfazer | `exact` | Sim | `clearedOnce: true`, `undone: true`, `text: "Proposta técnica aprovada"` |

As 7 tarefas com `browserCompatible: false` exigem ações que não existem na ferramenta `browser` do EchoFlow (`open`, `fill`, `click`, `download`, `observe`, `close`): duplo clique, clique direito, arraste, rolagem para descoberta visual, atalho `Ctrl+A`, tecla `Tab` e slider contínuo. No modo `browser`, elas são registradas como `skipped: true`.

## Regras de comparação (`scripts/benchmark-compare.mjs`)

`compare(expected, observed, rule)` retorna `{ pass, diff }` (`diff` é `null` quando `pass === true`):

- **`exact`**: igualdade estrutural estrita de chaves, tipos e ordem de listas.
- **`subset`**: verifica todas as chaves presentes em `expected`, permitindo chaves extras em `observed`.
- **`numeric`** (`{ type: "numeric", tolerance }`): aceita diferença numérica `|observed - expected| <= tolerance` (padrão `1e-6`).
- **`set`**: igualdade de multiconjunto para listas (ordem ignorada, mesma multiplicidade de elementos).
- **`ordered`**: igualdade de listas respeitando exatamente a ordem dos elementos.

## Como executar

Pré-requisitos:

```sh
npm run build
npx playwright install chromium
```

Execução do benchmark (`--only` aceita lista separada por vírgulas; `--out` define o diretório de saída):

```sh
# Modo desktop real (Windows/Ubuntu)
node scripts/benchmark.mjs --harness claude --mode desktop
node scripts/benchmark.mjs --harness agy --mode desktop

# Modo browser MCP (pula automaticamente tarefas com browserCompatible: false)
node scripts/benchmark.mjs --harness claude --mode browser
node scripts/benchmark.mjs --harness agy --mode browser

# Subconjunto específico
node scripts/benchmark.mjs --harness claude --mode desktop --only 01-form-multi,05-dblclick-edit --out artifacts/bench-parcial
```

Scripts sugeridos para `package.json`:

- `test:benchmark`: `npm run build && node --test test/benchmark.test.mjs e2e/benchmark.test.mjs`
- `benchmark:claude:desktop`: `npm run build && node scripts/benchmark.mjs --harness claude --mode desktop`
- `benchmark:agy:desktop`: `npm run build && node scripts/benchmark.mjs --harness agy --mode desktop`
- `benchmark:claude:browser`: `npm run build && node scripts/benchmark.mjs --harness claude --mode browser`
- `benchmark:agy:browser`: `npm run build && node scripts/benchmark.mjs --harness agy --mode browser`

Saídas gravadas em `--out` (`artifacts/benchmark-<harness>-<mode>-<timestamp>`):

- `results.jsonl`: 1 linha JSON por tarefa (`pass`, `skipped`, `steps`, `latency`, `tokens`, `costUsd`, `diff`, `reason`).
- `summary.json`: resumo consolidado e lista resumida por tarefa.
- `summary.md`: tabela em Markdown com taxa de sucesso, passos, latência, tokens e custo.
- `tasks/<id>/`: `prompt.txt`, `events.jsonl`, `trace-summary.jsonl`, `stderr.txt`, `result.json` e auditoria `desktop/` ou `browser/`.

Testes locais (sem modelo real e sem janela headed):

```sh
npm run build
node --test test/acceptance.test.mjs test/benchmark.test.mjs
node --test e2e/benchmark.test.mjs
```

---

## Template de análise de falhas (PDF-37)

Preencher após cada bateria de **PDF-36**:

### Metadados da execução
- **Data (UTC):** YYYY-MM-DD HH:MM
- **SO / Escala / Resolução:** ex. Windows 11 (100%, 1920x1080)
- **Harness / Modelo / Versão:** ex. `claude` (`sonnet`) / `agy`
- **Modo:** `desktop` | `browser`
- **Artefato (`summary.json`):** `artifacts/.../summary.json`
- **Taxa de sucesso:** `X / Y` (`ZZ.Z%`) · **Puladas:** `N`

### Registro por tarefa com falha

| Tarefa | Motivo / `reason` | Categoria da falha | Passos / Latência | Evidência (`diff` / último frame) | Ação corretiva proposta | Prioridade |
| --- | --- | --- | --- | --- | --- | --- |
| `<id>` | ex. `state mismatch` | `[ ] Alvo/coordenada` `[ ] Teclado/atalho` `[ ] Scroll/visibilidade` `[ ] Tempo/foco` `[ ] Regra/prompt` `[ ] Ferramenta externa` | `N / X ms` | resumo do `diff` | descrição da correção | `P0 / P1 / P2` |

### Priorização das correções
1. **P0 (bloqueadores de múltiplos cenários):** ...
2. **P1 (falhas pontuais de interação):** ...
3. **P2 (ergonomia / custo / latência):** ...
