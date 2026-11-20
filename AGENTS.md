# Instruções para agentes (Claude Code, Antigravity)

EchoFlow é um servidor MCP local (stdio, TypeScript) que dá a harnesses de IA controle observável do computador: `diagnostics`, `desktop` (opt-in `ECHOFLOW_DESKTOP=1`) e `browser` (fixture isolada). Harnesses alvo: **Claude Code e Antigravity**. Codex é legado: manter o código funcionando, não priorizar.

## Antes de agir
- Ler [docs/planejamento.md](docs/planejamento.md) (sprints, tarefas, estado atual). O Notion está em transição (provável descontinuação); a memória compartilhada passa a ser o repositório. Se o Notion ainda for usado pela equipe, ele é só leitura/espelho.
- Conferir o estado real: `git status`, branch, PRs abertos. A memória registrada pode estar desatualizada.
- `npm ci && npm test` deve passar em Ubuntu e Windows.

## A cada avanço
- Atualizar `docs/planejamento.md` no mesmo PR: estado consolidado, o que funciona, o que falta, próxima ação e uma linha no histórico (data, pessoa, IA, arquivos, resultado, evidência).
- Distinguir implementado, configurado, testado e proposto. Registrar SO, harness e versão; nunca generalizar para ambientes não testados.
- Evidência publicável vai em `docs/evidence/<execução>/` sem screenshots pessoais, caminhos absolutos ou IDs de conversa; artefatos brutos ficam em `artifacts/` (ignorado pelo Git).
- Não afirmar que algo foi publicado sem verificar o push/PR. Não salvar credenciais.

## Segurança
- Nunca injetar mouse/teclado na máquina de alguém sem aviso explícito; capturas de tela pessoais não entram no Git.
- Não alterar configuração global de harness (`~/.claude*`, `~/.gemini/config/mcp_config.json`) sem restaurar ao final.

## Fechamento de sprint
Revisar o diff, rodar os testes, comitar, fazer push para https://github.com/giuliagranado/EchoFlow e abrir PR. Registrar links de commits/PR, autoria e resultados em `docs/planejamento.md` antes de marcar a sprint concluída. Revisão por alguém diferente do autor.
