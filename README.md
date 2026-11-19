# EchoFlow

Servidor MCP local para o projeto EchoFlow. Estrutura inicial da sprint 1: TypeScript, stdio e ferramenta `diagnostics`. Controle de mouse, teclado e screenshots será implementado nas próximas entregas.

## Instalar e testar (Ubuntu e Windows)

Instale Node.js 20 ou superior e npm. Na raiz do projeto:

```sh
npm ci
npm test
npm start
```

`npm start` aguarda mensagens MCP em stdin; não é um chat de terminal. Para integrar a um cliente MCP, execute diretamente `node` com o caminho absoluto de `dist/index.js`, após `npm run build`. Use caminhos absolutos para funcionar independentemente da pasta do cliente.

Exemplo de parâmetros de processo (adaptar o formato à configuração do harness):

```json
{
  "command": "node",
  "args": ["/caminho/absoluto/EchoFlow/dist/index.js"]
}
```

No Windows, use por exemplo `C:/projetos/EchoFlow/dist/index.js`. Se `node` não estiver no PATH do harness, informe o caminho absoluto do executável. Não exige chave de API nesta etapa.

## Estrutura

- `src/server.ts`: construção do servidor e registro de ferramentas.
- `src/index.ts`: inicialização do transporte stdio; logs somente em stderr.
- `test/stdio.test.mjs`: cliente MCP inicia processo real, descobre ferramentas e verifica resposta.
- `.github/workflows/ci.yml`: build e teste em Ubuntu/Windows.

O SDK oficial v1 foi fixado como base de compatibilidade do protocolo 2025-11-25; migração para v2 deve ser avaliada antes de exigir capacidades novas. Referência: https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x

## Limites e próximas entregas

O diagnóstico reporta o runtime real, sem presumir acesso à sessão gráfica. A compatibilidade com Codex, Antigravity e Claude Code ainda exige validação em cada harness. Teste de protocolo não comprova controle desktop. Acesso dos quatro integrantes ao GitHub e revisão por outra pessoa permanecem pendentes.

## Fluxo de contribuição

Trabalhar em branches, registrar autoria e evidências na tarefa do Notion. Ao concluir uma sprint, revisar o diff, executar os testes, comitar todas as alterações pertinentes e fazer push; registrar commit/PR e resultados no Notion antes de concluir a sprint. Não incluir credenciais ou arquivos locais gerados.

Repositório: https://github.com/giuliagranado/EchoFlow

## Contexto anterior

A [visão original](docs/visao-original.md) foi preservada como referência histórica. As propostas de IA 100% local e stack Python ainda precisam ser conciliadas com a decisão MVP-04 no Notion. TypeScript foi escolhido para esta camada MCP; isso não define a linguagem dos futuros backends desktop nem o modelo de inferência.

Licença MIT: [LICENSE](LICENSE).

## Diagnóstico e validação

Execute `npm run diagnose` para testar o protocolo com o cliente SDK. Consulte [as evidências da sprint 1](docs/validacao-sprint-1.md) para distinguir conexões reais, health checks e verificações ainda pendentes.

Para outra máquina, consulte [o guia de retomada](docs/retomar-em-outra-maquina.md). Use `npm run environment` para inventário e `npm run harness:config` para gerar os caminhos locais de configuração.

## Cenário local de aceitação

Execute `npm run fixture` e abra http://127.0.0.1:4317. Consulte [o cenário e seu reset](docs/cenario-aceitacao.md) e [a proposta de arquitetura](docs/arquitetura-mvp.md). A fixture prepara a validação; não implementa controle desktop.

## Fluxo completo pelo Codex

Consulte [CP2: execução e evidências](docs/codex-acceptance.md). `npm run acceptance:codex` executa a fixture pelo Codex app-server com ferramentas MCP de navegador e salva relatório/screenshots. O backend é opt-in e não controla o desktop do sistema.

Para o modelo escolher as ações, use `npm run acceptance:autonomous`. Veja [a execução autônoma e suas evidências](docs/codex-autonomous.md); requer autenticação do Codex e não faz parte do CI.

## Controle nativo do desktop (opt-in `ECHOFLOW_DESKTOP=1`)

Consulte [o guia do controle desktop](docs/ubuntu-desktop.md) e [a tabela de métricas](docs/metricas.md) (`npm run metrics`). No Linux Wayland, `desktop` usa `RemoteDesktop` + `ScreenCast` do `xdg-desktop-portal` com consentimento do sistema e captura PipeWire; validação interativa: `npm run desktop:session`, suíte guiada com 20 alvos e relatório: `npm run acceptance:desktop`. No Windows, o worker [windows.ps1](scripts/desktop/windows.ps1) foi adicionado com validação sintática no CI e aguarda teste interativo em máquina Windows.

Para validar o modelo escolhendo coordenadas pelas capturas do desktop Ubuntu, execute `npm run acceptance:desktop:autonomous`. Consulte [o runner e a avaliação independente](docs/codex-desktop-autonomous.md). Requer consentimento do portal e login Codex; não roda em CI.
