# Autonomia Codex nas duas telas — Ubuntu

Uma rodada real em 20/11/2026, iniciada às 16:06:57 (São Paulo), passou nas fixtures de HDMI-1 e DP-1. Cada janela teve confirmação exata, download CSV verificado por bytes/SHA-256 e reset posterior. As duas telas foram autorizadas, houve clique/digitação em ambos os streams, e as janelas permaneceram em seus monitores. O modelo encerrou a sessão com stop. Somente MCP desktop foi utilizado; sem shell/outros MCPs.

Foram 17 chamadas MCP bem-sucedidas e uma tentativa inicial de list_monitors antes de abrir a sessão que falhou. O modelo abriu a sessão e se recuperou sozinho; a falha permanece na auditoria. Não é uma rodada sem erros nem uma medição de 9/10. A bateria histórica de monitor único é separada.

Backend base: 756cd96 (PR #6). Runner com cenário duplo, observador por janela e avaliador estão na mesma entrega destas evidências. Relatório foi reavaliado com o avaliador final usando trace bruto, os dois arquivos reais e imagens originais, sem repetir inferência. Uso: 348342 tokens de entrada (330624 em cache), 681 saída. Sem custo monetário/nome exato do modelo informado no trace; CLI 0.167.0-alpha.3.2.

Originais em artifacts/codex-desktop-dual-autonomous-1795201617281. Capturas pessoais e events.jsonl completo ficam locais/ignorados pelo Git. O relatório compartilhado registra hashes/dimensões das imagens e omite apenas IDs efêmeros de janela. O trace resumido não contém resultados MCP/imagens e não basta para reavaliar os critérios; use os originais. Métricas de latência são globais da rodada, não valores por fixture.

Gustavo com Codex; consentimento portal humano e controles livres durante a tarefa. Não extrapolar para Windows, outros harnesses, escala mista ou tarefas gerais.
