# Repetibilidade Codex nas duas telas — Ubuntu

Bateria iniciada em 20/11/2026 às 19:34:35 UTC (16:34:35 São Paulo): **9/10 tarefas aprovadas**, 1 falhas de tarefa. Meta predefinida ≥9/10 atingida. Dez turnos/processos/diretórios independentes no código f38f6f78be354d4544e7eaef0df9d57eb0a80fa2, sem substituir falhas. A rodada funcional inicial e a bateria histórica de monitor único ficam separadas deste denominador.

Cada tarefa exige confirmar EchoFlow OK, baixar o CSV e resetar EM CADA uma das duas janelas, entrada nativa nos dois streams, capturas/auditoria correspondentes e stop. O modelo escolheu monitores/coordenadas com screenshots; sem shell, DOM ou outros MCPs. O observador externo prepara as janelas e verifica estado/arquivos; o humano apenas fornece consentimento do portal por rodada.

| Rodada | Resultado | MCP com sucesso | MCP com erro | Opens falhos | Latência média pós-open (ms) | Tokens in/out |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Sucesso | 14 | 1 | 0 | 248 | 272467 / 553 |
| 2 | Sucesso | 18 | 1 | 0 | 298 | 308695 / 659 |
| 3 | Sucesso | 13 | 2 | 1 | 226 | 290557 / 623 |
| 4 | Sucesso | 21 | 1 | 0 | 352 | 334370 / 627 |
| 5 | Sucesso | 18 | 1 | 0 | 221 | 334542 / 632 |
| 6 | Sucesso | 15 | 1 | 0 | 225 | 372159 / 617 |
| 7 | Sucesso | 15 | 1 | 0 | 233 | 376402 / 636 |
| 8 | Sucesso | 15 | 1 | 0 | 228 | 398601 / 655 |
| 9 | Sucesso | 20 | 1 | 0 | 286 | 341893 / 686 |
| 10 | Falha | 9 | 1 | 0 | 207 | 190584 / 406 |

Totais: 158 chamadas MCP bem-sucedidas e 11 chamadas com erro. Os erros recuperados não são omitidos nem confundidos com falhas da tarefa. A auditoria preserva list_monitors antes de open e timeout de consentimento, quando presentes. Latência mede o backend após open, sem inferência nem consentimento; tempos totais nas métricas incluem chamadas de abertura, inclusive as falhas.

A tentativa 10 concluiu DP-1, mas não HDMI-1. Na captura ao retornar à HDMI-1 havia outra janela em primeiro plano, cobrindo a fixture; a geometria da fixture permaneceu no monitor. O modelo relatou a ausência e encerrou a sessão, conforme o limite do cenário, sem atuar no conteúdo pessoal. A tentativa permanece como falha de tarefa, sem repetição/substituição. A captura não determina quem ou o que alterou o primeiro plano. Os 11 erros de chamada foram dez list_monitors antes de open e um timeout de consentimento na tentativa 3, seguido de abertura bem-sucedida.

Ambiente: Ubuntu 26.04, GNOME 50.1, Wayland, xdg-desktop-portal 1.21.1, Node 20.18.0, Codex CLI 0.167.0-alpha.3.2. HDMI-1 1440×900 em (0,0), DP-1 1360×768 em (1440,132), escala 1 em ambas. Uso agregado retornado: 3220270 tokens de entrada (2850432 em cache), 6094 saída. Custo monetário e nome exato do modelo não foram informados pelo trace.

Todos os relatórios foram reavaliados a partir de eventos completos, ambos os arquivos reais e hashes/dimensões das imagens originais antes de exportar. Originais em artifacts/desktop-dual-repeatability-1795203275779. Capturas pessoais e trace bruto continuam locais/ignorados pelo Git; o relatório público omite somente IDs efêmeros de janela. Traces resumidos excluem resultados MCP/imagens e não bastam para reavaliar a prova sem os originais.

Gustavo com Codex; autorrevisão não substitui revisão de outro integrante. Resultado específico desta fixture/configuração Ubuntu; não comprova Windows, outros harnesses, escala mista ou tarefas gerais.
