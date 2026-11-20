# Documentos e Decisões do Projeto (migrado integralmente do Notion)

## 1. Escopo confirmado e equipe (Estado: Confirmado · Tipo: Decisão)

### Objetivo
Permitir que um agente observe a tela e use mouse, teclado ou terminal para concluir tarefas em aplicativos, integrado a Codex, Antigravity e Claude Code.

### Decisões do usuário
- Primeiro validar a extensão para os harnesses; depois desenvolver aprendizado de tarefas, app e restante do roadmap.
- Testes em Ubuntu e Windows. Gustavo é o único integrante que usa Ubuntu.
- Equipe: Gustavo Nascimento Geminiano (Ubuntu), Arthur Galvão (Windows), Adriane Costa (Windows) e Giulia Granado (Windows).
- Execução organizada por sequência de entregas, sem divisão por dias.

### Em aberto
Disponibilidade diária, responsabilidades, versões dos sistemas, sessão gráfica Ubuntu, orçamento de modelos e plataforma da demonstração.

---

## 2. Como usar o quadro e revisar entregas (Estado: Referência)

### Fluxo
Backlog → A fazer → Em andamento → Revisão → Pronto. Usar Bloqueado quando houver impedimento, registrando motivo e quem pode destravar.

### Regras do PDF
- Máximo de 2 cartões por pessoa em andamento.
- Um responsável por cartão; revisão feita por outra pessoa.
- Critério de pronto verificável antes de sair do Backlog.
- Medições registradas no cartão com evidências.
- Dividir cartões que excedam cerca de 3 dias de trabalho.
- Priorizar P0 e P1 do checkpoint atual; P2 e checkpoints futuros ficam no Backlog.
- Um checkpoint fecha com todos os P0 prontos e a medição principal registrada.

### Adaptação ao MVP
A fila operacional contém as 17 tarefas do MVP (`MVP-01` a `MVP-17`). `Roadmap` mostra trabalho futuro (34 cartões). `Referência original` preserva os 15 cartões substituídos por adaptações do MVP e não deve virar segunda fila.

---

## 3. Instrução para IA — encerrar sprint no GitHub (Estado: Confirmado)

Ao terminar qualquer sprint do EchoFlow, executar o fechamento no repositório [giuliagranado/EchoFlow](https://github.com/giuliagranado/EchoFlow):
1. Conferir entregas, critérios de pronto, revisões e testes da sprint. Registrar pendências sem declarar conclusão indevida.
2. Conferir repositório remoto, branch e diff. Incluir código, testes, configuração e documentação; respeitar `.gitignore` e manter credenciais/artefatos pessoais fora.
3. Executar as verificações apropriadas e registrar o resultado.
4. Criar commit/PR identificando a sprint e entregas (sem force push nem merge sem autorização).
5. Verificar que os commits estão no remoto e registrar links dos commits/PR, resumo, autores/contribuições/revisor e resultados dos testes antes de marcar sprint concluída.

---

## 4. Pauta inicial — alinhar o MVP (Estado: Proposta · Tipo: Pauta)

Objetivo: sair com responsabilidades, prazo exato e critérios do primeiro cenário definidos.
1. Confirmar prazo e disponibilidade diária (5 min).
2. Distribuir frentes (servidor, Ubuntu, Windows, integração/avaliação) e revisão (10 min).
3. Escolher cenário comum de aceitação e verificar requisitos do hackathon (10 min).
4. Selecionar tarefas da sprint 1 para A fazer e registrar decisões (5 min).

---

## 5. Plano do MVP — sequência de execução (Estado: Proposta · Tipo: Plano)

## Decisões confirmadas pela equipe

- Prioridade: extensão de controle do computador integrada a Codex, Antigravity e Claude Code.
- Testes obrigatórios em Ubuntu e Windows; plataforma da demonstração ainda não escolhida.
- Nada foi implementado. Sprints organizados por sequência, sem duração fixa.
- Aprendizado e reexecução de tarefas, app próprio e prova Power BI entram após o sucesso do MVP.
- Equipe: usuário (Ubuntu), Arthur Galvão (Windows), Adriane Costa (Windows) e Giulia Granado (Windows).
- Responsáveis e capacidade diária ainda não definidos; os nomes informados não implicam atribuição de tarefas.

## Proposta de execução

Sprints em sequência, sem duração fixa. Avançar conforme os critérios de saída e as dependências. Compatibilidade das integrações deve ser validada na primeira sprint.

| Sprint | Objetivo | Critério de saída |
| --- | --- | --- |
| 1 — Viabilidade e ambiente | Preparar repositório, ambientes e conexão mínima dos três harnesses | Cada harness descobre e chama uma ferramenta de diagnóstico; captura e ação mínima verificadas em Ubuntu e Windows; limitações registradas |
| 2 — Controle e observação | Implementar ferramentas de desktop e retorno visual | Ações básicas, screenshots, coordenadas, logs e interrupção funcionando nos dois sistemas |
| 3 — Integração e robustez | Executar tarefas completas pelos três harnesses | Fluxo comum concluído em cada combinação suportada; formatos de imagem, timeouts e erros tratados |
| 4 — Validação e entrega | Medir confiabilidade e preparar demonstração | Meta proposta: pelo menos 9 sucessos em 10 por combinação; instalação documentada; demonstração e gravação prontas |

## Tarefas propostas para o MVP

Todas começam em Backlog, sem responsável ou revisor atribuído. Seleção para A fazer ocorre no planejamento da equipe. IDs identificam adaptações propostas; não substituem os títulos originais do PDF.

| ID | Sprint | Tarefa | Área | Tipo | Prioridade | Critério de pronto |
| --- | --- | --- | --- | --- | --- | --- |
| MVP-01 | 1 | Criar repositório e estrutura do servidor MCP | Servidor MCP | Código | P0 | README, linguagem e configuração inicial registrados; acesso da equipe verificado |
| MVP-02 | 1 | Preparar ambientes Ubuntu e Windows | Servidor MCP | Código | P0 | Versões de SO, sessão gráfica Ubuntu, escala e monitores registrados; ambientes restauráveis para testes |
| MVP-03 | 1 | Validar conexão mínima dos três harnesses | Servidor MCP | Medição | P0 | Codex, Antigravity e Claude Code descobrem e executam ferramenta de diagnóstico; tabela por SO com evidências e bloqueios |
| MVP-04 | 1 | Definir divisão entre harness e executor | Executor | Decisão | P0 | Registrar quem planeja, interpreta a imagem e executa; definir API/local/híbrido e orçamento de uso |
| MVP-05 | 1 | Definir tarefa comum de aceitação | Avaliação | Escrita | P0 | Entrada, estado inicial, resultado esperado e reset documentados para ambos os sistemas; download validado sem executar instalador |
| MVP-06 | 2 | Implementar ações de mouse e teclado | Servidor MCP | Código | P0 | screenshot, click, double_click, right_click, type, key, scroll, drag e wait exercitados em ambos os sistemas |
| MVP-07 | 2 | Normalizar coordenadas e escala | Servidor MCP | Código | P0 | 20 cliques conhecidos acertam alvos em cada SO; escala e múltiplos monitores testados e registrados |
| MVP-08 | 2 | Retornar captura atualizada após ação | Servidor MCP | Código | P0 | Cada ação retorna captura atualizada; medir latência local, usando menos de 1 s como meta inicial |
| MVP-09 | 2 | Registrar trajetórias e métricas | Servidor MCP | Código | P1 | JSON inclui ação, parâmetros, antes/depois, duração, resultado, SO e harness; tabela inclui sucesso, passos, tempo e custo |
| MVP-10 | 2 | Implementar parada e limites de execução | Servidor MCP | Código | P0 | Interrupção testada; ao parar, nenhuma ação nova começa; limites de tempo e passos encerram o loop e registram motivo |
| MVP-11 | 3 | Integrar fluxo completo no Codex | Servidor MCP | Código | P0 | Tarefa de aceitação concluída com evidências em Ubuntu e Windows |
| MVP-12 | 3 | Integrar fluxo completo no Antigravity | Servidor MCP | Código | P0 | Tarefa de aceitação concluída com evidências em Ubuntu e Windows |
| MVP-13 | 3 | Integrar fluxo completo no Claude Code | Servidor MCP | Código | P0 | Tarefa de aceitação concluída com evidências em Ubuntu e Windows |
| MVP-14 | 3 | Corrigir incompatibilidades e falhas | Servidor MCP | Código | P0 | Diferenças de imagens, timeouts, foco e permissões documentadas; falhas reproduzidas e correções verificadas |
| MVP-15 | 4 | Executar matriz de aceitação | Avaliação | Medição | P0 | 10 execuções por combinação dos 3 harnesses × 2 sistemas; meta de 9/10 em cada; falhas e custos registrados |
| MVP-16 | 4 | Documentar instalação e uso | Organização | Escrita | P1 | Outra pessoa instala e conclui teste guiando-se pelo texto em menos de 15 min em cada SO |
| MVP-17 | 4 | Preparar demonstração e entrega | Organização | Escrita | P0 | SO e cenário escolhidos; ensaio completo, vídeo de reserva e limitações documentadas; requisitos do hackathon conferidos |

## Estrutura prevista para o Notion

Página de destino: EchoFlow

- Visão geral: objetivo, escopo confirmado, prazo e decisões pendentes.
- Base Tarefas: título, status, área, tipo, prioridade, checkpoint original, sprint, responsável, revisor, SO, harness, dependências, critério de pronto, evidências e origem.
- Base Sprints: objetivo, ordem, tarefas e critério de saída.
- Base Execuções: tarefa, SO/versão, harness/versão, cenário, sucesso, passos, tempo, custo, falha e evidências.
- Visualizações: Kanban por status, sprint atual, backlog completo, roadmap futuro e matriz de testes.
- Preservar os 49 cartões originais como referência rastreável. Associar adaptações do MVP aos originais para evitar trabalho duplicado. Nenhum cartão será marcado como iniciado ou concluído sem evidência.

## Regras de trabalho preservadas do PDF

Status: Backlog → A fazer → Em andamento → Revisão → Pronto; Bloqueado quando houver impedimento.
Máximo de dois cartões em andamento por pessoa. Um responsável por cartão. Revisor diferente do autor. Critério de pronto obrigatório. Medições ficam no cartão. Bloqueios identificam quem pode destravar. Checkpoint fecha quando todos os P0 estão prontos e a medição principal está registrada.
Área, Tipo e Prioridade serão propriedades separadas, cada uma com um valor, equivalentes aos três grupos de tags originais. Checkpoint e sprint não são a mesma coisa.

## Roadmap após validação do MVP

1. CP3: grounding e escolha de executor; adaptar a abordagem de acessibilidade a ambos os sistemas.
2. CP4: gravar procedimentos, compilar, reexecutar sem modelo e recuperar desvios.
3. CP5: tarefas multi-app, escolha de método e benchmark de 20 tarefas.
4. CP6: app, tarefas salvas, confirmações e instalação.
5. FINAL: benchmark Power BI; manter esta prova específica separada da aceitação multiplataforma do MVP.
Pesquisas e cartões originais não necessários ao MVP permanecem no backlog futuro.

## Pendências para fechar o planejamento

- Distribuição do trabalho.
- Versão e sessão gráfica do Ubuntu; versões Windows.
- Documento [projeto-macro-que-pensa.md](http://projeto-macro-que-pensa.md), se existir.
- Regulamento e critérios oficiais do hackathon.

Este plano foi publicado no Notion. As tarefas operacionais estão na base Tarefas; as tabelas deste documento registram a proposta inicial.

## Organização de execução e dependências

- Sprint 1: MVP-01 e MVP-02 podem avançar em paralelo. MVP-03 depende da estrutura mínima e dos ambientes; MVP-04 define a divisão de responsabilidades técnicas; MVP-05 fixa o cenário de aceitação antes da implementação completa.
- Sprint 2: MVP-06 depende de MVP-02 e MVP-04. MVP-07 e MVP-08 usam as ações básicas. MVP-09 e MVP-10 devem estar disponíveis antes das execuções completas da sprint 3.
- Sprint 3: MVP-11, MVP-12 e MVP-13 dependem da viabilidade de MVP-03 e das ferramentas da sprint 2. Podem avançar em paralelo, compartilhando o mesmo servidor. MVP-14 recebe as falhas encontradas nessas integrações.
- Sprint 4: MVP-15 depende das três integrações e usa o cenário de MVP-05 e os logs de MVP-09. O rascunho de MVP-16 pode começar antes; sua validação acontece com outra pessoa. MVP-17 usa as evidências finais e o regulamento.
- Ao concluir a sprint 1: se alguma integração ou captura/entrada no Ubuntu estiver bloqueada, registrar causa e plano de resolução antes de aumentar o escopo.
- Ao concluir a sprint 3: congelar novas funcionalidades e priorizar falhas que impedem o cenário principal.
- Na etapa final: reservar espaço para repetição dos testes que falharem, ensaio e entrega.

## Matriz de aceitação proposta

| Harness | Ubuntu | Windows |
| --- | --- | --- |
| Codex | 10 execuções; meta ≥9 sucessos | 10 execuções; meta ≥9 sucessos |
| Antigravity | 10 execuções; meta ≥9 sucessos | 10 execuções; meta ≥9 sucessos |
| Claude Code | 10 execuções; meta ≥9 sucessos | 10 execuções; meta ≥9 sucessos |

Total: 60 execuções planejadas, ainda não realizadas. O resultado deve ser registrado por combinação; uma média geral não substitui a meta em cada combinação. A disponibilidade real dos harnesses em cada ambiente será verificada na sprint 1.

## Distribuição de trabalho a combinar

Frentes sugeridas: servidor/protocolo, backend Ubuntu, backend Windows e integração/avaliação. A equipe escolhe responsáveis conforme experiência e disponibilidade, sem inferir especialidades a partir dos nomes. O usuário é o contato disponível para validar o Ubuntu; os outros três integrantes possuem Windows. Garantir revisão por outra pessoa mesmo nas tarefas específicas de Ubuntu, usando evidências e reprodução quando possível.

EchoFlow

---

## 6. Fonte — Trello do projeto Macro que Pensa (Estado: Referência)

Transcrição textual do PDF fornecido pelo usuário. Preserva o planejamento original; as decisões posteriores da equipe prevalecem sobre o escopo original. Os 49 cartões foram migrados para a base Tarefas com página de origem.

## Página 1

Trello do projeto: Macro que Pensa

Trello do projeto: Macro que Pensa
Nov 10, 2026       ·   @Arthur

Estrutura do quadro
O quadro tem 6 listas, e todo cartão anda da esquerda para a direita, sempre passando
por Revisão antes de chegar em Pronto.

1. Backlog: tudo que existe e ainda não foi priorizado. Decisões e pesquisas também
começam aqui.
2. A fazer (semana): cartões escolhidos na reunião semanal, já com responsável.
3. Em andamento: o que alguém está fazendo agora. Máximo de 2 cartões por pessoa.
4. Bloqueado: parado esperando uma decisão ou outra pessoa. O primeiro comentário
diz quem destrava.
5. Revisão: terminado, esperando outra pessoa conferir contra o critério de pronto.
6. Pronto: critério de pronto cumprido e conferido por alguém que não fez o cartão.

Fixe no topo da lista Backlog um cartão chamado LEIA-ME com o link do documento do
projeto ( [projeto-macro-que-pensa.md](http://projeto-macro-que-pensa.md) ) e deste doc.

Tags (labels)
Todo cartão leva exatamente 3 tags: uma de Área, uma de Tipo e uma de Prioridade. O
checkpoint não é tag, vai no início do título ( [F0] , [CP1] a [CP6] , [FINAL] ), e se filtra
buscando esse prefixo.

Grupo                   Tag        Cor no   Quando usar
Trello

Área                    Servidor   azul     Ações de controle (clique, teclado,
MCP                 screenshot), coordenadas, log de trajetória

Área                    Executor   roxo     Modelos de grounding, UI Automation, troca de
modelo, VLM local

Área                    Tarefa     verde    Formato da tarefa, gravação, compilação em
script, critério de pronto

Área                    App        rosa     Interface, instalador, fluxo de confirmação,
testes com usuário

Page 1 of 10

## Página 2

Trello do projeto: Macro que Pensa

Grupo                   Tag           Cor no        Quando usar
Trello

Área                    Avaliação     laranja       Benchmarks, conjuntos de tarefas com
gabarito, medições

Área                    Pesquisa      céu           Testar concorrentes, ler papers, comparar
modelos

Área                    Organização   preto         Documentação, reuniões, manutenção do
quadro

Tipo                    Decisão       sem cor       Escolher entre opções. A saída é uma frase
registrada no cartão

Tipo                    Código        sem cor       Algo que será construído

Tipo                    Medição       sem cor       Rodar algo e anotar números

Tipo                    Escrita       sem cor       Especificação, README, documento

Prioridade              P0            vermelho      Bloqueia o checkpoint atual

Prioridade              P1            amarelo       Necessário para o checkpoint atual, mas não
bloqueia os outros

Prioridade              P2            verde-limão   Pode esperar o próximo checkpoint

As cores são sugestão. O que importa é que cada grupo use cores diferentes dos outros,
para o quadro ser lido de relance.

Como escrever um cartão
Todo cartão precisa de um critério de pronto que outra pessoa consiga conferir sem
perguntar nada. Sem ele, o cartão não sai do Backlog.

Page 2 of 10

## Página 3

Trello do projeto: Macro que Pensa

Título: [CP1] Normalizar coordenadas para DPI e múltiplos monitores
Tags: Servidor MCP · Código · P0
Responsável: uma pessoa

Descrição
Contexto: cliques caem no lugar errado quando a escala do Windows não é 100%.
O que fazer: converter as coordenadas para o espaço real da tela antes de
enviar a ação.
Critério de pronto: 20 cliques em posições conhecidas, em 2 monitores e
escala 125%, acertam o alvo.

Checklist

- [ ] Ler a escala de cada monitor
- [ ] Converter as coordenadas
- [ ] Rodar o teste dos 20 cliques

Regras:

Título: prefixo do checkpoint, verbo no infinitivo e o objeto.
Critério de pronto: verificável, com número quando der ("9 de 10 execuções", "menos
de 3 s por passo").
Cartão de Decisão: o critério é uma frase com a escolha, escrita num comentário, e
quem decidiu.
Cartão de Medição: os números vão numa tabela anexada ou colada na descrição.
Responsável: uma pessoa só. Quem revisa é marcado ao mover para Revisão.
Cartão grande: se passar de uns 3 dias de trabalho, quebre em dois.

Cartões: Fase 0, CP1 e CP2
São 17 cartões que levam do zero até o servidor funcionando em dois harnesses. Na
coluna Tags, a ordem é Área · Tipo · Prioridade.

Fase 0: decisões e pesquisa

Título                                 Tags                  Critério de pronto

[F0] Escolher o SO alvo e montar       Servidor MCP ·        VM rodando com snapshot salvo;
uma VM Windows de teste                Decisão · P0          SO alvo registrado em
comentário

[F0] Decidir onde rodam os             Executor · Decisão    Escolha registrada para
modelos no início                      · P0                  planejador e executor: API, local
ou híbrido

Page 3 of 10

## Página 4

Trello do projeto: Macro que Pensa

Título                             Tags                   Critério de pronto

[F0] Testar 3 concorrentes no      Pesquisa · Medição     UI-TARS-desktop, Agent S e
teste do Chrome                    · P0                   browser-use rodados; tabela
com sucesso, passos, tempo e
falhas

[F0] Criar o repositório e a       Servidor MCP ·         Repositório com README,
estrutura do servidor MCP          Código · P0            linguagem escolhida e acesso de
todo o grupo

[F0] Listar candidatos de VLM      Pesquisa · Escrita ·   Tabela com 5 modelos: tamanho,
pequeno para o executor            P1                     VRAM necessária, licença e
resultado público em grounding

CP1: o loop básico (Edge baixa o Chrome)

Título                             Tags                   Critério de pronto

[CP1] Criar o esqueleto do         Servidor MCP ·         Servidor expõe screenshot, click,
servidor MCP com as ações          Código · P0            double_click, right_click, type,
básicas                                                   key, scroll, drag e wait, e
responde a cada uma

[CP1] Normalizar coordenadas       Servidor MCP ·         20 cliques em posições
para DPI e múltiplos monitores     Código · P0            conhecidas, em 2 monitores e
escala 125%, acertam o alvo

[CP1] Devolver um screenshot       Servidor MCP ·         Toda ação retorna a imagem
novo após cada ação                Código · P0            atualizada, reduzida, em menos
de 1 s

[CP1] Gravar o log de trajetória   Servidor MCP ·         Cada execução gera um arquivo
em JSON                            Código · P1            com ação, parâmetros,
screenshots antes e depois,
tempo e resultado

[CP1] Montar o loop simples do     Executor · Código ·    Agente recebe um objetivo e
agente com planejador via API      P0                     executa ações até declarar que
terminou ou bater o limite de
passos

[CP1] Criar a planilha padrão de   Avaliação · Escrita    Modelo com execução, sucesso,
métricas                           · P1                   passos, tempo, custo e falha
observada; reutilizado nos
próximos checkpoints

Page 4 of 10

## Página 5

Trello do projeto: Macro que Pensa

Título                             Tags              Critério de pronto

[CP1] Rodar o teste Edge baixa o   Avaliação ·       Sucesso em pelo menos 9 de 10,
Chrome 10 vezes                    Medição · P0      onde sucesso = instalador
baixado; passos e tempo
registrados na planilha

CP2: o mesmo servidor em dois harnesses

Título                              Tags               Critério de pronto

[CP2] Escrever as instruções de     Organização ·      Alguém que não fez o código
instalação do servidor              Escrita · P1       instala só com o texto, em
menos de 15 min

[CP2] Conectar o servidor ao        Servidor MCP ·     Harness lista as ferramentas e
harness A (ex.: Claude Code)        Código · P0        executa o teste do Chrome

[CP2] Conectar o servidor ao        Servidor MCP ·     Harness lista as ferramentas e
harness B (ex.: Antigravity)        Código · P0        executa o teste do Chrome

[CP2] Corrigir as                   Servidor MCP ·     Diferenças encontradas
incompatibilidades entre os         Código · P1        (formato de imagem, timeouts)
harnesses                                              listadas e resolvidas

[CP2] Repetir o teste do Chrome     Avaliação ·        10 execuções em cada, com 9
nos dois harnesses                  Medição · P0       ou mais de sucesso em ambos;
tabela comparativa anexada

Cartões: CP3 e CP4
São 14 cartões: o CP3 decide qual executor usar e o CP4 faz o sistema aprender uma
tarefa e repeti-la sem modelo. O CP3 depende do loop do CP1 fechado; o CP4 depende do
CP3.

CP3: executor e grounding

Título                             Tags              Critério de pronto

[CP3] Extrair a árvore de UI       Executor ·        Para um app aberto, retorna a lista
Automation do Windows              Código · P0       de elementos com nome, tipo e
posição; testado no Edge e no
Explorador de Arquivos

Page 5 of 10

## Página 6

Trello do projeto: Macro que Pensa

Título                              Tags                 Critério de pronto

[CP3] Numerar os elementos          Executor ·           Screenshot sai com números nos
sobre o screenshot (set-of-         Código · P0          elementos, e o pedido "clique no
marks)                                                   14" acerta o elemento

[CP3] Criar a interface de modelo   Executor ·           Trocar o modelo executor é só
trocável                            Código · P0          mudar a configuração, sem alterar
código

[CP3] Rodar um VLM pequeno          Executor ·           Modelo responde com o alvo a
local                               Código · P1          partir de um screenshot na GPU
local; tempo por resposta
registrado

[CP3] Montar um conjunto de         Avaliação ·          Screenshots de apps variados
cerca de 50 screenshots com         Medição · P0         (navegador, Explorador, Office),
alvos rotulados                                          cada um com instrução em texto e
alvo marcado

[CP3] Comparar modelo grande e      Avaliação ·          Tabela com precisão (% de cliques
modelo pequeno no conjunto          Medição · P0         dentro do alvo) e latência de cada
modelo

[CP3] Decidir o executor padrão     Executor ·           Escolha registrada com base na
Decisão · P0         tabela, com a precisão mínima
aceita definida pelo grupo

CP4: tarefa, procedimento e compilação

Título                              Tags                 Critério de pronto

[CP4] Especificar o formato da      Tarefa · Escrita ·   Documento de 1 página com
Tarefa                              P0                   objetivo, procedimento, critério de
pronto e como é salvo; aprovado
pelo grupo

[CP4] Gravar a trajetória de uma    Tarefa · Código ·    Uma execução bem-sucedida vira
execução como procedimento          P0                   um arquivo de procedimento com
passos legíveis

[CP4] Compilar o procedimento       Tarefa · Código ·    O script gerado roda do começo
em um script reproduzível           P0                   ao fim sem chamar o modelo

[CP4] Reexecutar uma tarefa sem     Avaliação ·          Teste do Chrome repetido 10 vezes
modelo                              Medição · P0         pelo script, com 9 ou mais de
sucesso e custo de tokens zero

Page 6 of 10

## Página 7

Trello do projeto: Macro que Pensa

Título                              Tags                Critério de pronto

[CP4] Detectar desvio e acionar o   Tarefa · Código ·   Mudando algo na tela de
modelo como fallback                P1                  propósito, o script falha, o modelo
assume e conclui a tarefa

[CP4] Atualizar o procedimento      Tarefa · Código ·   Na execução seguinte, o script já
depois do fallback                  P1                  tem a correção e roda sem o
modelo

[CP4] Propor e confirmar o          Tarefa · Código ·   O sistema propõe o critério, o
critério de pronto na primeira      P1                  usuário confirma uma vez, e a
execução                                                verificação roda sozinha nas
execuções seguintes

Cartões: CP5, CP6 e prova final
São 18 cartões. O app é só uma casca sobre o servidor, então o desenvolvimento pesado
dele só começa depois do CP4. O desenho das telas pode andar antes.

CP5: tarefas com mais de um app

Título                              Tags                Critério de pronto

[CP5] Montar 20 tarefas de teste    Avaliação ·         20 tarefas (planilhas bagunçadas,
com resultado esperado              Medição · P0        arquivos para organizar, dados
para baixar e tratar), cada uma
com entrada, instrução e gabarito
verificável

[CP5] Criar o comparador            Avaliação ·         Um script diz sim ou não para cada
automático de resultado contra o    Código · P0         tarefa, sem conferir à mão
gabarito

[CP5] Implementar a escolha de      Executor ·          Em cada passo o agente usa o
método: código, UI Automation ou    Código · P0         método mais confiável disponível,
visão                                                   e o log registra qual foi usado

[CP5] Tarefa multi-app: baixar um   Tarefa · Código ·   Executa de ponta a ponta e passa
CSV e tratá-lo em uma planilha      P0                  no comparador

[CP5] Rodar as 20 tarefas e         Avaliação ·         Tabela por tarefa com sucesso,
registrar a taxa de sucesso         Medição · P0        passos, tempo e custo; taxa geral
registrada como linha de base

Page 7 of 10

## Página 8

Trello do projeto: Macro que Pensa

Título                                 Tags                Critério de pronto

[CP5] Analisar as falhas e priorizar   Avaliação ·         Falhas agrupadas por causa; as 3
as correções                           Escrita · P1        maiores viram cartões novos

CP6: o app

Título                                  Tags              Critério de pronto

[CP6] Desenhar as telas do app          App · Escrita ·   Esboço de 3 telas (digitar a tarefa,
P1                acompanhar a execução, tarefas
salvas) aprovado pelo grupo

[CP6] Escolher o framework do app       App · Decisão     Escolha registrada, levando em
· P0              conta instalação simples no
Windows

[CP6] Construir o protótipo: digitar    App · Código ·    O app chama o servidor, mostra
a tarefa e ver o agente trabalhar       P0                passos e screenshots em tempo
real e tem botão de parar

[CP6] Criar a tela de tarefas salvas    App · Código ·    Lista de tarefas gravadas, com
e reexecução                            P1                botão de rodar e histórico do
resultado

[CP6] Criar o fluxo de confirmação      App · Código ·    Na primeira execução o app mostra
do critério de pronto                   P0                o critério proposto e pede
confirmação

[CP6] Criar o preview antes de          App · Código ·    O agente trabalha numa cópia e
alterar arquivos                        P1                mostra o que mudou; o original só é
alterado após confirmação

[CP6] Criar o instalador                App · Código ·    Uma pessoa de fora instala com um
P1                clique e configura a chave de API
em menos de 5 min

[CP6] Testar com 3 usuários não         App · Medição     As 3 pessoas completam uma
técnicos                                · P0              tarefa de teste sem ajuda;
dificuldades registradas

Page 8 of 10

## Página 9

Trello do projeto: Macro que Pensa

Prova final: dashboard no Power BI

Título                                Tags                    Critério de pronto

[FINAL] Montar o benchmark do         Avaliação · Escrita ·   Níveis: importar CSV, visual de
Power BI em 6 níveis                  P1                      barras, slicer, duas páginas com
visuais cruzados, medida DAX,
formatação; cada um com critério
verificável

[FINAL] Verificar o resultado de      Servidor MCP ·          Depois de arrastar um campo
arrastar e soltar                     Código · P0             para o eixo, o sistema confere que
o campo está mesmo no eixo

[FINAL] Rodar o benchmark e           Avaliação ·             Taxa de sucesso, passos e custo
medir por nível                       Medição · P0            por nível; meta de 90% ou mais
nos níveis 1 a 4

[FINAL] Analisar as falhas por        Pesquisa · Escrita ·    Falhas agrupadas por causa, com
nível e decidir o que melhora         P1                      a correção proposta para cada
uma

Regras do grupo e rotina semanal
O quadro só funciona se todo mundo o mantém atualizado, então as regras são poucas e
simples.

Limite de andamento: no máximo 2 cartões por pessoa em Em andamento. Terminou
ou travou, move antes de pegar outro.
Quem revisa não é quem fez: o cartão só vai para Pronto depois que outra pessoa
conferiu o critério.
Bloqueou, move e avisa: passe para Bloqueado e escreva no primeiro comentário
quem pode destravar.
Números ficam no cartão: toda Medição termina com a tabela anexada ou colada,
para ninguém precisar refazer.
Um checkpoint por vez: só cartões P0 e P1 do checkpoint atual vão para A fazer. P2 e
cartões dos próximos checkpoints ficam no Backlog.
Cartão novo: quem descobre uma tarefa nova cria o cartão no Backlog já com as 3
tags e o critério de pronto; a priorização é na reunião.

Reunião semanal (30 min):

1. Cada pessoa diz o que passou para Pronto e o que está Bloqueado (10 min).
   <p>
   Page 9 of 10
   </p>

## Página 10

Trello do projeto: Macro que Pensa

2. O grupo revisa os cartões em Revisão (5 min).
3. Escolhe o que vai para A fazer na semana e atribui responsável (10 min).
4. Confere se o checkpoint atual fechou. Se sim, abre o próximo (5 min).

Um checkpoint só fecha quando todos os cartões P0 dele estão em Pronto e a medição do
critério principal está registrada.

Page 10 of 10

EchoFlow
