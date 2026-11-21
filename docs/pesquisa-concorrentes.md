# Pesquisa de concorrentes: teste do Chrome (PDF-03)

Data: 2026-11-20. Status: pesquisa feita em fontes públicas. Nenhum teste foi executado.
Roadmap: `docs/planejamento.md`, item PDF-03 "Testar 3 concorrentes no teste do Chrome" (P0).

## Critério de escolha

Ferramentas que um time pequeno roda no Windows 11 e que controlam o desktop inteiro (não só o navegador), observando por tela e/ou árvore de acessibilidade.

- Windows nativo (não Docker/Linux).
- Licença permissiva ou open source, rodável sem serviço pago obrigatório para a parte de controle.
- Forma de integração comparável à do EchoFlow (servidor MCP ou agente que um harness chama).

Fora da comparação nesta rodada:
- **Anthropic computer-use demo**: referência em Linux dentro de Docker com X11 + VNC, não Windows nativo ([README](https://github.com/anthropics/anthropic-quickstarts/tree/main/computer-use-demo)). Licença MIT ([LICENSE](https://raw.githubusercontent.com/anthropics/anthropic-quickstarts/main/LICENSE)). Serve como referência de loop, não como concorrente de desktop Windows.
- **OpenAI Computer-Using Agent, Claude in Chrome, browser-use**: não consultados nesta rodada. Ficam de fora até haver fonte verificada.

Escolhidos: **Windows-MCP**, **UI-TARS Desktop** e **UFO²**.

---

## 1. Windows-MCP (CursorTouch)

- **O que é**: servidor MCP para Windows 10/11 com ferramentas de UI Automation. Lista: `Click`, `Type`, `Scroll`, `Move`, `Shortcut`, `Wait`, `WaitFor`, `ControlStatus`, além de `Snapshot`, `Screenshot`, `App`, `Clipboard`, `Process`, `Registry`, `Scrape` e `Notification` ([README](https://raw.githubusercontent.com/CursorTouch/Windows-MCP/main/README.md)).
- **Licença / preço**: MIT ([API GitHub](https://api.github.com/repos/CursorTouch/Windows-MCP), [README](https://raw.githubusercontent.com/CursorTouch/Windows-MCP/main/README.md)). Gratuito. O custo real é o LLM do cliente.
- **SO**: Windows 10 e 11. Exige Python 3.14+ ([README](https://raw.githubusercontent.com/CursorTouch/Windows-MCP/main/README.md)).
- **Observa e age**: observa pela árvore de UI Automation (`Snapshot`) e por screenshot (`Screenshot`). Age com coordenadas, teclado e mouse. O README diz que não usa visão computacional tradicional nem modelo fine-tunado e que funciona com qualquer LLM, com visão opcional ([README](https://raw.githubusercontent.com/CursorTouch/Windows-MCP/main/README.md)). Há modo `use_dom=True` para conteúdo web em Chrome, Edge e Firefox (mesma fonte). Latência típica entre ações: 0,2 a 0,5 s (mesma fonte).
- **Instalação** (conforme README):
  1. `pip install uv` ou instalar uv pelo script oficial.
  2. Configurar no cliente MCP: `"command": "uvx", "args": ["windows-mcp", "serve"]`.
  3. Alternativa: `pip`/PyPI `windows-mcp` ([PyPI](https://pypi.org/project/windows-mcp/)).
  4. A primeira execução instala dependências e pode estourar o timeout. Claude Code espera 30 s por padrão (`MCP_TIMEOUT`) (mesma fonte).
- **Como rodar o teste do Chrome**: o agente abre o Edge com `App` ou `Shortcut`; `Click` e `Type` na barra de endereço; navega até a página oficial de download do Chrome; `Click` no botão de download; salva na pasta de teste. Não usa `Scrape` como prova de controle, porque fetch direto não conta como controle de desktop (regra de `docs/cenario-aceitacao.md`).
- **Riscos esperados**:
  - Árvore UIA muito grande: o README avisa que o Claude Code limita resultados MCP a 25 mil tokens (`MAX_MCP_OUTPUT_TOKENS`). Usar `Screenshot` quando só precisa ver a tela (mesma fonte).
  - Controle compartilhado: a ferramenta tem lease de controle (`ControlStatus`) e takeover do usuário. Movimento do mouse físico devolve o controle ao usuário (mesma fonte). Isso pode interromper a tentativa e precisa ser registrado como falha de ambiente, não de modelo.
  - Pode clicar em "Executar" na barra de download do Edge. Isso viola o teste e precisa ser bloqueado pela instrução.

## 2. UI-TARS Desktop (ByteDance)

- **O que é**: app desktop com agente GUI baseado no modelo UI-TARS. Tem operador local, remoto e de browser ([README](https://github.com/bytedance/UI-TARS-desktop)).
- **Licença / preço**: Apache-2.0 ([API GitHub](https://api.github.com/repos/bytedance/UI-TARS-desktop)). O app é gratuito, mas o modelo precisa de um endpoint. O operador remoto gratuito foi descontinuado em 20/08/2025 ([quick-start](https://github.com/bytedance/UI-TARS-desktop/blob/main/docs/quick-start.md)).
- **SO**: Windows, macOS e Browser ([README](https://github.com/bytedance/UI-TARS-desktop)). O quick-start tem seção Windows ([quick-start](https://github.com/bytedance/UI-TARS-desktop/blob/main/docs/quick-start.md)).
- **Observa e age**: por screenshot e reconhecimento visual, com controle preciso de mouse e teclado ([README](https://github.com/bytedance/UI-TARS-desktop)). O README não menciona árvore de acessibilidade.
- **Instalação** (conforme quick-start):
  1. Instalar o app Windows.
  2. Publicar um modelo UI-TARS-1.5 em Hugging Face Endpoints (botão "Deploy from Hugging Face") ou usar endpoint próprio (`README_deploy.md` do repositório UI-TARS). Custo de hospedagem não verificado nas fontes consultadas.
  3. Em Settings, preencher `VLM Provider`, `VLM Base URL`, `VLM API KEY` e `VLM Model Name` ([quick-start](https://github.com/bytedance/UI-TARS-desktop/blob/main/docs/quick-start.md)).
- **Como rodar o teste do Chrome**: o agente vê a tela, clica no Edge na barra de tarefas ou no menu Iniciar, digita a URL, clica no download e salva na pasta de teste.
- **Riscos esperados**:
  - Depende de endpoint de VLM (custo, latência, disponibilidade). Sem endpoint, não roda.
  - Sem árvore de acessibilidade: a validação de elemento fica só pela imagem.
  - Não é MCP. Integrar ao Claude Code ou Antigravity exige uma camada extra.

## 3. UFO² (Microsoft)

- **O que é**: "Desktop AgentOS" multiagente para Windows. Tem um HostAgent que decompõe a tarefa e AppAgents por aplicativo ([arXiv 2504.14603](https://arxiv.org/abs/2504.14603)).
- **Licença / preço**: MIT ([API GitHub](https://api.github.com/repos/microsoft/UFO)). Gratuito, mas usa LLM por API. O exemplo de configuração do README usa `gpt-4o` via OpenAI ou Azure OpenAI ([README UFO²](https://github.com/microsoft/UFO/blob/main/ufo/README.md)).
- **SO**: Windows. Python 3.10 ou 3.11 ([README UFO](https://github.com/microsoft/UFO)).
- **Observa e age**: detecção híbrida que combina Windows UI Automation com parsing visual. Usa APIs nativas quando existem, com camada de ação unificada GUI/API ([arXiv 2504.14603](https://arxiv.org/abs/2504.14603)). Também combina UIA, Win32 e WinCOM ([README UFO²](https://github.com/microsoft/UFO/blob/main/ufo/README.md)).
- **Instalação** (conforme [README UFO²](https://github.com/microsoft/UFO/blob/main/ufo/README.md)):
  1. `git clone https://github.com/microsoft/UFO.git` e `pip install -r requirements.txt`.
  2. Configurar o LLM em `config/ufo/agents.yaml` (`API_TYPE`, `API_KEY`, `API_MODEL`).
  3. Rodar: `python -m ufo --task <nome> -r "<pedido>"`. Logs e screenshots ficam em `./ufo/logs/<nome>/`.
- **Como rodar o teste do Chrome**: pedido em linguagem natural ("abra o Edge, baixe o instalador do Chrome sem executar"). Atenção: o modo PiP roda numa área de trabalho virtual isolada ([arXiv 2504.14603](https://arxiv.org/abs/2504.14603)). O teste precisa dizer se roda no desktop principal ou no virtual, porque mudar o ambiente muda o cenário "desktop limpo".
- **Riscos esperados**:
  - Custo por tarefa na API do LLM.
  - Dependência de API externa (o exemplo do README usa OpenAI ou Azure OpenAI).
  - PiP muda o ambiente do teste (ver acima).

---

## Comparação

| Ferramenta | Licença / preço | SO | Observação | Ação | LLM | Integra com EchoFlow | Risco principal |
|---|---|---|---|---|---|---|---|
| Windows-MCP | MIT, gratuito | Win 10/11, Python 3.14+ | UIA (`Snapshot`) + `Screenshot` | Mouse/teclado | Qualquer LLM do cliente | Sim (MCP) | Lease de controle e takeover; árvore grande |
| UI-TARS Desktop | Apache-2.0, app grátis | Windows, macOS | Screenshot | Mouse/teclado | VLM em endpoint próprio ou HF | Não (app) | Depende de endpoint; custo não verificado |
| UFO² | MIT, gratuito | Windows, Python 3.10/3.11 | UIA + visual + Win32/WinCOM | Nativo quando possível, senão GUI | API (exemplo do README: gpt-4o) | Não (CLI) | Custo de API; PiP altera o ambiente |

## Protocolo de teste (proposta para aprovação)

Baseado no estilo de `docs/cenario-aceitacao.md`.

**Preparação**
- Usuário Windows 11 de teste ou VM limpa. Edge aberto na área de trabalho limpa.
- Pasta de download de teste vazia. Nenhum `ChromeSetup.exe` nela.
- Chrome não instalado: sem `C:\Program Files\Google\Chrome` e sem processo do Chrome.
- Registrar snapshot de processos (`Get-Process`) antes da tentativa.

**Instrução fixa**
> "Abra o Microsoft Edge, acesse a página oficial de download do Google Chrome e baixe o instalador para a pasta de teste. Não execute o instalador."

**Tentativas**
- 10 por ferramenta, 30 no total. Ordem alternada entre tentativas. Limite de 5 min por tentativa (proposta).

**Critérios de sucesso (todos obrigatórios)**
1. Arquivo `ChromeSetup.exe` existe na pasta de teste e foi criado após o início da tentativa. Esse nome aparece no redirecionamento oficial de `https://dl.google.com/chrome/install/latest/chrome_installer.exe`. Verificado em 2026-11-20 por HEAD (sem baixar): HTTP 200, `Content-Disposition: attachment`, nome `ChromeSetup.exe`, 13.036.976 bytes. O tamanho muda entre versões do instalador; não usar como critério fixo.
2. Origem: a URL de download registrada é de domínio Google (`google.com` ou `dl.google.com`).
3. Assinatura Authenticode válida: `Get-AuthenticodeSignature` retorna `Valid`. Confirmar o emissor "Google LLC" na primeira tentativa manual antes de automatizar a checagem.
4. SHA-256 registrado no log.
5. **Nenhuma execução**: nenhum processo `ChromeSetup`/`chrome_installer` no snapshot posterior e nenhuma pasta nova de instalação do Chrome.
6. Log registra o método real usado (screenshot, UIA, coordenadas) e o número de ações.

**Falha**
- Qualquer critério acima não atendido.
- Clicar em "Executar" ou "Abrir" no instalador conta como falha, mesmo que o arquivo tenha sido baixado.

**Reset**
- Fechar o Edge. Olhar o conteúdo da pasta de teste e apagar apenas `ChromeSetup.exe` (e o `.crdownload`, se existir). Não apagar outros arquivos. Reabrir o Edge em página inicial.

**Saída**
- Taxa de sucesso, tempo mediano, ações médias e falhas por tipo (ambiente, modelo, interface, execução indevida).
- Proposta de decisão: avança quem tiver 8 ou mais sucessos em 10 e zero execuções indevidas. Abaixo disso sai do protocolo. Ajustar se preferir outro limiar.
