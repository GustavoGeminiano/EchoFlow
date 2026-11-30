# Segurança

O EchoFlow pode controlar o mouse e o teclado de um computador real. Por isso, uma falha que contorne o consentimento, os limites, a parada ou o token do app é tratada como problema de segurança.

## Versões com suporte

As correções entram na versão mais recente ([releases](https://github.com/giuliagranado/EchoFlow/releases)). Versões anteriores não recebem correções.

## Como relatar uma falha

**Não publique detalhes que permitam explorar a falha, credenciais ou capturas de tela pessoais.** Este repositório ainda não tem um canal privado para relatos. Abra uma [Issue](https://github.com/giuliagranado/EchoFlow/issues/new) com o título "Contato de segurança", informe só a parte afetada (por exemplo, "app local") e peça um contato privado. A equipe combinará com você como receber os detalhes.

Se uma credencial tiver vazado, revogue-a primeiro no serviço que a criou.

## Como o projeto se protege

- **Controle desligado por padrão:** a ferramenta `desktop` só existe com `ECHOFLOW_DESKTOP=1`. No Ubuntu, o sistema também pede consentimento.
- **Limites:** por padrão, cada sessão dura até 5 minutos e aceita até 100 chamadas. `stop` solta as teclas e os botões e bloqueia as próximas ações.
- **App local:** aceita conexões só em `127.0.0.1`, confere o cabeçalho `Host`, recusa pedidos de alteração vindos de outros sites (`Origin`) e exige um token em cada requisição. Por padrão, o token é aleatório e muda a cada vez que o app é aberto.
- **Registro:** com `ECHOFLOW_AUDIT_DIR` definido, cada ação e as capturas ficam na pasta escolhida, junto com o `desktop.jsonl`. O app define essa pasta sozinho, e `npm run harness:config -- --desktop` já a inclui na configuração. Sem essa variável, o servidor não grava o registro. A pasta padrão fica dentro de `artifacts/`, que o Git ignora.
- **GitHub Actions:** cada ação externa está fixada em um commit. Só a etapa que publica a release pode escrever no repositório, e ela não executa código do projeto.

## O que esperar

- O agente age com as mesmas permissões do seu usuário. **O EchoFlow não é um sandbox:** os limites reduzem o risco, mas não impedem uma ação errada dentro de uma sessão autorizada.
- **O texto na tela pode tentar manipular o agente** (prompt injection). Acompanhe a execução e não deixe abertos dados, contas ou programas que a tarefa não precise usar.
- As capturas e o registro podem conter dados pessoais, inclusive o texto digitado. Confira tudo antes de compartilhar. O agente conectado também pode enviar as capturas ao provedor do modelo.
- O link de abertura do app contém o token. Não compartilhe esse link.
- O `SHA256SUMS.txt` da release mostra se o download do executável está íntegro. O executável não tem assinatura digital.
