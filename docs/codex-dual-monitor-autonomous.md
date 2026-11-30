# Modelo Codex atuando nas duas telas Ubuntu

A opção `ECHOFLOW_DUAL_MONITOR=1` do runner autônomo prepara duas janelas de fixture, uma em cada monitor físico, identificadas pelo conector. O modelo recebe somente o objetivo e as capturas MCP, escolhe monitores/coordenadas e executa confirmação, download e reset em CADA janela antes de parar a sessão.

```sh
npm run build
ECHOFLOW_DUAL_MONITOR=1 npm run acceptance:desktop:autonomous
```

Requisitos: Ubuntu/GNOME Wayland, exatamente duas telas ativas, backend portal/PipeWire funcional, Chromium Playwright instalado, Codex CLI autenticado. `ECHOFLOW_CODEX_BIN` permite indicar o executável. O processo usa a conta existente e pode consumir seu uso disponível. A flag ausente mantém o cenário de monitor único.

Autorize as DUAS telas e interação remota no diálogo do Ubuntu e deixe mouse/teclado livres durante a rodada. O consentimento é humano; as ações da tarefa são do modelo. O runner tem limite de 4 minutos e o backend mantém seus limites próprios (5 minutos/100 chamadas). Shell/multi-agent ficam desabilitados e somente MCP `desktop` está habilitado; permissão da ferramenta é temporária, sem alterar configuração global. O modelo padrão é escolhido pelo CLI, sem uma versão imposta por este runner.

## Avaliação

O observador externo identifica cada fixture e seus downloads separadamente. Playwright prepara as janelas e lê estado/geometria; não injeta cliques/digitação e não entrega DOM, seletores ou coordenadas ao modelo.

Cada janela deve ter confirmação exata de `EchoFlow OK`, download com bytes/hash corretos e reset posterior. O avaliador também exige dois streams autorizados correspondentes aos monitores físicos, clique/digitação em ambos, capturas válidas por ação, auditoria correspondente às chamadas do modelo, janela mantida em seu monitor, turno concluído sem shell/outros MCPs e `stop` real. Uma janela concluída duas vezes, cópia do relato final, falta de um arquivo ou de um reset não passam.

Os critérios e métricas globais são da rodada. Em `perFixture`, cada conjunto de critérios registra a aprovação daquele formulário/download/reset com a mesma prova comum de harness. `latency` mede chamadas do backend, sem intervalos de inferência ou consentimento.

## Resultado validado

Uma rodada real em 20/11/2026, Codex CLI 0.167.0-alpha.3.2, passou nos dois monitores de Gustavo: HDMI-1 1440×900 em (0,0) e DP-1 1360×768 em (1440,132), ambas escala 1. Foram 17 chamadas MCP bem-sucedidas e uma chamada inicial `list_monitors` antes de `open` que falhou; o modelo abriu a sessão e se recuperou sozinho. Essa recuperação foi mantida na auditoria.

Uso retornado: 348342 tokens de entrada (330624 em cache), 681 de saída. Custo monetário e nome exato de modelo não foram informados pelo trace. É uma rodada funcional com recuperação, sem alegação de taxa 9/10 em duas telas. A bateria histórica de 10/10 em monitor único permanece separada.

[Relatório, observações, prompt e auditoria](evidence/codex-dual-monitor-autonomous-ubuntu/README.md) são compartilháveis. Imagens da sessão pessoal e trace completo permanecem em `artifacts/codex-desktop-dual-autonomous-1795201617281`, ignorados pelo Git. Relatório inclui hashes/dimensões das imagens. Traces resumidos sem resultados MCP não substituem o bruto para reavaliar a rodada.

## Continuidade

O runner depende do backend de duas telas do PR #5 e da correção/validação física do PR #6. Não generalizar para Windows, outros harnesses, escala mista ou outras tarefas. Antes de registrar repetibilidade em duas telas, definir e concluir uma bateria própria sem misturar a rodada inicial ou resultados antigos.

## Bateria de 10 rodadas nas duas telas

```sh
ECHOFLOW_DUAL_MONITOR=1 npm run acceptance:desktop:repeat
```

A bateria registra `dualMonitor=true` no consolidado e em cada tentativa. O cenário é propagado explicitamente ao processo filho e resultados de um monitor não podem satisfazer a meta dupla. A rodada funcional inicial acima permanece separada. São 10 turnos/processos/diretórios independentes, com meta de pelo menos 9 sucessos; falhas não são substituídas. Duas falhas tornam a meta impossível e encerram a bateria como não aprovada, preservando a amostra parcial. O operador deve acompanhar os consentimentos do Ubuntu e manter os controles livres; o uso do modelo é consumido a cada rodada.

Bateria concluída em 20/11/2026 no código `f38f6f7`: **9/10 tarefas aprovadas**, meta ≥9/10 atingida nas duas telas de Gustavo. A última tentativa concluiu DP-1, mas encontrou outra janela cobrindo a fixture HDMI-1 e parou; falha preservada, sem substituição. Houve 158 chamadas MCP bem-sucedidas e 11 com erro (dez descobertas antes de abrir e um timeout de consentimento recuperado na tentativa 3). Não é execução sem erros. [Resultados e evidências por tentativa](evidence/codex-dual-monitor-repeatability-ubuntu/README.md).

Os originais foram reavaliados com os eventos completos, dois arquivos reais e imagens antes da exportação. Os PRs #6, #7 e #8 já foram integrados à `main`. Próximas verificações: revisão de outro integrante e escala mista. A situação dos outros harnesses está em [decisões](decisoes.md). As janelas precisam permanecer visíveis: seleção de monitor não recupera uma janela encoberta neste cenário restrito. Uma futura melhoria de instrução deve pedir `open` antes da descoberta; medir essa alteração em uma nova bateria, sem reescrever estes resultados.
