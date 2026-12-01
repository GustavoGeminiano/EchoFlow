# Power BI pelo app do EchoFlow, com Gemini 4 Neon (low) (Windows 11)

Teste de 30/11/2026, 17:54–18:30 (America/Sao_Paulo), no desktop real. As tarefas foram iniciadas pelo app (`node app/server.mjs`), e o agente montou um relatório do zero no Power BI. Um script preencheu o formulário e clicou em **Confirmar e executar**. Só o agente controlou o Power BI.

| Campo | Valor |
| --- | --- |
| Agente | Antigravity (`agy` 1.5.20, por ACP), modelo `gemini-4-neon-low`, perfil `balanced` |
| Power BI Desktop | 2.160.1151.0, em português e sem login |
| Dados | Os mesmos valores de [`vendas.csv`](../../../fixtures/powerbi/vendas.csv), com `;` como separador e vírgula decimal |
| Resultado | **8 de 8 etapas concluídas em 11 execuções: 8 deram certo e 3 falharam** |
| Execuções que deram certo | 122 registros de auditoria (2 esperas falharam) e 19:48 somados |
| Arquivo final | Passou nos **6 níveis** ([verificação](final-all-levels-verify.json)). SHA-256 do `.pbix`: `fa58e2e2…64184` |

Estas execuções **não entram nas 69 execuções** de [`metricas.md`](../../metricas.md). Os tempos, tokens e hashes completos estão em [`summary.json`](summary.json).

## Todas as execuções

O app para cada tarefa depois de 5 minutos. Por isso, depois da primeira falha, o trabalho foi dividido em etapas.

| Etapa | Resultado | Tempo | Registros |
| --- | --- | ---: | ---: |
| Carregar o CSV e salvar, em uma tarefa só | **falhou**: chegou ao limite de 5 min na tela de salvar | 5:05 | 0 (bug 1) |
| 1. Carregar o CSV | ok | 2:08 | 22 |
| 2. Salvar o `.pbix` | ok (2 esperas falharam) | 2:07 | 21 |
| 3. Criar o gráfico | **falhou**: parou sem alterar o relatório | 0:44 | 3 |
| 3. Criar o gráfico (2ª tentativa, com instruções mais claras) | ok | 2:01 | 13 |
| 4. Segmentação com Notebook | ok | 1:42 | 9 |
| 5. Criar a medida `Ticket Medio` | **falhou**: parou sem alterar o relatório (bug 3) | 0:44 | 4 |
| 5. Criar a medida (2ª tentativa, com a correção 3) | ok | 3:43 | 17 |
| 6. Cartão com `Ticket Medio` | ok | 3:43 | 17 |
| 7. Filtro da página: Nordeste, Sudeste e Sul | ok | 1:49 | 10 |
| 8. Ordenar, renomear a página e salvar | ok | 2:34 | 13 |

## Valores

Os valores do CSV foram calculados fora da IA e comparados com a tela depois das etapas:

| Seleção | Valor | CSV | Tela |
| --- | --- | ---: | ---: |
| Nenhuma | Soma de `valor` em Norte | 273.169,28 | cerca de 273 mil, pela altura da coluna |
| Notebook | `Ticket Medio` | 3.462,89 | 3,46 Mil |
| Notebook e as 3 regiões | `Ticket Medio` | 3.548,32 | 3,55 Mil |

A [execução anterior](../powerbi-claude-windows/README.md#limites) mostrava valores 100 vezes maiores, porque o Power BI em português leu o ponto decimal como separador de milhar. Com vírgula decimal no arquivo, isso não aconteceu. Importar o arquivo original com a localidade Inglês (EUA) ainda não foi testado.

## Bugs encontrados e corrigidos

1. **App sem auditoria:** quando o `agy` já tinha um MCP global chamado `echoflow`, ele usava esse servidor, e não o do app. O agente controlava a tela, mas o app mostrava 0 passos. Agora o app usa o nome `echoflow-app`. Corrigido antes da etapa 1.
2. **Captura ao vivo quebrada:** os perfis `eco` e `balanced` salvam JPEG, mas o app só aceitava PNG. Corrigido antes da etapa 3.
3. **Agente sem ver a tela:** o `agy` salva as capturas em arquivos, e o prompt do app proibia abri-los. Nas etapas 3 (2ª tentativa) e 4, o agente os abriu mesmo assim. Na 1ª tentativa da etapa 5, ele cumpriu a regra e parou. Agora, o prompt libera só o esquema da ferramenta e os resultados que o `agy` salva das chamadas ao EchoFlow nessa sessão. Corrigido antes da 2ª tentativa da etapa 5.

As correções 1 e 2 têm testes que falham sem elas. A 3 tem um teste do texto do prompt. O modo ACP de `scripts/benchmark.mjs` ainda usa o nome `echoflow` e pode ter o bug 1.

## Limites

- Houve uma única sequência em um único computador. Ela mostra que o fluxo funcionou nesse caso, não a taxa de sucesso.
- As etapas foram curtas e escritas por uma pessoa com ajuda de IA, e algumas instruções mudaram durante o teste. O agente não planejou o relatório inteiro sozinho.
- O verificador confere a estrutura do `.pbix`. Os valores foram conferidos na tela, com arredondamento. A fórmula DAX não pode ser lida do arquivo, mas o resultado do cartão bate com o CSV.
- O motivo da falha na 1ª tentativa da etapa 3 não foi confirmado. Pode ter sido o bug 3.
- O modelo aparece no relatório do app. No log do `agy`, a troca para Gemini 4 Neon (Low) foi conferida na primeira execução.
- As capturas e a gravação da tela não são publicadas no repositório.
