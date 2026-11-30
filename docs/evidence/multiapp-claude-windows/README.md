# CSV para LibreOffice Calc com Claude Code (Windows 11)

Execução real de 20/11/2026, das 20:46 às 20:48 (America/Sao_Paulo). Uma execução, sem repetições.

| Campo | Valor |
| --- | --- |
| Harness e modelo | Claude Code 2.1.329, `claude-sonnet-5-5` |
| Registro | [`desktop.jsonl`](desktop.jsonl): 48 registros (47 passos e o `stop`), todos com `ok: true` |
| Duração | 114,5 s, do `open` ao `stop` |
| Custo | US$ 1,00 |
| Verificação | [`report.json`](report.json): os 5 totais da aba `Resumo` batem com o `vendas.csv`, com tolerância de 0,02 |

## O que aconteceu

1. O agente baixou o `vendas.csv` (passo 2) e abriu o LibreOffice Calc pela busca do Windows (passo 10).
2. Na importação, trocou a localidade para **Inglês (EUA)** (passo 24) e confirmou (passo 26). Com isso, os decimais com ponto foram lidos corretamente.
3. Criou a aba `Resumo` (passos 29 a 31) e digitou a tabela inteira de uma vez (passo 33). **As regiões e as fórmulas ficaram juntas, como texto, na coluna A.**
4. Refez a tabela, uma coluna por vez (passos 35 a 38), e obteve os cinco totais.
5. Salvou `vendas-resumo.ods` (passo 46). O verificador leu o arquivo salvo e recalculou os totais pelo CSV, sem usar o modelo.

`ok: true` indica que a ação foi enviada, e não que o resultado estava certo. Por isso, o passo 33 também aparece como `ok`. O agente se guiou pelas capturas da tela e clicou por coordenadas, sem usar o roteador `code`/`uia`/`vision`.

## Imagens usadas no site

Os arquivos de `site/assets/run/` são recortes das capturas originais, convertidos para WebP e sem metadados. O conteúdo não foi editado. O cursor azul é desenhado pelo site na posição do clique registrada no log. As capturas completas ficam fora do Git.

| Arquivo | Captura original | Recorte (L×A+X+Y) |
| --- | --- | --- |
| `02-download.webp` | `002-click.png` | 960×600+480+88 |
| `09-open-calc.webp` | `009-wait.png` | 800×500+545+158 |
| `25-import.webp` | `025-click.png` | 1056×660+430+185 |
| `30-new-sheet.webp` | `030-click.png` | 1152×720+0+0 |
| `34-wrong.webp` | `034-wait.png` | 768×480+0+0 |
| `36-redo.webp` | `036-type.png` | 768×480+0+0 |
| `39-totals.webp` | `039-wait.png` | 768×480+0+0 |
| `47-saved.webp` | `047-wait.png` | 768×480+0+0 |

Os recortes só mostram dados sintéticos e janelas dos programas. A barra de tarefas e as janelas de abrir e salvar arquivo ficaram de fora, porque mostravam o nome do usuário e pastas pessoais. O arquivo `site/run-multiapp.js` foi gerado a partir do `desktop.jsonl` e do `report.json` desta pasta.
