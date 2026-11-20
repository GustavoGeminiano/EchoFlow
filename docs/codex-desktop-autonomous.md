# Codex escolhendo ações no desktop Ubuntu

`npm run acceptance:desktop:autonomous` inicia um turno real do modelo pelo `codex exec` e oferece somente MCP `desktop`. O modelo recebe o objetivo de confirmar `EchoFlow OK`, baixar o CSV, resetar o formulário e parar a sessão, escolhendo ações e coordenadas pelas capturas. A aprovação inicial no portal é humana. A suíte guiada `acceptance:desktop` continua útil para calibração e regressão das 12 ações/20 alvos; ela mede outro cenário.

## Executar

Requisitos: Ubuntu com sessão gráfica e [backend portal](ubuntu-desktop.md), login no Codex CLI e Chromium do Playwright instalado.

```sh
npm ci
npx playwright install chromium
npm run acceptance:desktop:autonomous
```

O runner prepara uma janela Chromium temporária com a fixture local, tenta exibi-la em tela cheia e inicia o modelo. No diálogo do Ubuntu, selecione o monitor onde a fixture está visível, habilite **Permitir interação remota** e compartilhe. Deixe mouse/teclado livres durante a rodada: este backend atua na sua sessão real. A ferramenta controla o monitor selecionado, não está tecnicamente limitada à janela da fixture. O objetivo limita a atuação à fixture; qualquer interferência manual ou troca de janela invalida uma alegação de execução limpa e precisa ser registrada.

Ctrl+C no terminal interrompe a rodada, fecha a janela temporária e desconecta o grupo de processos do harness/MCP/worker. O portal também permite parar o compartilhamento. O runner tem prazo de 4 minutos; o backend mantém seus próprios limites de 5 minutos/100 ações/55 segundos por chamada. Não há mudança de configurações globais do Codex nem de escala do monitor.

Usa a conta já autenticada do Codex e pode consumir seu uso disponível. `ECHOFLOW_CODEX_BIN` permite selecionar o executável. O modelo padrão é escolhido pelo CLI com `--ignore-user-config`; o runner não força uma versão de modelo, e registra versão do CLI/uso retornado. O nome exato do modelo pode não estar no trace.

## Avaliação independente

O navegador é preparado pelo runner. Playwright só navega inicialmente e observa eventos/estado/downloads; não injeta texto, clica, fornece seletores ou coordenadas ao modelo. Durante o turno, apenas MCP `desktop` está habilitado; shell e multi-agent ficam desabilitados. A permissão de ferramenta `desktop` vale somente para essa execução.

O avaliador exige:

- Turno do modelo concluído com saída zero e chamadas reais de `desktop` para abrir, clicar e digitar.
- Auditoria correspondente às chamadas do modelo, permissão de tela/mouse/teclado e PNGs com dimensões compatíveis em cada ação.
- Confirmação correta observada externamente, arquivo baixado com bytes exatos e SHA-256, e reset posterior ao download.
- `stop` chamado pelo modelo e registrado pelo backend.
- Ausência de shell, escrita de arquivos, busca web e chamadas a outros MCPs no trace.

Apenas o texto final do modelo nunca basta. Testes negativos cobrem declarações inventadas, permissão negada, erro de saída, download adulterado, reset fora de ordem, imagens ausentes/incompatíveis, auditoria divergente e uso de atalhos externos.

## Artefatos

Cada execução exige diretório novo em `artifacts/codex-desktop-autonomous-<timestamp>`: `report.json`, `events.jsonl`, `stderr.txt`, `prompt.txt`, `observations.json`, CSV e `desktop/desktop.jsonl`/capturas. Trace e screenshots podem conter a área de trabalho pessoal e ficam ignorados pelo Git. Compartilhar apenas evidências inspecionadas e sem conteúdo pessoal. Não apresentar o trace resumido como substituto do bruto para reavaliar chamadas/imagens.

Windows/Codex nativo, repetibilidade e múltiplos monitores físicos continuam exigindo suas próprias execuções. CI executa testes dos avaliadores e contratos, sem autenticação/modelo nem controle de desktop real.

Referências oficiais do Codex: [modo não interativo](https://learn.chatgpt.com/docs/non-interactive-mode), [MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

## Resultado validado no Ubuntu

Uma rodada de `codex-cli 0.167.0-alpha.3.2` passou em Ubuntu/Wayland, monitor único, captura 1440×900, em 18/11/2026 às 09:33 (São Paulo). Foram 8 chamadas bem-sucedidas: `open`, `click`, `type`, `click` (confirmar), `click` (download), `screenshot`, `click` (reset), `stop`. O modelo escolheu as coordenadas pela imagem. A primeira chamada `open` expirou aguardando consentimento; o modelo reabriu a sessão e recuperou após o usuário autorizar. Isso é uma rodada com recuperação, sem demonstrar taxa de 9/10.

Os 10 critérios passaram. Seis ações com captura após a abertura tiveram latência média de 246 ms (213–297 ms); essa medida do backend exclui inferência, diálogo e `stop`. Uso retornado: 288032 tokens de entrada, dos quais 232064 em cache, e 529 de saída. Não há custo monetário ou nome exato de modelo no trace publicado.

[Relatório](evidence/codex-desktop-autonomous-ubuntu/report.json), [observações externas](evidence/codex-desktop-autonomous-ubuntu/observations.json), [auditoria desktop](evidence/codex-desktop-autonomous-ubuntu/desktop.jsonl), [resumo das chamadas](evidence/codex-desktop-autonomous-ubuntu/trace-summary.jsonl) e prompt estão versionados. Screenshots e trace completo ficam locais; o relatório registra dimensões e hashes dos 7 PNGs. O resumo não contém resultados MCP/imagens e não basta para reexecutar o avaliador; os originais permanecem em `artifacts/codex-desktop-autonomous-1795005117162`. Os relatórios foram reavaliados com o avaliador final usando esses originais, sem repetir inferência.

## Bateria de repetibilidade

```sh
npm run acceptance:desktop:repeat
```

Planeja 10 rodadas independentes com consentimento humano por rodada e controles livres durante a execução do modelo. Exige disponibilidade do operador para as autorizações e consome uso da conta Codex. A rodada inicial acima fica separada dessa amostra. Cada tentativa aparece no relatório, inclusive falhas; a meta só passa com 10 tentativas registradas e pelo menos 9 sucessos. Se duas falharem, a meta fica impossível e a bateria encerra sem aprovação. Ctrl+C cancela e preserva o resultado parcial.

Veja [a revisão técnica](revisao-desktop.md), incluindo correções de concorrência/persistência e pendências específicas do Windows. Esta revisão não substitui revisão independente da equipe.

A bateria de 18/11/2026 terminou com **10/10 sucessos**, zero falhas e zero aberturas expiradas no código `accdf9b`. Os dez turnos/diretórios foram reavaliados com dados originais; a demonstração inicial permanece separada. Consulte [relatório e tabela por tentativa](evidence/codex-desktop-repeatability-ubuntu/README.md). A meta >=9/10 foi atingida somente para Codex/Ubuntu nesta fixture, escala 1:1 e monitor único. Isso não mede taxa geral em outras tarefas/ambientes.

## Modelo nas duas telas

`ECHOFLOW_DUAL_MONITOR=1 npm run acceptance:desktop:autonomous` prepara uma fixture em cada monitor e exige confirmação/download/reset nos dois. Uma rodada real foi validada; veja [a avaliação independente e as evidências](codex-dual-monitor-autonomous.md). O modo de monitor único e sua bateria histórica continuam separados.
