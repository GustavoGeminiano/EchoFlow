# Execução autônoma do modelo — Ubuntu

## O que foi comprovado

Codex exec recebeu somente um objetivo em linguagem natural. O runner não chama acceptanceFlow nem fornece uma lista de ações/seletores. O modelo escolheu seis chamadas MCP: open; fill(input); click(Confirmar); download(link); click(Reiniciar); observe. O servidor executou-as em Chromium headless. Um avaliador fora do modelo conferiu confirmação, bytes/hash do arquivo e reset, além de chamadas MCP reais bem-sucedidas, turn.completed, saída zero e ausência de comandos shell.

Uma tentativa inicial ficou bloqueada pela aprovação de ferramenta e não abriu a fixture. Após configurar autorização específica para browser apenas no processo de teste, uma execução autônoma passou. Isso é uma prova funcional, não uma medição de 9/10, nem valida desktop/Wayland ou Windows.

## Reproduzir

Requer login do Codex e acesso a um modelo pela conta. A execução consome o uso normal da conta. Não precisa adicionar uma chave API ao EchoFlow.

```sh
npm ci
npx playwright install chromium
npm run acceptance:autonomous
```

O runner usa o Codex padrão sem especificar modelo, com --ignore-user-config, sessão efêmera, diretório de trabalho separado, sandbox read-only, shell e subagentes desabilitados. Auth ainda é a da conta do Codex. Apenas o servidor EchoFlow é configurado explicitamente; browser recebe approval_mode=approve nesta invocação, autorizado pelo pedido de teste autônomo do usuário. Nenhuma configuração global é alterada. A autorização cobre somente a ferramenta da fixture loopback isolada.

Se o binário estiver fora do PATH, definir ECHOFLOW_CODEX_BIN. Timeout global de 180 segundos; falha, bloqueio, ausência de evidência ou timeout devolvem código não zero. Um diretório de saída já existente é recusado para evitar reutilizar evidências antigas. A fixture usa porta livre e é encerrada ao terminar.

## Evidências

[Relatório aprovado](evidence/codex-autonomous-ubuntu/report.json), [tentativa bloqueada](evidence/codex-autonomous-ubuntu/blocked-attempt.json), [prompt](evidence/codex-autonomous-ubuntu/prompt.txt), [chamadas/respostas finais resumidas](evidence/codex-autonomous-ubuntu/trace-summary.jsonl) e auditoria browser com screenshots no mesmo diretório.

O trace resumido remove resultados volumosos e IDs de sessão e não substitui o trace bruto para reexecutar o grader. Os originais ficam em artifacts/autonomous-<timestamp>/events.jsonl e browser/browser.jsonl na máquina de execução, ignorados pelo Git. Caminho absoluto do download foi normalizado na cópia compartilhada. Relatórios compartilhados foram reavaliados com o grader final, sem repetir a inferência.

O report registra a versão Codex e tokens reportados. A identidade exata do modelo não é exposta pelo trace JSON desta versão; não atribuir um modelo por inferência. Não há estimativa de custo monetário.

## Mudanças no servidor

ECHOFLOW_AUDIT_DIR, opcional, salva estado/ação/duração e screenshot após cada ação bem-sucedida. Não registra credenciais ou páginas externas: o backend continua restrito à origem da fixture. A auditoria não contém comandos de automação predefinidos. Sem essa variável, o comportamento do servidor anterior é preservado.

## Verificações restantes

- Repetibilidade em várias tentativas, medição de tempo/custo e falhas por causa.
- Modelo/Codex nativo Windows com evidências próprias.
- Browser com janela e controle real do desktop, DPI e vários monitores.
- Revisão independente e requisitos restantes da tarefa P0.

CI testa o grader e o caminho browser MCP/SDK sem inferência nem credenciais do Codex. Referências: https://developers.openai.com/blog/eval-skills ; https://learn.chatgpt.com/docs/config-file/config-reference
