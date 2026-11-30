# Revisão técnica do PR #4

> **Registro histórico (18 e 20/11/2026).** Os pontos do Windows mudaram depois. Veja [windows-desktop.md](windows-desktop.md).

Revisão realizada por Gustavo com Codex em 18/11/2026, a partir do head 9d5a77e. É revisão técnica do próprio trabalho; não substitui a revisão de outro integrante exigida no Notion.

## Correções

- A exclusão entre ações terminava quando o worker respondia, antes de persistir a imagem/auditoria. Uma segunda chamada podia injetar entrada enquanto a primeira ainda salvava evidências. Agora a operação permanece ocupada até o fim da persistência, e `stop` continua disponível para interromper.
- `stop` durante a gravação podia ser seguido pela resposta antiga com aparência de sucesso. A geração da sessão agora invalida esse retorno. Uma abertura nova só é aceita após a operação interrompida terminar.
- Falha de armazenamento após injetar entrada podia deixar a sessão ativa apesar da resposta de erro. Agora essa falha revoga a sessão e registra o motivo. O chamador deve observar o estado antes de repetir, porque a ação física pode ter ocorrido antes da falha.
- Rejeição assíncrona ao salvar um download podia escapar antes do `Promise.all` do runner. O erro agora é coletado imediatamente e faz a execução falhar com relatório.

As regressões usam gravação bloqueada por uma barreira explícita, interrupção antes de liberar a barreira e gravação com falha. Testam comportamento observável sem depender da velocidade do disco.

## Pontos ainda abertos

- O backend Windows usa eventos globais Win32 e o servidor interrompe o worker com `SIGKILL`. Ao terminar um worker durante um modificador/arraste, não há caminho de limpeza executado pelo servidor para liberar as teclas/botões mantidos pelo worker. A revogação automática do portal Ubuntu não se aplica ao Win32. É necessário implementar a liberação na interrupção e validá-la fisicamente no Windows antes de considerar a parada Windows pronta.
- Chamadas Win32 `SetCursorPos` e `SendInput` precisam tratar seus retornos de falha. A avaliação externa detecta objetivo não cumprido, mas o worker atual pode reportar uma ação como enviada mesmo quando o Windows a rejeita. Isso exige correção/verificação específica no Windows.
- Na revisão (18/11) múltiplos monitores não tinham sido exercitados. Depois: duas telas Ubuntu validadas (PR #5/#6) e o worker Windows passou a suportar vários monitores (captura validada; entrada pendente).
- Consumo de tokens e tempo de inferência são diferentes da latência das chamadas MCP. A bateria de repetibilidade registra todas as tentativas e mantém os dados separados da rodada inicial.

## Situação dos pontos Windows (20/11/2026)

Implementados na branch `docs/claude-agy-windows`, ainda sem validação física de entrada: liberação de modificadores/botões por `windows.ps1 -ReleaseOnly` após qualquer `stop`; verificação de retorno de `SetCursorPos`/`SendInput`; múltiplos monitores com DPI per-monitor-v2 (captura em duas telas validada). Detalhes em [windows-desktop.md](windows-desktop.md).

## Repetibilidade Ubuntu

`npm run acceptance:desktop:repeat` planeja 10 processos independentes do runner autônomo. Cada rodada usa diretório novo, novo turno de modelo e nova permissão portal. Meta: pelo menos 9 sucessos em 10. Falhas não são descartadas nem substituídas. Duas falhas tornam a meta impossível e encerram a bateria com resultado não aprovado; interrupção mantém a amostra parcial sem afirmar repetibilidade.

O relatório da bateria é atualizado a cada tentativa. Screenshots e traces completos permanecem em `artifacts/`, ignorados pelo Git. O relatório consolidado e os relatórios por tentativa sem imagens podem ser publicados após inspeção. Não repetir automaticamente o experimento para apagar um resultado ruim.

Referências para a revisão Win32: [SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput) retorna a quantidade de eventos inseridos e não redefine o estado atual do teclado; [SetCursorPos](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setcursorpos) retorna zero em caso de falha. A constatação sobre interrupção resulta da inspeção do caminho `DesktopSession.stop` + worker, que encerra o processo sem liberar entradas no Windows; não foi apresentada como teste físico.

## Resultado da bateria

Dez rodadas Codex desktop Ubuntu no código `accdf9b` passaram (10/10), sem falhas ou timeouts de abertura. Relatórios e artefatos foram reavaliados antes da publicação, conforme [evidências por tentativa](evidence/codex-desktop-repeatability-ubuntu/README.md). Permanecem os pontos Windows/múltiplos monitores e a revisão de outra pessoa descritos acima.
