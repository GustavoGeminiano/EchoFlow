# Proposta de arquitetura do MVP — para revisão

## Responsabilidades

Harness: recebe o objetivo, escolhe o próximo passo, interpreta observações, decide se o critério foi cumprido e respeita limites de execução. O modelo é o configurado no próprio harness.

Servidor MCP: expõe ferramentas tipadas locais, valida parâmetros e retorna observações e erros verificáveis. Não incorpora outro modelo nem recebe chave de API nesta etapa. Transporte inicial stdio. Backend de desktop futuro separado do protocolo para acomodar Ubuntu/Windows.

Executor desktop: futuro adaptador específico de SO/sessão para captura e entrada. Hoje não implementado. Wayland precisa de prova de permissões e backend; não presumir compatibilidade de ferramentas X11.

## Fluxo proposto

Objetivo → harness/modelo → chamada MCP → validação → backend local → observação/erro → harness. Critério de pronto deve ser conferido por evidência, não só pela afirmação do modelo.

## Modelo e orçamento em aberto

Proposta: aproveitar o modelo já contratado/configurado em cada harness para a primeira integração. Isso não garante inferência local: screenshots podem ser enviados ao provedor do harness. A visão histórica 100% offline é uma alternativa a avaliar, não uma propriedade entregue.

A equipe ainda precisa registrar API/local/híbrido, modelo por harness, limites de custo/tempo/passos e quem decidiu. Sem essas escolhas, MVP-04 permanece proposta e não deve ser marcada como concluída.

## Extensão futura

Comparação de grounding, modelo executor local, compilação e replay de tarefas ficam no roadmap. A estrutura atual do servidor mantém essas escolhas desacopladas.
