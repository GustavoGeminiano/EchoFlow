# Power BI Desktop — benchmark de 6 níveis com Claude Code (Windows 11)

Execução de 20/11/2026, 20:50–20:53 (America/Sao_Paulo), no desktop real do Windows 11.

| Campo | Valor |
| --- | --- |
| Harness | Claude Code 2.1.329 |
| Modelo | `claude-sonnet-5-5` |
| Power BI Desktop | 2.159.1206.0 (pacote Microsoft Store `Microsoft.MicrosoftPowerBIDesktop`) |
| Runner | `node scripts/powerbi/run.mjs --harness claude --level all` |
| Pasta bruta | `artifacts/powerbi-claude-1795218612/` (ignorada pelo Git) |
| Custo total | US$ 1,3345 |

## Resultado por nível

| Nível | Objetivo | Exit | Passos | Custo (US$) | Verificação |
| --- | --- | ---: | ---: | ---: | --- |
| L1 | Carregar `vendas.csv` e salvar `.pbix` | 0 | 28 | 0,5081 | **pass** (reverificado) |
| L2 | `clusteredColumnChart` com `regiao` no eixo e `valor` nos valores (PDF-47) | 0 | 17 | 0,3262 | **pass** (reverificado) |
| L3 | `slicer` de `produto` com `Notebook` selecionado | 0 | 16 | 0,3018 | **pass** (reverificado) |
| L4 | Medida DAX `Ticket Medio` em um Cartão | 1 | 12 | 0,1984 | não executado até o fim (limite de 5 h da API Claude) |
| L5 | Filtro de página + ordenação decrescente por `valor` | 1 | 0 | 0 | não iniciado (mesmo limite) |
| L6 | Renomear página para `Resumo Vendas` e salvar | 1 | 0 | 0 | não iniciado (mesmo limite) |

O `.pbix` de L1–L3 foi salvo de verdade pelo modelo; os três arquivos existem e são válidos.

## Por que a primeira verificação deu 0/6

O Power BI 2.159 grava o relatório em **PBIR** dentro do `.pbix`
(`Report/definition/pages/<id>/page.json` e `visuals/<id>/visual.json`), e não mais em
`Report/Layout` (JSON UTF-16 com `sections`/`visualContainers`). O verificador só conhecia o
formato antigo e reprovava os três arquivos com `Invalid .pbix: missing Report/Layout entry`.

`scripts/powerbi/verify.mjs` passou a ler os dois formatos (`reportFormat: "legacy-layout" | "pbir"`)
e a saída de cada `.pbix` foi reavaliada offline, sem reexecutar o modelo:

```powershell
node scripts/powerbi/verify.mjs --pbix artifacts\powerbi-claude-1795218612\level-3\vendas-l3.pbix --level 1,2,3 --slicer-value Notebook
```

- `level-1-verify.json`, `level-2-verify.json`, `level-3-verify.json`: saída do verificador para cada arquivo.
- `summary.json`: custo, passos, duração e verificação original + reverificação por nível (caminhos absolutos trocados por `<repo>`).

## Limites

- L4–L6 **não foram executados**: a conta do Claude atingiu o limite de 5 h no meio do L4
  (`rate_limit_event`, `rateLimitType: five_hour`); L5 e L6 receberam a recusa antes de qualquer ação.
- Nada aqui vale para outra versão do Power BI, outro idioma de UI ou outra escala de tela.
- O `DataModel` do `.pbix` é binário (ABF/XPress9), então a expressão DAX de `Ticket Medio` não é
  lida pelo verificador; o L4 aprova pela projeção da medida no Cartão, com essa limitação registrada.
