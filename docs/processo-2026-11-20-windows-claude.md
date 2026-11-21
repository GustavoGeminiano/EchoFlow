# Processo da sessão de 20/11/2026 (Windows 11, Claude Code)

Registro de como o trabalho foi conduzido: o que foi lido, o que foi implementado, o que foi
executado de verdade, o que falhou e o que ficou pendente. Complementa
[docs/planejamento.md](planejamento.md) (estado e tarefas) e as evidências em
`docs/evidence/`.

## 1. Ponto de partida

- Repositório: https://github.com/giuliagranado/EchoFlow, branch `docs/claude-agy-windows`.
- Notion usado **somente como leitura**: o planejamento e o quadro de tarefas foram copiados para
  `docs/planejamento.md` (seção "Cópia do Notion"), que passou a ser a memória oficial. O Notion
  deve ser descontinuado.
- Foco em **Claude Code e Antigravity**. Codex ficou como legado: código mantido funcionando,
  sem novas execuções.
- Máquina: Windows 11, Node v26.13.0, duas telas (1920×1080 a 100% e 150%).

## 2. Ordem do trabalho

1. **Auditoria da documentação** — leitura de todo o `docs/`, README e Notion; conferência do que
   estava só planejado versus implementado; migração do quadro para `docs/planejamento.md`.
2. **Implementação dos itens pendentes**, um por vez, cada um com verificador próprio:
   UIA + set-of-marks, gravação/compilação/reexecução de tarefas, roteador de método,
   provider de grounding local, benchmark de 20 tarefas, app próprio, Power BI em 6 níveis,
   tarefa multi-app.
3. **Execução real nos harnesses** — desktop e navegador no Windows, com gravação de trajetória e
   custo; comparação com o gabarito por um grader independente do modelo.
4. **Fechamento** — `npm test`, CI em Ubuntu e Windows, evidência publicável em `docs/evidence/`,
   estado em `docs/planejamento.md`.

Regra usada em todas as etapas: nada foi declarado pronto sem execução registrada. O que não rodou
aparece como "pendente" ou "não executado", nunca como aprovado.

## 3. O que foi implementado

| Área | Entrega | Onde |
| --- | --- | --- |
| Harness autônomo | Runner `--harness claude\|agy` com grader independente, limites de turno e captura de custo/tokens | `scripts/harness-autonomous.mjs`, [harness-autonomous.md](harness-autonomous.md) |
| Desktop Windows | Worker Win32 com DPI per-monitor-v2, dois monitores, verificação de injeção de entrada e liberação no `stop` | `scripts/desktop/windows.ps1`, [windows-desktop.md](windows-desktop.md) |
| Multi-janela | `win-raise.ps1 -Once`: traz a janela para frente sem fixá-la como topmost (Chromium tapava o LibreOffice) | `scripts/desktop/win-raise.ps1` |
| UIA | `elements` + set-of-marks (`click_mark`) para clicar por rótulo acessível | `src/desktop.ts`, [windows-uia.md](windows-uia.md) |
| Tarefas | Gravar, compilar e reexecutar tarefas sem modelo, com fallback e critério de pronto | `scripts/task.mjs`, [tarefa-formato.md](tarefa-formato.md) |
| Roteador | Escolha entre código, UIA e visão (32/32 casos de teste) | `scripts/executor/`, [executor.md](executor.md) |
| Grounding local | Provider `ollama` com LFM3-VL-2B/LFM3-Omni-2B, dataset de 50 itens e comparação com API | `scripts/grounding/`, [grounding.md](grounding.md) |
| Benchmark | 20 tarefas com gabarito e comparador automático | `scripts/benchmark.mjs`, [benchmark.md](benchmark.md) |
| App | Protótipo com execução ao vivo (SSE), confirmação de critério, tarefas salvas e preview | `app/`, [app.md](app.md) |
| Power BI | Benchmark de 6 níveis e verificador do `.pbix` (incluindo PBIR) | `scripts/powerbi/`, [powerbi-benchmark.md](powerbi-benchmark.md) |
| Multi-app | CSV baixado do navegador → aba `Resumo` no LibreOffice Calc, com verificação dos totais | `scripts/multiapp/`, [multiapp.md](multiapp.md) |
| Instalação | `install.ps1` / `install.sh` | `scripts/install.*` |

## 4. Execuções e resultados

Todas no desktop ou navegador reais do Windows 11, em 20/11/2026. Custo em USD quando o harness
expõe o valor.

| Execução | Harness / modelo | Resultado | Custo |
| --- | --- | --- | ---: |
| Aceitação de 20 alvos, desktop real, duas telas (100% e 150%) | suíte guiada | 20/20 alvos por tela, 44 ações cada | — |
| Repetibilidade desktop, 10 rodadas | Claude Code 2.1.329 / `claude-sonnet-5-5` | **10/10** | 1,37 |
| Benchmark de 20 tarefas, desktop real | Claude Code / `claude-sonnet-5-5` | **20/20**, 103 passos | 2,09 |
| Bateria de navegador isolado, 10 rodadas | Claude Code / `claude-sonnet-5-5` | **10/10** | 0,66 |
| Bateria de navegador isolado, 10 rodadas | Antigravity CLI 1.5.13 / `gemini-3.8-flash-low` | **9/10** (meta ≥ 9) | n/d |
| Grounding local, 50 itens | LFM3-VL-2B via Ollama | **50/50**, 0,73 s/item | 0 |
| Grounding local, 50 itens | LFM3-Omni-2B via Ollama | 45/50, 0,78 s/item | 0 |
| Multi-app CSV → LibreOffice Calc | Claude Code / `claude-sonnet-5-5` | **pass**, 48 ações, 5 totais por região batem | 1,00 |
| Power BI L1–L3 | Claude Code / `claude-sonnet-5-5` | **pass** (reverificado em PBIR) | 1,14 |
| Power BI L4–L6 | Claude Code / `claude-sonnet-5-5` | não executados (limite de 5 h da API) | 0,20 |

Detalhes por execução: [metricas.md](metricas.md) e `docs/evidence/`. Power BI:
[`docs/evidence/powerbi-claude-windows/`](evidence/powerbi-claude-windows/README.md).

### Grounding: o que decidiu o resultado

- O "LFM3 1.7B" citado no planejamento é só o texto do modelo; a variante de visão é
  **LFM3-VL-2B** (backbone 1.7B + encoder) e a multimodal é **LFM3-Omni-2B**.
- Com o prompt de **caixa nativa (0–1000)** o LFM3-VL acerta 50/50 em 0,73 s e custo zero —
  empata com o Sonnet, que custou US$ 1,93. Com prompt genérico de ponto em JSON cai para 37/50.
  O provider usa o formato nativo para os modelos LFM3.
- Os modelos LFM2/LFM2.5 anteriores foram removidos: o provider só oferece `lfm3-vl` e `lfm3-omni`.

## 5. Falhas encontradas e correções

| Sintoma | Causa | Correção |
| --- | --- | --- |
| Power BI L1–L3 "reprovados" com `missing Report/Layout entry` | Power BI 2.159 grava **PBIR** (`Report/definition/pages/...`), não `Report/Layout` | `verify.mjs` lê os dois formatos; 3 testes novos em `test/powerbi.test.mjs`; `.pbix` existentes reverificados |
| CI Windows vermelho comparando `fixtures/*.csv` byte a byte | checkout converte LF → CRLF | `.gitattributes` força LF nos CSV/JSONL comparados |
| `npm test` no Linux deixava o harness órfão ao parar o app | processo fora do process group do runner | runner mantém o harness no mesmo grupo |
| Chromium topmost cobria o LibreOffice no multi-app | janela fixada em primeiro plano | `win-raise.ps1 -Once` (frente sem topmost) |
| L4 interrompido, L5/L6 recusados | limite de 5 h da API Claude (`rate_limit_event`, `five_hour`) | registrado como não executado; reexecução quando a cota voltar |

## 6. Verificação

- `npm test` (build + testes de contrato) verde localmente; CI verde em Ubuntu e Windows no último
  push da branch (`095074c`).
- Cada execução grava trajetória (`desktop.jsonl` / `browser.jsonl`), relatório JSON e custo; o
  grader compara com o gabarito sem reutilizar o julgamento do modelo.
- O `.pbix` é verificado por leitura do arquivo (ZIP + PBIR/Layout), não por captura de tela.

## 7. Como reproduzir

```powershell
npm ci
npm test

# desktop real, Claude Code
npm run acceptance:claude:desktop:repeat      # 10 rodadas da aceitação
npm run benchmark:claude:desktop              # 20 tarefas com gabarito

# Power BI (6 níveis) e verificação de um .pbix
npm run powerbi:claude
node scripts/powerbi/verify.mjs --pbix artifacts\<run>\level-3\vendas-l3.pbix --level 1,2,3 --slicer-value Notebook

# multi-app CSV -> planilha
npm run multiapp:claude
```

## 8. Pendências

1. **Power BI L4–L6** com Claude Code quando a cota de 5 h renovar; depois, o mesmo benchmark com
   Antigravity, que nesta sessão foi parado a pedido por causa da cota.
2. **Matriz MVP-15** (10 rodadas por harness × SO) no desktop real: só Claude/Windows está coberto.
3. **Revisão independente** do PR desta branch — nenhuma revisão por outra pessoa foi registrada.
4. **MVP-04 e MVP-05** (divisão harness/executor e adoção da fixture) continuam decisões abertas.
5. **Antigravity no desktop real do Windows**: ainda sem execução registrada (só CLI e navegador).

## 9. Autoria

Sessão conduzida por Arthur Galvão com Claude Code (Opus 5.5 e Sonnet 5.5) e subagentes;
execuções de modelo com Claude Code 2.1.329 e Antigravity CLI 1.5.13. Código e documentos revisados
por leitura de diff e testes; revisão humana independente ainda pendente.
