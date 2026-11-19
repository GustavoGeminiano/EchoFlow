# Evidência de autonomia nativa no Ubuntu

Rodada real de 18/11/2026, Codex CLI 0.167.0-alpha.3.2 + MCP desktop/portal Wayland, monitor único 1440×900. Código-base do backend: 9e4c8c6. Runner/avaliador adicionados no mesmo PR #4.

Resultado: sucesso nos 10 critérios, 8 chamadas MCP desktop bem-sucedidas e uma abertura anterior expirada aguardando consentimento. O modelo recuperou solicitando nova abertura. Intervenção humana: autorização do portal; Gustavo confirmou que deixou os controles livres. Objetivo posterior executado pelo modelo.

O observador externo registrou confirmação, download CSV com 19 bytes e SHA-256 exato, e reset posterior. `desktop.jsonl` preserva a falha inicial. `trace-summary.jsonl` exclui imagens, resultados volumosos e identificadores de sessão. Não substitui `events.jsonl` completo para reavaliação. `report.json` registra o hash/dimensões de cada captura; as imagens da sessão pessoal ficam apenas nos artefatos locais ignorados pelo Git.

Originais: `artifacts/codex-desktop-autonomous-1795005117162`. O relatório foi reavaliado com o código final do avaliador, sem nova chamada ao modelo. Não é prova de repetibilidade, Windows ou múltiplos monitores.
