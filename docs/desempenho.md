# Como gastar menos tempo e tokens

Tudo aqui é **opcional** e usa recursos que já existem. Sem essas opções, o EchoFlow funciona como antes, e as métricas publicadas não mudam. Os ganhos dependem da tarefa, do modelo e do agente. **Meça antes e depois.**

## 1. Veja para onde o tempo foi

```sh
npm run audit:report -- artifacts/audit
```

O comando só lê um `desktop.jsonl` já gravado e não controla o desktop. Ele separa o tempo das ações do EchoFlow, as pausas fixas e o tempo fora das ações (modelo, agente e comunicação). Também conta as capturas e os grupos de ações (`steps`). `--json` mostra o resultado em JSON. Ele não mede tokens.

Cada `open` começa uma sessão no relatório. Se duas sessões usaram a mesma pasta **ao mesmo tempo**, os registros ficam misturados, e os tempos por sessão não são confiáveis. Para comparar execuções, use uma pasta por sessão.

Na [execução real do CSV para o Calc](evidence/multiapp-claude-windows/README.md), o relatório mostra:

| O que foi medido | Resultado |
| --- | --- |
| Tempo total | 114,5 s |
| Ações do EchoFlow, incluindo as pausas | 49,7 s (43%) |
| Pausas fixas (`wait`) | 13 pausas, 38,7 s (34%) |
| Fora das ações | 64,8 s (57%) |
| Grupos de ações (`steps`) | nenhum |

É **uma única execução**. Parte das pausas era necessária, então os 38,7 s não são o ganho esperado.

## 2. O que pedir ao agente

Estas orientações podem ir no pedido ao agente. Elas podem mudar as decisões dele, por isso compare também os acertos.

- **Espere por um sinal, não por um tempo fixo.** Use `wait_until` com `screen_stable` ou `screen_changed`. No Windows, também há `window_title_contains` e `element_appears`. Se o resultado for `timeout`, confira a tela antes de continuar.
- **Agrupe só o que for previsível.** `steps` faz de 1 a 5 ações no mesmo monitor e devolve só a captura final. Não agrupe ações que dependem do que aparecer na tela ou que sejam difíceis de desfazer.
- **Peça imagem só quando ela for útil.** `includeImage: false` não faz a captura, então o registro também fica sem imagem daquela ação. Antes de clicar por coordenadas, veja a tela atual.
- **No Windows, tente primeiro os elementos da tela.** `elements` com `includeImage: false` e depois `click_mark` evitam imagens quando o alvo está claro. Se ele não aparecer ou houver dúvida, peça uma captura.
- **Para um alvo pequeno, use `crop`.** O recorte vem em resolução original, sem precisar pedir a tela inteira nessa resolução.

## 3. Perfil de captura

```sh
npm run harness:config -- --desktop --profile balanced
```

O comando só mostra a configuração. Copie o resultado para o seu agente. Sem `--profile`, as capturas continuam em PNG e na resolução original.

| Captura | Acertos no grounding difícil | Tokens de visão por imagem (estimativa) |
| --- | ---: | ---: |
| Resolução original | 86,7% | 1.919 |
| Largura usada pelo `balanced` (1280 px) | 90,0% | 1.308 (32% menos) |
| Largura usada pelo `eco` (1024 px) | 83,3% | 837 (56% menos) |

Esses dados são de um teste de **largura da imagem** em 23/11/2026, com o modelo local `lfm3-vl` e 60 itens sintéticos. Os tokens foram estimados por `largura × altura / 750`, e não pelo consumo de um agente. Uma diferença de dois itens em 60 **não prova que 1280 px seja mais preciso**, e o resultado pode mudar com outro modelo ou outras telas. Veja os números no comentário de `DEFAULT_BALANCED_MAX_WIDTH`, em [`src/desktop.ts`](../src/desktop.ts).

O `eco` também deixa de enviar imagens na maioria das ações. Teste bem esse perfil antes de usá-lo. O `max` mantém a captura em PNG e na resolução original.

## Como comparar

Use a mesma tarefa, o mesmo modelo e o mesmo computador. Faça várias execuções de cada jeito e guarde também as que falharem. Compare juntos **acertos, tokens informados pelo agente e tempo total**. Testes que controlam o mouse e o teclado precisam ser combinados antes, como diz o [AGENTS.md](../AGENTS.md).
