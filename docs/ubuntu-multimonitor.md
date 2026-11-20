# Duas telas no Ubuntu

O MCP `desktop`, ativado por `ECHOFLOW_DESKTOP=1`, permite compartilhar mais de um monitor na mesma sessão Wayland. O portal solicita autorização do usuário; somente as telas concedidas ficam disponíveis. Selecionar apenas uma continua funcionando.

## Uso pelo harness

Inicie ou recarregue o servidor EchoFlow com a versão atual e `ECHOFLOW_DESKTOP=1`. Use a ferramenta `desktop`:

```json
{"action":"open"}
{"action":"list_monitors"}
{"action":"select_monitor","monitor":1}
{"action":"click","x":200,"y":150}
{"action":"type","text":"EchoFlow OK"}
{"action":"screenshot","monitor":0}
{"action":"drag","monitor":0,"x":500,"y":50,"toMonitor":1,"toX":700,"toY":150}
{"action":"stop"}
```

`open` permite selecionar várias telas no diálogo do Ubuntu. Habilite também **Permitir interação remota** para mouse/teclado. O retorno inclui `monitor` (ID selecionado), `monitors` (lista das telas autorizadas) e uma captura da tela selecionada. `list_monitors` também devolve uma captura atualizada do monitor selecionado.

IDs são índices inteiros começando em zero e válidos somente durante a sessão atual. A ordem é a retornada pelo portal; não associe permanentemente `0` a HDMI ou DP. Cada item informa `streamId`, tamanho lógico, posição quando fornecida pelo portal e dimensões físicas conhecidas. `width`/`height` de uma tela ainda não capturada são `null`; selecione-a para obter a imagem e as dimensões atuais. `sourceId`, quando disponível, é um identificador do portal e não garante nome de conector.

O argumento opcional `monitor` seleciona a tela da ação e permanece selecionado para as próximas chamadas. As coordenadas `x/y` são pixels **da captura desse monitor**, não da área de trabalho inteira. Não some o deslocamento global da tela: o portal usa o stream correto e a conversão de pixels para tamanho lógico por monitor. Capture a tela de destino antes de decidir coordenadas. No arraste, `toMonitor` identifica o destino; `toX/toY` pertencem à captura de destino. Sem `toMonitor`, o arraste permanece no monitor atual. A resposta do arraste mostra o destino.

**Seleção de monitor não muda o foco de teclado.** Clique no campo da janela pretendida antes de `type`/`key`; a digitação segue a janela com foco, como no uso humano. Capturar/selecionar uma tela não movimenta o cursor.

## Teste físico com duas telas

```sh
npm run build
node scripts/desktop-multimonitor-acceptance.mjs
```

O teste específico para Ubuntu/GNOME exige exatamente dois monitores físicos e PyGObject, GStreamer/PipeWire, Chromium Playwright e acesso à sessão D-Bus. Abre duas janelas da fixture, posicionadas via CDP apenas na preparação. Depois solicita consentimento das duas telas no portal. Deixe mouse/teclado livres durante a execução.

As ações reais são feitas via MCP `desktop`; Playwright observa estado e geometria, sem clicar/digitar. Por monitor, o teste calibra dois pontos, confirma `EchoFlow OK`, acerta 20 alvos e reseta. Também arrasta a janela de teste entre os monitores, verifica sua posição real e confere que entradas são rejeitadas após `stop`. O relatório e capturas ficam em `artifacts/desktop-multimonitor-*` (ignorados pelo Git). Capturas pessoais não devem ser publicadas.

O teste identifica cada janela por posição/tamanho do portal e do Mutter. Se a associação ou a posição da fixture não for segura, encerra antes de injetar o clique de calibração. Ele não altera configurações de escala/resolução do sistema.

## Compatibilidade e limites

- Limites existentes continuam: 5 minutos/100 chamadas por sessão, 55 segundos por solicitação; ações serializadas e `stop` disponível durante uma ação.
- Há pipeline PipeWire, captura, tamanho lógico e tamanho em pixels separados por stream. Limites da tela de origem e destino de arraste são conferidos antes de pressionar o botão.
- Ao encerrar, todos os pipelines e a sessão são fechados. ID não concedido, ponto inválido ou falha de captura encerra a sessão como nos demais erros do worker; um novo `open` requer consentimento novamente.
- Mudança de resolução detectada na captura exige reabrir. Após alterar disposição/escala, conectar/desconectar telas ou mudar permissões, reabra a sessão; não há atualização automática da topologia.
- A captura retornada é individual, sem montagem panorâmica. O agente pode alternar livremente entre as telas autorizadas.
- O backend Windows implementa o mesmo contrato (`list_monitors`, `select_monitor`, `monitor`, `toMonitor`); no Windows só a captura em duas telas foi validada fisicamente ([windows-desktop.md](windows-desktop.md)). Não apresentar o teste Ubuntu como suporte Windows.
- Testes portáveis exercitam seleção, isolamento das capturas, escala por stream (incluindo 1,25), origem/destino do arraste, IDs/limites inválidos e limpeza usando portal/PipeWire simulados. Escala mista física exige teste específico.

Fontes: [ScreenCast](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html), [RemoteDesktop](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html).

## Resultado no computador de Gustavo

A suíte física passou no Ubuntu Wayland com HDMI-1 1440×900 em (0,0) e DP-1 1360×768 em (1440,132), ambas escala 1: **20/20 alvos por tela**, clique/digitação/confirmação/reset nos dois monitores, arraste da janela de teste entre telas e rejeição pós-stop. [Relatório, auditoria e tentativas de depuração](evidence/ubuntu-multimonitor/README.md).

O arraste inclui um pequeno movimento inicial antes do salto ao stream de destino para ativar o limiar do cliente/compositor. O teste de barra de título leva em conta a faixa invisível de sombra/redimensionamento do Chromium. Não extrapolar esse resultado para escala mista, Windows ou autonomia do modelo usando as duas telas.
