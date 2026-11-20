# Validação física de duas telas — Ubuntu

Em 20/11/2026, Gustavo com Codex validou o backend nativo via MCP stdio no Ubuntu Wayland, com autorização humana de ambas as telas no portal:

| ID da sessão | Monitor | Pixels / tamanho lógico | Posição lógica | Resultado |
| --- | --- | --- | --- | --- |
| 0 | HDMI-1 | 1440×900 / 1440×900 | (0,0) | 20/20 alvos, clique, digitação, confirmar e reset |
| 1 | DP-1 | 1360×768 / 1360×768 | (1440,132) | 20/20 alvos, clique, digitação, confirmar e reset |

O arraste da janela de teste da HDMI-1 à DP-1 passou e foi verificado pela geometria real da janela no compositor/Chromium. `stop` encerrou a sessão e uma captura posterior foi rejeitada. O relatório registra sucesso geral, topologia, calibração por tela, marcadores de confirmação/reset, alvos e geometria antes/depois. A auditoria identifica cada captura por monitor e mantém ações serializadas.

Esta é uma suíte guiada determinística com entradas REAIS do sistema via MCP. Playwright prepara as janelas e observa resultados, sem injetar os cliques ou a digitação. Não é uma nova bateria de modelo autônomo em duas telas. As 10 rodadas de autonomia anteriores permanecem referentes a um monitor.

Originais: `artifacts/desktop-multimonitor-1795200679696`. As capturas contêm área de trabalho pessoal e permanecem somente locais/ignoradas pelo Git; `desktop.jsonl` faz referência aos nomes desses arquivos, não os incorpora. O código e o teste físico estão no mesmo PR; a correção final acrescenta um movimento inicial de 8 pixels antes de cruzar streams para ativar o limiar do arraste do gerenciador de janelas. O teste usa o interior visível da barra de título em vez da borda de redimensionamento.

Tentativas anteriores foram preservadas, sem contá-las como sucesso total: timeout no consentimento; duas telas aprovadas mas janela redimensionada; duas telas aprovadas mas arraste ainda sem mover a janela. São etapas de depuração com ajustes de código/teste, não uma amostra estatística de repetibilidade.

Limites: ambas as telas estavam em escala 1. Escala mista física, mudanças de topologia durante a sessão e múltiplos monitores no Windows não foram validados.
