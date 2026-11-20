# Instruções Permanentes para IAs — EchoFlow

Este repositório usa **GitHub Issues**, **GitHub Milestones**, **GitHub Projects** e `docs/projeto/` como memória compartilhada única (migrada integralmente do Notion sem perda de dados). **Não** é necessário configurar MCP do Notion.

- **Quadro Kanban / Tabela (GitHub Project):** https://github.com/users/GustavoGeminiano/projects/1
- **Tarefas operacionais do MVP (`MVP-01` a `MVP-17`):** `gh issue list -R giuliagranado/EchoFlow --state all`
- **Sprints e critérios de saída:** [docs/projeto/sprints.md](docs/projeto/sprints.md) e `gh api repos/giuliagranado/EchoFlow/milestones`
- **Visão geral, equipe, documentos e roadmap completo:** [docs/projeto/README.md](docs/projeto/README.md)

## Regra permanente de continuidade

Ao começar qualquer trabalho no EchoFlow:
1. Ler a Milestone/Sprint atual em [docs/projeto/sprints.md](docs/projeto/sprints.md), a Issue correspondente (`gh issue view <N> -R giuliagranado/EchoFlow --comments`) e conferir `git status` / `git log` reais antes de agir; a memória registrada pode estar desatualizada.
2. **A CADA avanço, mesmo parcial**, atualizar a Issue correspondente no GitHub (`gh issue comment`, `gh issue edit`) e o resumo da Sprint quando aplicável — incluindo código, pesquisa, decisão, teste, configuração, falha ou bloqueio.
   - Atualizar o **Resumo para continuidade** (no corpo da Issue) com estado consolidado, o que funciona, o que falta e a próxima ação concreta.
   - Acrescentar um comentário na Issue como **Histórico de avanços**, informando data/hora real, pessoa e IA envolvidas, arquivos alterados, resultado e evidências.
   - Distinguir **implementado**, **configurado**, **testado** e **apenas proposto**. Registrar SO, harness e versão; nunca generalizar um resultado para ambientes não testados.
   - Incluir branch, commit/PR publicados e alterações locais. Informar como retomar em outra máquina. Nunca afirmar que algo foi publicado sem verificar.
   - Registrar quem fez o quê, decisões e motivos, pendências, bloqueios e quem pode destravar. Não atribuir autoria ou revisão sem evidência.
   - Antes de editar, ler a versão atual; preservar avanços de colegas e histórico. Não salvar credenciais, tokens ou capturas pessoais da área de trabalho.

## Regras do quadro e revisão de entregas
- **Fluxo:** `Backlog` → `A fazer` → `Em andamento` → `Revisão` → `Pronto` (usar `Bloqueado` indicando no comentário quem pode destravar).
- **Limites:** máximo de 2 tarefas em andamento por pessoa; um responsável por tarefa; **revisão obrigatória por outra pessoa diferente do autor** antes de mover para `Pronto`.
- **Critério de pronto:** verificável antes de sair do Backlog; medições anexadas/registradas na Issue e em `docs/metricas.md`.
- **Fechamento de sprint:** conferir critérios, rodar testes, commitar/enviar PR ao `giuliagranado/EchoFlow`, registrar links/autoria/revisor/testes e só então fechar Milestone/Sprint.

## Segurança de testes físicos e evidências
- Nunca publicar capturas pessoais (`artifacts/*` é ignorado pelo Git) nem repetir baterias de repetibilidade para apagar falhas.
- Combinar explicitamente com o operador humano antes de executar testes ao vivo que controlem mouse e teclado.
