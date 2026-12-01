# Tarefa Multi-App: Baixar CSV e Consolidar em Planilha (PDF-35)

Este documento descreve o fluxo e a verificação automática do item **PDF-35**: baixar um arquivo CSV (`vendas.csv`) a partir de uma página web local e tratá-lo em uma planilha no **LibreOffice Calc**, salvando o resultado em `.ods` ou `.xlsx`.

**Execução real registrada:** [log, relatório e passo a passo](evidence/multiapp-claude-windows/README.md), com 48 registros e 5/5 totais corretos. Ela aparece na abertura do site.

## Componentes

- **Página fixture local:** [`fixtures/multiapp/index.html`](../fixtures/multiapp/index.html)
- **Dataset servido para download:** [`fixtures/multiapp/vendas.csv`](../fixtures/multiapp/vendas.csv) (idêntico a [`fixtures/powerbi/vendas.csv`](../fixtures/powerbi/vendas.csv), gerado por [`scripts/powerbi/make-data.mjs`](../scripts/powerbi/make-data.mjs))
- **Servidor HTTP local:** [`scripts/multiapp/server.mjs`](../scripts/multiapp/server.mjs) (127.0.0.1, somente `GET`/`HEAD`, envia `Content-Disposition: attachment; filename="vendas.csv"`)
- **Runner autônomo:** [`scripts/multiapp/run.mjs`](../scripts/multiapp/run.mjs)
- **Verificador de planilha:** [`scripts/multiapp/verify.mjs`](../scripts/multiapp/verify.mjs)

## Detecção do LibreOffice Calc

A função `detectLibreOffice()` em [`scripts/multiapp/run.mjs`](../scripts/multiapp/run.mjs) verifica, sem abrir janelas:

1. Variável de ambiente `ECHOFLOW_LIBREOFFICE_BIN` (se definida e existente).
2. No Windows: `C:\Program Files\LibreOffice\program\soffice.exe` e `C:\Program Files (x86)\LibreOffice\program\soffice.exe`.
3. No Linux: `soffice` ou `libreoffice` no `PATH`.

Se o LibreOffice não estiver instalado, o runner falha antes de iniciar a sessão desktop com uma instrução clara de instalação (pode ser contornado com `--allow-missing-libreoffice` apenas em depuração).

## Objetivo da tarefa (sem coordenadas)

1. No navegador já aberto na fixture local, clicar para baixar `vendas.csv`.
2. Abrir o CSV baixado no **LibreOffice Calc**.
3. Criar uma aba chamada **`Resumo`** contendo o total de `valor` por `regiao` (por qualquer método: Tabela Dinâmica, `SOMASES`/`SUMIF`, ou fórmulas equivalentes).
4. Salvar a planilha como `.ods` (padrão) ou `.xlsx` no caminho especificado.
5. Encerrar a sessão `desktop` (`stop`).

## Verificação automática (`scripts/multiapp/verify.mjs`)

Sem dependências externas de npm, o verificador lê o arquivo salvo usando [`scripts/powerbi/zip.mjs`](../scripts/powerbi/zip.mjs) e um parser XML em JavaScript puro:

- **`.ods` (OpenDocument Spreadsheet):** lê `content.xml`, localiza `<table:table table:name="Resumo">`, interpreta `office:value-type` / `office:value`, `<text:p>` e repetições `table:number-columns-repeated` / `table:number-rows-repeated` (ignorando caudas vazias extensas).
- **`.xlsx` (OOXML):** lê `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/sharedStrings.xml` e a planilha correspondente à aba `Resumo` (`xl/worksheets/sheet*.xml`), suportando strings compartilhadas (`t="s"`), `inlineStr`, strings de fórmula (`t="str"`) e valores numéricos (`<v>`).
- **Comparação com o CSV:** recalcula dinamicamente a soma de `valor` por `regiao` a partir de `vendas.csv` e compara todos os totais observados na aba `Resumo` (suportando formato numérico bruto, ponto decimal ou formatação pt-BR) dentro da tolerância padrão (`0.02`).

### Uso manual do verificador

```powershell
node scripts/multiapp/verify.mjs --file caminho\para\vendas-resumo.ods
node scripts/multiapp/verify.mjs --file caminho\para\vendas-resumo.xlsx --csv fixtures/multiapp/vendas.csv
```

### Execução com harness

```powershell
npm run build
node scripts/multiapp/run.mjs --harness claude --format ods
node scripts/multiapp/run.mjs --harness agy --format xlsx
```
