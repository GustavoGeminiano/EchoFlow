# Roadmap Futuro e Referência Original (49 cartões preservados do Notion)

> **Cópia do Notion de 20/11/2026.** A coluna Status não é mais atualizada, e alguns itens marcados como Backlog já foram feitos. Para o estado atual, veja as [decisões](../decisoes.md) e as Issues do GitHub.

## Roadmap após validação do MVP (34 cartões)

| Checkpoint | Tarefa | Área | Tipo | Prioridade | Status | Critério de pronto |
| --- | --- | --- | --- | --- | --- | --- |
| CP6 | \[CP6\] Desenhar as telas do app | App | Escrita | P1 | Backlog | Esboço de 3 telas (digitar a tarefa, acompanhar a execução, tarefas salvas) aprovado pelo grupo |
| F0 | \[F0\] Listar candidatos de VLM pequeno para o executor | Pesquisa | Escrita | P1 | Backlog | Tabela com 5 modelos: tamanho, VRAM necessária, licença e resultado público em grounding |
| CP4 | \[CP4\] Detectar desvio e acionar o modelo como fallback | Tarefa | Código | P1 | Backlog | Mudando algo na tela de propósito, o script falha, o modelo assume e conclui a tarefa |
| CP5 | \[CP5\] Rodar as 20 tarefas e registrar a taxa de sucesso | Avaliação | Medição | P0 | Backlog | Tabela por tarefa com sucesso, passos, tempo e custo; taxa geral registrada como linha de base |
| CP3 | \[CP3\] Montar um conjunto de cerca de 50 screenshots com alvos rotulados | Avaliação | Medição | P0 | Backlog | Screenshots de apps variados (navegador, Explorador, Office), cada um com instrução em texto e alvo marcado |
| CP4 | \[CP4\] Propor e confirmar o critério de pronto na primeira execução | Tarefa | Código | P1 | Backlog | O sistema propõe o critério, o usuário confirma uma vez, e a verificação roda sozinha nas execuções seguintes |
| CP6 | \[CP6\] Escolher o framework do app | App | Decisão | P0 | Backlog | Escolha registrada, levando em conta instalação simples no Windows |
| CP5 | \[CP5\] Implementar a escolha de método: código, UI Automation ou visão | Executor | Código | P0 | Backlog | Em cada passo o agente usa o método mais confiável disponível, e o log registra qual foi usado |
| F0 | \[F0\] Testar 3 concorrentes no teste do Chrome | Pesquisa | Medição | P0 | Backlog | UI-TARS-desktop, Agent S e browser-use rodados; tabela com sucesso, passos, tempo e falhas |
| CP3 | \[CP3\] Criar a interface de modelo trocável | Executor | Código | P0 | Backlog | Trocar o modelo executor é só mudar a configuração, sem alterar código |
| CP4 | \[CP4\] Reexecutar uma tarefa sem modelo | Avaliação | Medição | P0 | Backlog | Teste do Chrome repetido 10 vezes pelo script, com 9 ou mais de sucesso e custo de tokens zero |
| CP4 | \[CP4\] Especificar o formato da Tarefa | Tarefa | Escrita | P0 | Backlog | Documento de 1 página com objetivo, procedimento, critério de pronto e como é salvo; aprovado pelo grupo |
| CP4 | \[CP4\] Compilar o procedimento em um script reproduzível | Tarefa | Código | P0 | Backlog | O script gerado roda do começo ao fim sem chamar o modelo |
| CP6 | \[CP6\] Criar a tela de tarefas salvas e reexecução | App | Código | P1 | Backlog | Lista de tarefas gravadas, com botão de rodar e histórico do resultado |
| CP3 | \[CP3\] Numerar os elementos sobre o screenshot (set-of-marks) | Executor | Código | P0 | Backlog | Screenshot sai com números nos elementos, e o pedido "clique no 14" acerta o elemento |
| CP5 | \[CP5\] Analisar as falhas e priorizar as correções | Avaliação | Escrita | P1 | Backlog | Falhas agrupadas por causa; as 3 maiores viram cartões novos |
| CP3 | \[CP3\] Comparar modelo grande e modelo pequeno no conjunto | Avaliação | Medição | P0 | Backlog | Tabela com precisão (% de cliques dentro do alvo) e latência de cada modelo |
| CP6 | \[CP6\] Testar com 3 usuários não técnicos | App | Medição | P0 | Backlog | As 3 pessoas completam uma tarefa de teste sem ajuda; dificuldades registradas |
| CP6 | \[CP6\] Criar o preview antes de alterar arquivos | App | Código | P1 | Backlog | O agente trabalha numa cópia e mostra o que mudou; o original só é alterado após confirmação |
| FINAL | \[FINAL\] Montar o benchmark do Power BI em 6 níveis | Avaliação | Escrita | P1 | Backlog | Níveis: importar CSV, visual de barras, slicer, duas páginas com visuais cruzados, medida DAX, formatação; cada um com critério verificável |
| CP6 | \[CP6\] Construir o protótipo: digitar a tarefa e ver o agente trabalhar | App | Código | P0 | Backlog | O app chama o servidor, mostra passos e screenshots em tempo real e tem botão de parar |
| FINAL | \[FINAL\] Analisar as falhas por nível e decidir o que melhora | Pesquisa | Escrita | P1 | Backlog | Falhas agrupadas por causa, com a correção proposta para cada uma |
| CP6 | \[CP6\] Criar o instalador | App | Código | P1 | Backlog | Uma pessoa de fora instala com um clique e configura a chave de API em menos de 5 min |
| CP5 | \[CP5\] Montar 20 tarefas de teste com resultado esperado | Avaliação | Medição | P0 | Backlog | 20 tarefas (planilhas bagunçadas, arquivos para organizar, dados para baixar e tratar), cada uma com entrada, instrução e gabarito verificável |
| CP3 | \[CP3\] Extrair a árvore de UI Automation do Windows | Executor | Código | P0 | Backlog | Para um app aberto, retorna a lista de elementos com nome, tipo e posição; testado no Edge e no Explorador de Arquivos |
| CP5 | \[CP5\] Tarefa multi-app: baixar um CSV e tratá-lo em uma planilha | Tarefa | Código | P0 | Backlog | Executa de ponta a ponta e passa no comparador |
| FINAL | \[FINAL\] Verificar o resultado de arrastar e soltar | Servidor MCP | Código | P0 | Backlog | Depois de arrastar um campo para o eixo, o sistema confere que o campo está mesmo no eixo |
| CP4 | \[CP4\] Atualizar o procedimento depois do fallback | Tarefa | Código | P1 | Backlog | Na execução seguinte, o script já tem a correção e roda sem o modelo |
| CP4 | \[CP4\] Gravar a trajetória de uma execução como procedimento | Tarefa | Código | P0 | Backlog | Uma execução bem-sucedida vira um arquivo de procedimento com passos legíveis |
| CP5 | \[CP5\] Criar o comparador automático de resultado contra o gabarito | Avaliação | Código | P0 | Backlog | Um script diz sim ou não para cada tarefa, sem conferir à mão |
| CP6 | \[CP6\] Criar o fluxo de confirmação do critério de pronto | App | Código | P0 | Backlog | Na primeira execução o app mostra o critério proposto e pede confirmação |
| CP3 | \[CP3\] Decidir o executor padrão | Executor | Decisão | P0 | Backlog | Escolha registrada com base na tabela, com a precisão mínima aceita definida pelo grupo |
| CP3 | \[CP3\] Rodar um VLM pequeno local | Executor | Código | P1 | Backlog | Modelo responde com o alvo a partir de um screenshot na GPU local; tempo por resposta registrado |
| FINAL | \[FINAL\] Rodar o benchmark e medir por nível | Avaliação | Medição | P0 | Backlog | Taxa de sucesso, passos e custo por nível; meta de 90% ou mais nos níveis 1 a 4 |

## Referência original substituída pelas adaptações MVP (15 cartões)
*Preservados apenas para rastreabilidade; não usar como fila paralela de execução.*

| Checkpoint | Tarefa | Área | Tipo | Prioridade | Status | Critério de pronto |
| --- | --- | --- | --- | --- | --- | --- |
| CP2 | \[CP2\] Corrigir as incompatibilidades entre os harnesses | Servidor MCP | Código | P1 | Backlog | Diferenças encontradas (formato de imagem, timeouts) listadas e resolvidas |
| F0 | \[F0\] Escolher o SO alvo e montar uma VM Windows de teste | Servidor MCP | Decisão | P0 | Backlog | VM rodando com snapshot salvo; SO alvo registrado em comentário |
| CP1 | \[CP1\] Devolver um screenshot novo após cada ação | Servidor MCP | Código | P0 | Backlog | Toda ação retorna a imagem atualizada, reduzida, em menos de 1 s |
| CP2 | \[CP2\] Conectar o servidor ao harness B (ex.: Antigravity) | Servidor MCP | Código | P0 | Backlog | Harness lista as ferramentas e executa o teste do Chrome |
| CP1 | \[CP1\] Normalizar coordenadas para DPI e múltiplos monitores | Servidor MCP | Código | P0 | Backlog | 20 cliques em posições conhecidas, em 2 monitores e escala 125%, acertam o alvo |
| CP1 | \[CP1\] Gravar o log de trajetória em JSON | Servidor MCP | Código | P1 | Backlog | Cada execução gera um arquivo com ação, parâmetros, screenshots antes e depois, tempo e resultado |
| CP2 | \[CP2\] Conectar o servidor ao harness A (ex.: Claude Code) | Servidor MCP | Código | P0 | Backlog | Harness lista as ferramentas e executa o teste do Chrome |
| CP2 | \[CP2\] Escrever as instruções de instalação do servidor | Organização | Escrita | P1 | Backlog | Alguém que não fez o código instala só com o texto, em menos de 15 min |
| CP1 | \[CP1\] Montar o loop simples do agente com planejador via API | Executor | Código | P0 | Backlog | Agente recebe um objetivo e executa ações até declarar que terminou ou bater o limite de passos |
| F0 | \[F0\] Decidir onde rodam os modelos no início | Executor | Decisão | P0 | Backlog | Escolha registrada para planejador e executor: API, local ou híbrido |
| CP2 | \[CP2\] Repetir o teste do Chrome nos dois harnesses | Avaliação | Medição | P0 | Backlog | 10 execuções em cada, com 9 ou mais de sucesso em ambos; tabela comparativa anexada |
| CP1 | \[CP1\] Criar o esqueleto do servidor MCP com as ações básicas | Servidor MCP | Código | P0 | Backlog | Servidor expõe screenshot, click, double\_click, right\_click, type, key, scroll, drag e wait, e responde a cada uma |
| F0 | \[F0\] Criar o repositório e a estrutura do servidor MCP | Servidor MCP | Código | P0 | Backlog | Repositório com README, linguagem escolhida e acesso de todo o grupo |
| CP1 | \[CP1\] Rodar o teste Edge baixa o Chrome 10 vezes | Avaliação | Medição | P0 | Backlog | Sucesso em pelo menos 9 de 10, onde sucesso = instalador baixado; passos e tempo registrados na planilha |
| CP1 | \[CP1\] Criar a planilha padrão de métricas | Avaliação | Escrita | P1 | Backlog | Modelo com execução, sucesso, passos, tempo, custo e falha observada; reutilizado nos próximos checkpoints |
