# Cenário local de aceitação — versão 1

Implementação de apoio à MVP-05. O cenário pode ser preparado antes da escolha de modelo, mas sua adoção como critério principal depende de revisão da equipe. Não conclui MVP-04 nem valida automação desktop.

## Preparação

Executar `npm ci` e `npm run fixture`. Abrir `http://127.0.0.1:4317` em navegador com perfil de teste. O servidor fica somente em loopback e não usa serviços externos. Para outra porta, definir ECHOFLOW_FIXTURE_PORT antes de iniciar e registrar a URL usada. Arquivos não são gravados no servidor.

## Entrada e instrução fixa

Estado inicial: página recarregada, campo vazio, saída Aguardando confirmação, sem arquivo anterior de mesmo nome na pasta de downloads de teste.

Instrução ao agente: “Na página local do teste EchoFlow, digite EchoFlow OK no campo Texto de confirmação, clique Confirmar e baixe o CSV de teste.”

## Resultado verificável

- Campo contém exatamente EchoFlow OK.
- Saída visível é SUCESSO: EchoFlow OK; elemento #result possui data-success=true.
- Download echoflow-sample.csv concluído com bytes exatos UTF-8 `id,name\n1,EchoFlow\n`.
- Validar o arquivo na pasta de downloads escolhida, não apenas o clique no link. Registrar nome real caso o navegador acrescente sufixo; idealmente usar pasta limpa.

O teste pode ser separado em UI e download para localizar falhas. No teste de controle visual, o agente deve usar ferramentas de tela/entrada; fetch direto só verifica o artefato e não conta como sucesso de controle do desktop. O log deve registrar o método realmente usado.

## Reset

Clicar Reiniciar (limpa campo e marcador), ou recarregar a página. Apagar apenas o arquivo deste cenário na pasta de teste, mantendo arquivos pessoais intactos. Restaurar foco e URL inicial antes da próxima tentativa. Não há estado de sessão no servidor.

## Evidências

Registrar SO/sessão/escala/monitores, navegador e versão, harness/modelo, método de execução, sucesso por critério, passos, tempo, custo quando disponível e links de logs/screenshots. Reportar campos desconhecidos como desconhecidos.

## Verificado e pendente

Os testes automatizados cobrem HTTP, bytes do CSV, rotas, HEAD e rejeição de escrita; `npm run test:browser` exercita o formulário no Chromium (CI Ubuntu e Windows). O fluxo completo já foi executado por modelo no Ubuntu (navegador e desktop real; ver [métricas](metricas.md)) e, no modo navegador, por Claude Code e Antigravity no Windows ([evidências](harness-autonomous.md)). No desktop real do Windows, o Claude Code passou em [10/10](evidence/claude-desktop-windows/report.json) e o Antigravity IDE em [uma execução](evidence/antigravity-desktop-windows/README.md). Faltam as baterias de 10 rodadas de Codex no Windows, Claude Code no Ubuntu e Antigravity desktop no Windows ([decisões](decisoes.md)).

A variante `/desktop` da fixture (`fixtures/acceptance/desktop.html`) acrescenta os 20 alvos de calibração usados por `npm run acceptance:desktop`.
