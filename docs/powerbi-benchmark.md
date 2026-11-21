# Benchmark do Power BI Desktop em 6 NÃ­veis (PDF-46 e PDF-47)

Este documento descreve a estrutura do benchmark progressivo no **Power BI Desktop** (Windows 11, pacote Microsoft Store `Microsoft.MicrosoftPowerBIDesktop` 2.159), cobrindo:

- **PDF-46:** Montar o benchmark do Power BI em 6 nÃ­veis crescentes de dificuldade (`L1` a `L6`).
- **PDF-47:** Verificar programaticamente o resultado de **arrastar e soltar** campos em papÃ©is visuais (eixos/valores) dentro do arquivo `.pbix` salvo, com sinal complementar opcional via **UI Automation** (`desktop` action `elements`).

## Dataset determinÃ­stico (`vendas.csv`)

- **Arquivo:** [`fixtures/powerbi/vendas.csv`](../fixtures/powerbi/vendas.csv)
- **Gerador:** [`scripts/powerbi/make-data.mjs`](../scripts/powerbi/make-data.mjs) (semente padrÃ£o `20261120`, 200 linhas)
- **Colunas:** `data,regiao,produto,quantidade,valor`
  - `data`: datas ISO (`YYYY-MM-DD`) em 2026
  - `regiao`: `Norte`, `Nordeste`, `Centro-Oeste`, `Sudeste`, `Sul`
  - `produto`: `Notebook`, `Monitor`, `Teclado`, `Mouse`, `Headset`, `Webcam`
  - `quantidade`: inteiro de `1` a `8`
  - `valor`: decimal com 2 casas (`966721.43` no total; `942` unidades; Ticket MÃ©dio geral `1026.24`)

Para regenerar o CSV deterministicamente:

```powershell
node scripts/powerbi/make-data.mjs
```

## Os 6 NÃ­veis (`L1`â€“`L6`)

Todos os prompts sÃ£o passados ao modelo em portuguÃªs, **sem coordenadas ou seletores fixos** â€” o agente observa a tela real via MCP `desktop` (`screenshot`, `elements`, `click`, `drag`, `type`, `key`) e salva o arquivo `.pbix` no caminho solicitado ao final de cada nÃ­vel.

| NÃ­vel | TÃ­tulo | Estado inicial | Objetivo do modelo (sem coordenadas) | VerificaÃ§Ã£o de mÃ¡quina no `.pbix` |
| --- | --- | --- | --- | --- |
| **L1** | Carga de dados (`vendas.csv`) | Power BI Desktop na tela inicial ou relatÃ³rio em branco | Usar *Obter dados â†’ Texto/CSV*, carregar `vendas.csv` (tabela `vendas`) e salvar o `.pbix`. | PresenÃ§a de referÃªncia Ã  tabela/consulta `vendas` em `DataModelSchema`, `DataMashup` (`Formulas/Section1.m`), `Metadata`, `DiagramLayout` ou na definição do relatório (PBIR ou `Report/Layout`). |
| **L2** | GrÃ¡fico de colunas clusterizado (**PDF-47**) | Tabela `vendas` jÃ¡ carregada | Criar um `clusteredColumnChart` atribuindo/arrastando `regiao` para Eixo X (`Category`) e `valor` para Eixo Y (`Y`/`Values`), e salvar. | Na definição do relatório (PBIR ou `Report/Layout`), localizar `clusteredColumnChart` e validar `projections` + `prototypeQuery.Select`: `regiao` deve estar em `Category`/`Axis`/`X` e `valor` em `Y`/`Values`. Falha explÃ­cita se os papÃ©is estiverem trocados ou ausentes. |
| **L3** | SegmentaÃ§Ã£o por produto | RelatÃ³rio do L2 aberto | Adicionar um `slicer` com o campo `produto`, selecionar um produto especÃ­fico (padrÃ£o: `Notebook`) e salvar. | Na definição do relatório (PBIR ou `Report/Layout`), localizar `slicer` projetando `produto` e verificar seleÃ§Ã£o ativa em `objects.general[].properties.filter`, `filters`, `prototypeQuery.Where` ou `dataTransforms` (e correspondÃªncia ao valor esperado quando informado). |
| **L4** | Medida DAX e CartÃ£o | Modelo `vendas` carregado | Criar a medida DAX `Ticket Medio = DIVIDE(SUM(vendas[valor]), SUM(vendas[quantidade]))` (ou `DIVIDE(SUM(valor), SUM(quantidade))`), exibi-la em um visual de CartÃ£o (`card` / `cardVisual`) e salvar. | Verificar visual de CartÃ£o projetando `Ticket Medio` em `Report/Layout`. Se `DataModelSchema` existir (ex.: `.pbit`/schema exposto), valida a expressÃ£o DAX (`DIVIDE`, `SUM`, `valor`, `quantidade`). Se apenas o `DataModel` binÃ¡rio existir, registra explicitamente essa limitaÃ§Ã£o e valida a projeÃ§Ã£o da medida no CartÃ£o. |
| **L5** | Filtro de pÃ¡gina e ordenaÃ§Ã£o decrescente | RelatÃ³rio do L4 aberto | Adicionar um filtro no nÃ­vel da pÃ¡gina sobre `vendas` e ordenar o grÃ¡fico de colunas decrescentemente por `valor`, salvando ao final. | Verificar `section.filters` nÃ£o vazio (com condiÃ§Ã£o `Where`) na pÃ¡gina e `prototypeQuery.OrderBy` com `Direction: 2` (decrescente) sobre `valor` no `clusteredColumnChart`. |
| **L6** | Renomear pÃ¡gina e salvar `.pbix` final | RelatÃ³rio do L5 completo | Renomear a pÃ¡gina para `Resumo Vendas` (configurÃ¡vel via `--page-name`) e salvar no caminho `.pbix` final. | Verificar arquivo `.pbix` vÃ¡lido (ZIP + definiÃ§Ã£o do relatÃ³rio) contendo pÃ¡gina com `displayName` igual a `Resumo Vendas` (normalizado), alÃ©m do resultado cumulativo dos nÃ­veis. |

## Formatos de relatÃ³rio dentro do `.pbix`

O Power BI Desktop 2.159 grava o relatÃ³rio em **PBIR** dentro do `.pbix`:

```
Report/definition/pages/pages.json
Report/definition/pages/<pageId>/page.json
Report/definition/pages/<pageId>/visuals/<visualId>/visual.json
```

VersÃµes anteriores gravavam um Ãºnico `Report/Layout` (JSON UTF-16 com `sections` e
`visualContainers`). O verificador aceita os dois e informa qual encontrou em
`reportFormat` (`"pbir"` ou `"legacy-layout"`). A equivalÃªncia usada na leitura:

| Legado (`Report/Layout`) | PBIR (`Report/definition`) |
| --- | --- |
| `sections[].displayName` | `page.json.displayName` |
| `sections[].filters` | `page.json.filterConfig.filters` |
| `visualContainers[].config.singleVisual.visualType` | `visual.json.visual.visualType` |
| `singleVisual.projections` | `visual.query.queryState.<papel>.projections` |
| `prototypeQuery.Select` (alias `SourceRef.Source`) | `projection.field` (`SourceRef.Entity`) |
| `prototypeQuery.OrderBy[].Direction: 2` | `visual.query.sortDefinition.sort[].direction: "Descending"` |
| `objects.general` (seleÃ§Ã£o do slicer) | `visual.objects.general` |

## ExecuÃ§Ã£o registrada (Claude Code, Windows 11, 20/11/2026)

| NÃ­vel | Exit | Passos | Custo (US$) | VerificaÃ§Ã£o |
| --- | ---: | ---: | ---: | --- |
| L1 | 0 | 28 | 0,5081 | pass |
| L2 | 0 | 17 | 0,3262 | pass |
| L3 | 0 | 16 | 0,3018 | pass |
| L4 | 1 | 12 | 0,1984 | interrompido pelo limite de 5 h da API Claude |
| L5 | 1 | 0 | 0 | nÃ£o iniciado (mesmo limite) |
| L6 | 1 | 0 | 0 | nÃ£o iniciado (mesmo limite) |

Claude Code 2.1.329, `claude-sonnet-5-5`, Power BI Desktop 2.159.1206.0, US$ 1,3345 no total.
Os trÃªs `.pbix` existem; a primeira verificaÃ§Ã£o reprovou por causa do formato PBIR e foi refeita
apÃ³s a correÃ§Ã£o do verificador. EvidÃªncia:
[`docs/evidence/powerbi-claude-windows/`](evidence/powerbi-claude-windows/README.md).

## Como funciona o verificador (`scripts/powerbi/verify.mjs`)

O arquivo `.pbix` Ã© um pacote ZIP. Sem dependÃªncias externas de npm, [`scripts/powerbi/zip.mjs`](../scripts/powerbi/zip.mjs) lÃª o **Central Directory** do ZIP e descomprime entradas (`STORE` e `DEFLATE` via `node:zlib`). Em seguida, [`scripts/powerbi/verify.mjs`](../scripts/powerbi/verify.mjs) decodifica a definiÃ§Ã£o do relatÃ³rio (PBIR ou `Report/Layout`, JSON UTF-16LE com ou sem BOM) e analisa:

1. **O que Ã© parseado com fidelidade:**
   - DefiniÃ§Ã£o do relatÃ³rio: pÃ¡ginas, nomes (`displayName`), filtros de pÃ¡gina, visuais, tipo do visual, papÃ©is (eixo/valores), ordenaÃ§Ã£o e objetos (seleÃ§Ãµes de slicer), nos dois formatos acima.
   - `DataMashup`: localizaÃ§Ã£o do ZIP embutido para leitura de `Formulas/Section1.m` (consulta Power Query M de `vendas.csv`).
   - `DataModelSchema` (quando presente, como em `.pbit` ou modelos nÃ£o binÃ¡rios): tabelas, colunas e expressÃµes DAX de `measures`.
   - `Metadata`, `DiagramLayout` e `Version` (quando presentes em JSON/UTF-16LE).
2. **O que nÃ£o Ã© decodificado diretamente (limitaÃ§Ã£o registrada):**
   - `DataModel` em arquivos `.pbix` modernos do Power BI Desktop Ã© armazenado no formato binÃ¡rio proprietÃ¡rio **ABF / XPress9 (VertiPaq)**. Sem um leitor nativo SSAS/VertiPaq, o verificador nÃ£o extrai o texto bruto de fÃ³rmulas DAX diretamente de `DataModel` binÃ¡rio â€” nesse caso, registra `dataModel.readable: false` no JSON de saÃ­da e verifica na definiÃ§Ã£o do relatÃ³rio que o CartÃ£o referencia a medida `Ticket Medio`.
3. **Sinal complementar opcional via UIA (`--uia`):**
   - No Windows, `checkPowerBiUia()` consulta `elements` do worker [`scripts/desktop/windows.ps1`](../scripts/desktop/windows.ps1) filtrando a janela do Power BI (`windowTitle`, contagem de elementos e rÃ³tulos acessÃ­veis de visuais/campos).

### Uso manual do verificador

```powershell
node scripts/powerbi/verify.mjs --pbix caminho\para\relatorio.pbix --level all --slicer-value Notebook --page-name "Resumo Vendas"
```

## ExecuÃ§Ã£o com harness (`scripts/powerbi/run.mjs`)

O runner autÃ´nomo executa cada nÃ­vel usando Claude Code (`--harness claude`) ou Antigravity (`--harness agy`), reutilizando `withAgyEntry` de [`scripts/harness-autonomous.mjs`](../scripts/harness-autonomous.mjs) e gravando os artefatos por nÃ­vel (`prompt.txt`, `events.jsonl`, `trace-summary.jsonl`, `desktop/`, `report.json`, `.pbix`) mais `summary.json`:

```powershell
npm run build
node scripts/powerbi/run.mjs --harness claude --level all
node scripts/powerbi/run.mjs --harness agy --level 1,2,3
```
