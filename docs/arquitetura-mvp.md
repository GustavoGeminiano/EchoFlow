# Arquitetura do MVP

A separação abaixo já está implementada; a equipe registrou a decisão MVP-04 em 21/11/2026 ([decisões](decisoes.md)).

## Responsabilidades

Harness: recebe o objetivo, escolhe o próximo passo, interpreta observações, decide se o critério foi cumprido e respeita limites de execução. O modelo é o configurado no próprio harness.

Servidor MCP: expõe ferramentas tipadas locais, valida parâmetros e retorna observações e erros verificáveis. Não incorpora outro modelo nem recebe chave de API nesta etapa. Transporte stdio. Ferramentas: `diagnostics` (sempre), `desktop` (`ECHOFLOW_DESKTOP=1`) e `browser` (`ECHOFLOW_BROWSER=1`, fixture isolada). O backend desktop é separado do protocolo para acomodar Ubuntu/Windows.

Executor desktop: adaptador específico de SO/sessão para captura e entrada, isolado em um processo worker (`src/desktop.ts` → `scripts/desktop/portal.py` no Ubuntu Wayland via XDG Desktop Portal; `scripts/desktop/windows.ps1` no Windows via Win32). Ativado só com `ECHOFLOW_DESKTOP=1`. Validação física: ver [ubuntu-desktop.md](ubuntu-desktop.md) e [windows-desktop.md](windows-desktop.md). Não presumir compatibilidade de ferramentas X11.

## Fluxo proposto

Objetivo → harness/modelo → chamada MCP → validação → backend local → observação/erro → harness. Critério de pronto deve ser conferido por evidência, não só pela afirmação do modelo.

## Modelo e orçamento em aberto

Proposta: aproveitar o modelo já contratado/configurado em cada harness para a primeira integração. Isso não garante inferência local: screenshots podem ser enviados ao provedor do harness. A visão histórica 100% offline é uma alternativa a avaliar, não uma propriedade entregue.

As escolhas aprovadas, incluindo API/local/híbrido, estão em [decisões](decisoes.md).

## Extensão futura

Comparação de grounding, modelo executor local, compilação e replay de tarefas ficam no roadmap ([planejamento](planejamento.md)). A estrutura atual do servidor mantém essas escolhas desacopladas.
