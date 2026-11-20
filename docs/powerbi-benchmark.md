# Benchmark do Power BI Desktop em 6 Níveis (PDF-46 e PDF-47)

Este documento descreve a estrutura do benchmark progressivo no **Power BI Desktop** (Windows 11, pacote Microsoft Store `Microsoft.MicrosoftPowerBIDesktop` 2.159), cobrindo:

- **PDF-46:** Montar o benchmark do Power BI em 6 níveis crescentes de dificuldade (`L1` a `L6`).
- **PDF-47:** Verificar programaticamente o resultado de **arrastar e soltar** campos em papéis visuais (eixos/valores) dentro do arquivo `.pbix` salvo, com sinal complementar opcional via **UI Automation** (`desktop` action `elements`).

## Dataset determinístico (`vendas.csv`)

- **Arquivo:** [`fixtures/powerbi/vendas.csv`](../fixtures/powerbi/vendas.csv)
- **Gerador:** [`scripts/powerbi/make-data.mjs`](../scripts/powerbi/make-data.mjs) (semente padrão `20261120`, 200 linhas)
- **Colunas:** `data,regiao,produto,quantidade,valor`
  - `data`: datas ISO (`YYYY-MM-DD`) em 2026
  - `regiao`: `Norte`, `Nordeste`, `Centro-Oeste`, `Sudeste`, `Sul`
  - `produto`: `Notebook`, `Monitor`, `Teclado`, `Mouse`, `Headset`, `Webcam`
  - `quantidade`: inteiro de `1` a `8`
  - `valor`: decimal com 2 casas (`966721.43` no total; `942` unidades; Ticket Médio geral `1026.24`)

Para regenerar o CSV deterministicamente:

```powershell
node scripts/powerbi/make-data.mjs
```

## Os 6 Níveis (`L1`–`L6`)

Todos os prompts são passados ao modelo em português, **sem coordenadas ou seletores fixos** — o agente observa a tela real via MCP `desktop` (`screenshot`, `elements`, `click`, `drag`, `type`, `key`) e salva o arquivo `.pbix` no caminho solicitado ao final de cada nível.

| Nível | Título | Estado inicial | Objetivo do modelo (sem coordenadas) | Verificação de máquina no `.pbix` |
| --- | --- | --- | --- | --- |
| **L1** | Carga de dados (`vendas.csv`) | Power BI Desktop na tela inicial ou relatório em branco | Usar *Obter dados → Texto/CSV*, carregar `vendas.csv` (tabela `vendas`) e salvar o `.pbix`. | Presença de referência à tabela/consulta `vendas` em `DataModelSchema`, `DataMashup` (`Formulas/Section1.m`), `Metadata`, `DiagramLayout` ou `Report/Layout`. |
| **L2** | Gráfico de colunas clusterizado (**PDF-47**) | Tabela `vendas` já carregada | Criar um `clusteredColumnChart` atribuindo/arrastando `regiao` para Eixo X (`Category`) e `valor` para Eixo Y (`Y`/`Values`), e salvar. | Em `Report/Layout`, localizar `clusteredColumnChart` e validar `projections` + `prototypeQuery.Select`: `regiao` deve estar em `Category`/`Axis`/`X` e `valor` em `Y`/`Values`. Falha explícita se os papéis estiverem trocados ou ausentes. |
| **L3** | Segmentação por produto | Relatório do L2 aberto | Adicionar um `slicer` com o campo `produto`, selecionar um produto específico (padrão: `Notebook`) e salvar. | Em `Report/Layout`, localizar `slicer` projetando `produto` e verificar seleção ativa em `objects.general[].properties.filter`, `filters`, `prototypeQuery.Where` ou `dataTransforms` (e correspondência ao valor esperado quando informado). |
| **L4** | Medida DAX e Cartão | Modelo `vendas` carregado | Criar a medida DAX `Ticket Medio = DIVIDE(SUM(vendas[valor]), SUM(vendas[quantidade]))` (ou `DIVIDE(SUM(valor), SUM(quantidade))`), exibi-la em um visual de Cartão (`card` / `cardVisual`) e salvar. | Verificar visual de Cartão projetando `Ticket Medio` em `Report/Layout`. Se `DataModelSchema` existir (ex.: `.pbit`/schema exposto), valida a expressão DAX (`DIVIDE`, `SUM`, `valor`, `quantidade`). Se apenas o `DataModel` binário existir, registra explicitamente essa limitação e valida a projeção da medida no Cartão. |
| **L5** | Filtro de página e ordenação decrescente | Relatório do L4 aberto | Adicionar um filtro no nível da página sobre `vendas` e ordenar o gráfico de colunas decrescentemente por `valor`, salvando ao final. | Verificar `section.filters` não vazio (com condição `Where`) na página e `prototypeQuery.OrderBy` com `Direction: 2` (decrescente) sobre `valor` no `clusteredColumnChart`. |
| **L6** | Renomear página e salvar `.pbix` final | Relatório do L5 completo | Renomear a página para `Resumo Vendas` (configurável via `--page-name`) e salvar no caminho `.pbix` final. | Verificar arquivo `.pbix` válido (ZIP + `Report/Layout`) contendo página com `displayName` igual a `Resumo Vendas` (normalizado), além do resultado cumulativo dos níveis. |

## Como funciona o verificador (`scripts/powerbi/verify.mjs`)

O arquivo `.pbix` é um pacote ZIP. Sem dependências externas de npm, [`scripts/powerbi/zip.mjs`](../scripts/powerbi/zip.mjs) lê o **Central Directory** do ZIP e descomprime entradas (`STORE` e `DEFLATE` via `node:zlib`). Em seguida, [`scripts/powerbi/verify.mjs`](../scripts/powerbi/verify.mjs) decodifica `Report/Layout` (UTF-16LE JSON, com ou sem BOM) e analisa:

1. **O que é parseado com fidelidade:**
   - `Report/Layout`: páginas (`sections`), nomes (`displayName`), filtros de página (`section.filters`), contêineres visuais (`visualContainers`), `singleVisual.visualType`, `projections` (papel → campo), `prototypeQuery` (`From`, `Select`, `OrderBy`, `Where`), `objects.general` (seleções de slicer) e filtros de visual.
   - `DataMashup`: localização do ZIP embutido para leitura de `Formulas/Section1.m` (consulta Power Query M de `vendas.csv`).
   - `DataModelSchema` (quando presente, como em `.pbit` ou modelos não binários): tabelas, colunas e expressões DAX de `measures`.
   - `Metadata`, `DiagramLayout` e `Version` (quando presentes em JSON/UTF-16LE).
2. **O que não é decodificado diretamente (limitação registrada):**
   - `DataModel` em arquivos `.pbix` modernos do Power BI Desktop é armazenado no formato binário proprietário **ABF / XPress9 (VertiPaq)**. Sem um leitor nativo SSAS/VertiPaq, o verificador não extrai o texto bruto de fórmulas DAX diretamente de `DataModel` binário — nesse caso, registra `dataModel.readable: false` no JSON de saída e verifica no `Report/Layout` que o Cartão referencia a medida `Ticket Medio`.
3. **Sinal complementar opcional via UIA (`--uia`):**
   - No Windows, `checkPowerBiUia()` consulta `elements` do worker [`scripts/desktop/windows.ps1`](../scripts/desktop/windows.ps1) filtrando a janela do Power BI (`windowTitle`, contagem de elementos e rótulos acessíveis de visuais/campos).

### Uso manual do verificador

```powershell
node scripts/powerbi/verify.mjs --pbix caminho\para\relatorio.pbix --level all --slicer-value Notebook --page-name "Resumo Vendas"
```

## Execução com harness (`scripts/powerbi/run.mjs`)

O runner autônomo executa cada nível usando Claude Code (`--harness claude`) ou Antigravity (`--harness agy`), reutilizando `withAgyEntry` de [`scripts/harness-autonomous.mjs`](../scripts/harness-autonomous.mjs) e gravando os artefatos por nível (`prompt.txt`, `events.jsonl`, `trace-summary.jsonl`, `desktop/`, `report.json`, `.pbix`) mais `summary.json`:

```powershell
npm run build
node scripts/powerbi/run.mjs --harness claude --level all
node scripts/powerbi/run.mjs --harness agy --level 1,2,3
```
