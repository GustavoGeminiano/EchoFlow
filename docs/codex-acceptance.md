# CP2 — fluxo de aceitação no Codex

## Estado entregue

Codex app-server descobre uma ferramenta MCP de navegador opt-in e executa o cenário local com Chromium isolado: abrir, rejeitar texto incorreto, preencher, confirmar, baixar CSV e resetar. Cada ação devolve estado e screenshot; o runner salva duração, evidências, critérios e falha quando houver. Download é verificado por bytes exatos e SHA-256, além do marcador DOM.

É um fluxo determinístico pelo harness real, sem turno de inferência. Não comprova planejamento autônomo de um modelo nem controle de mouse/teclado do sistema. O backend usa Playwright/DOM; a flag desktopInput=false e diagnostics.desktopControl.implemented=false permanecem explícitas. A tarefa do Notion não pode ir para Pronto sem as evidências exigidas nos dois sistemas e revisão independente.

## Executar Ubuntu ou Windows

Pré-requisitos: Node 20+, npm e Codex CLI com app-server compatível. O protocolo foi validado com codex-cli 0.167.0-alpha.3.2; APIs experimentais podem mudar. O runner usa overrides de configuração apenas para seu processo e não altera ~/.codex/config.toml.

```sh
npm ci
npx playwright install chromium
npm test
npm run test:browser
npm run acceptance:codex
```

Em Linux sem bibliotecas necessárias, seguir o instalador oficial `npx playwright install --with-deps chromium`. No Windows usar a instalação nativa do Codex que ofereça app-server; não contar uma execução WSL como Windows nativo. Se o Codex não estiver no PATH, definir ECHOFLOW_CODEX_BIN com o caminho do executável. Para ver janela usar ECHOFLOW_HEADED=1; isso exige sessão gráfica e encaminhamento de DISPLAY/Wayland pelo ambiente do harness, ainda não validado aqui.

Cada execução cria artifacts/codex-<timestamp>/report.json, PNGs e CSV. Resultado success=false e código de saída diferente de zero indicam falha; não contar apenas descoberta da ferramenta como sucesso. Não são necessárias credenciais de um modelo para a sequência determinística. O runner cria uma sessão efêmera sem turno de modelo, fecha navegador/servidor e usa fixture com porta livre.

## Habilitar ferramentas numa sessão Codex

O servidor mantém apenas diagnostics por padrão. Para habilitar browser, configurar variáveis MCP ECHOFLOW_BROWSER=1 e ECHOFLOW_FIXTURE_URL=http://127.0.0.1:4317 e iniciar `npm run fixture`. O navegador só navega na origem loopback configurada; não reutiliza perfil pessoal. Recursos externos são bloqueados. Não configure um servidor alheio como fixture.

Prompt para a verificação autônoma posterior: “Use a ferramenta MCP browser do EchoFlow para abrir a fixture, preencher EchoFlow OK, confirmar, baixar o CSV e mostrar evidências. Observe o estado entre ações e confirme o arquivo.” Registrar quais chamadas foram de fato feitas. A execução autônoma posterior no Ubuntu está documentada em docs/codex-autonomous.md.

## Evidência Ubuntu

Uma execução real via Codex app-server passou com 7 ações, confirmação DOM, hash e bytes do CSV e reset. [Relatório compartilhado](evidence/codex-ubuntu/report.json) com screenshots por etapa. Os caminhos absolutos locais de download foram normalizados na cópia compartilhada; os dados restantes são da execução real. O relatório original completo fica no diretório artifacts da máquina de execução.

Também passaram 2 testes padrão (HTTP e MCP) e 1 regressão browser MCP (sequência completa, entrada inválida, uso antes de abrir e após fechar). Essa regressão usa o cliente SDK, não o Codex; o runner acceptance:codex comprova separadamente o caminho Codex. A CI executa os testes browser em Ubuntu/Windows e não instala/executa Codex.

## O que falta verificar

| Verificação | Ubuntu | Windows |
| --- | --- | --- |
| Browser headless por Codex app-server | Uma execução com evidências | Pendente em Windows nativo |
| Teste browser por SDK | Passou localmente | Aguardar CI e execução da equipe |
| Browser com janela e permissões gráficas | Pendente | Pendente |
| Planejamento autônomo via modelo Codex | Uma execução passou; ver codex-autonomous.md | Pendente |
| Captura/entrada do desktop e vários monitores/DPI | Não implementado por este backend | Não implementado por este backend |
| Critério de aceitação repetido 10 vezes/≥9 | Não medido | Não medido |
| Revisão independente | Pendente | Pendente |

Não inferir suporte Wayland ou UI Automation do sucesso headless. Referências: https://developers.openai.com/blog/codex-as-a-platform ; https://playwright.dev/docs/downloads

O primeiro CI Windows detectou conversão CRLF no CSV pelo checkout. `.gitattributes` fixa LF nesse artefato para manter os bytes e hash iguais em ambos os sistemas; não afrouxar a verificação de conteúdo para esconder essa diferença.
