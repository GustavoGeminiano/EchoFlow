# Roteiro de Demonstração e Entrega (MVP-17)

Documento de referência (`MVP-17`) para a apresentação técnica do **EchoFlow**, incluindo roteiro ao vivo (5–7 minutos), checklist de gravação do vídeo de reserva, resumo das métricas reais auditadas e transparência de limitações conhecidas.

---

## 1. Escolha de cenário e ambiente principal para demonstração

- **Ambiente principal (Ubuntu Wayland):** **Ubuntu 26.04 LTS (GNOME 50.1 / Wayland)** com `xdg-desktop-portal` + PipeWire, Node.js `v20.18.0`, usando **Codex CLI (`codex exec`)** e a fixture local `EchoFlow` (`http://127.0.0.1:<porta>/desktop`).
- **Ambiente alternativo validado (Windows 11):** **Windows 11 (`win32-user32` + UI Automation `elements`/`marks`/`click_mark`)** com **Claude Code** (10/10 desktop e benchmark 20/20) ou **Antigravity CLI** (9/10 navegador; desktop real pendente). Veja [windows-desktop.md](windows-desktop.md) e [windows-uia.md](windows-uia.md).
- **Cenário ao vivo:** Execução autônoma em **2 monitores físicos** (`HDMI-1` `1440×900` e `DP-1` `1360×768`) ou **1 monitor** (alternativa rápida caso o tempo de apresentação seja curto), na qual o modelo controla o desktop real exclusivamente via ferramenta MCP `desktop` (sem acesso a shell, arquivos ou DOM):
  1. Solicita consentimento explícito ao usuário (`action="open"`) — demonstrando **segurança e controle humano**.
  2. Em cada tela separadamente: foca o campo, digita `EchoFlow OK`, confirma, baixa `echoflow-sample.csv` (ou `sample-0.csv` / `sample-1.csv`) e reseta o formulário.
  3. Encerra a sessão (`action="stop"`), liberando imediatamente o controle e gravando auditoria completa (`desktop.jsonl`, capturas numeradas e `report.json`).

---

## 2. Roteiro da demonstração ao vivo (5–7 minutos)

### Minuto 0:00 – 1:00 | Problema e Arquitetura MCP
- Apresentar a divisão **Harness (modelo visual) ↔ Servidor MCP EchoFlow (`src/server.ts`, `src/desktop.ts`) ↔ Backends nativos (`portal.py` / `windows.ps1`)**.
- Destacar o princípio de segurança:
  - Opt-in explícito (`ECHOFLOW_DESKTOP=1`); sem ele apenas `diagnostics` fica disponível.
  - No Wayland, consentimento obrigatório via portal do sistema (`RemoteDesktop` + `ScreenCast`), limites de sessão (5 min / 100 chamadas / 55 s por ação) e botão/comando imediato `stop`.

### Minuto 1:00 – 2:00 | Verificação rápida e métricas
- Mostrar no terminal que os testes automatizados passam e as métricas vêm de logs auditados:
  ```sh
  npm test
  npm run metrics
  ```
- Mostrar rapidamente [docs/metricas.md](metricas.md): **59 execuções versionadas** (**56 sucessos** e **3 falhas preservadas**) em `docs/evidence/`, incluindo **10/10** (1 tela) e **9/10** (2 telas) no Ubuntu com Codex, e no Windows 11 **10/10** (desktop) e **10/10** (navegador) com Claude Code além de **9/10** (navegador) com Antigravity CLI.

### Minuto 2:00 – 5:00 | Execução autônoma ao vivo no desktop
- Disparar o runner autônomo (escolher **1 tela** se precisar concluir em <90 s, ou **2 telas** se houver folga de tempo):
  ```sh
  # Opção A — 1 tela (~60–90 s com consentimento):
  npm run acceptance:desktop:autonomous

  # Opção B — 2 telas (~90–140 s com consentimento):
  ECHOFLOW_DUAL_MONITOR=1 npm run acceptance:desktop:autonomous
  ```
- Quando surgir o diálogo do Ubuntu: selecionar a(s) tela(s), marcar **Permitir interação remota**, clicar em **Compartilhar** e **soltar mouse e teclado**.
- Comentar ao vivo os eventos exibidos no terminal (`open`, `click`, `type`, `select_monitor`, `stop`) enquanto a fixture muda na tela.

### Minuto 5:00 – 6:30 | Prova independente e auditoria (`report.json` + `desktop.jsonl`)
- Mostrar a saída final do avaliador externo (`scripts/grade-desktop-autonomous.mjs` / `scripts/grade-dual-desktop-autonomous.mjs`):
  - `success: true`, `onlyDesktopTools: true` (nenhum shell/DOM),
  - confirmação `SUCESSO: EchoFlow OK`, download com hash SHA-256 exato (`id,name\n1,EchoFlow\n`), reset observado e janelas mantidas em seus monitores.

### Plano B em caso de falha ou lentidão ao vivo
- Se o diálogo expirar (45 s) ou a rede/API do modelo oscilar, **não improvisar cliques manuais na fixture**: acionar o vídeo de reserva pré-gravado e exibir o `report.json` e `desktop.jsonl` versionados em [evidências de 2 telas](evidence/codex-dual-monitor-repeatability-ubuntu/README.md).

---

## 3. Checklist do vídeo de reserva (pré-gravado)

Antes do evento, gravar um vídeo de backup sem cortes enganosos seguindo todos os itens abaixo:
- [ ] **Privacidade limpa:** fechar abas pessoais, mensageiros e notificações (`Não perturbe` ativado no GNOME); mostrar apenas terminal + janelas da fixture EchoFlow.
- [ ] **Resolução legível:** gravar em `1440×900` (ou `1920×1080` / `1080p`), fonte do terminal ≥ 14 pt para leitura dos logs MCP.
- [ ] **Sequência completa sem edição de resultado:**
  1. Mostrar `git status` limpo e `npm test` passando.
  2. Iniciar `ECHOFLOW_DUAL_MONITOR=1 npm run acceptance:desktop:autonomous` (ou monitor único).
  3. Capturar o diálogo de consentimento do Ubuntu sendo aceito pelo operador e as mãos fora do mouse/teclado.
  4. Mostrar a execução completa nas duas janelas (`EchoFlow OK`, download CSV, `Reiniciar`) até `stop`.
  5. Abrir o `report.json` final exibindo `success: true` e todos os critérios `true`.
- [ ] **Reprodução offline testada:** conferir áudio/vídeo em reprodutor local sem depender de internet no momento da apresentação.

---

## 4. Métricas esperadas e evidências auditadas

Resumo consolidado a partir de `npm run metrics` ([docs/metricas.md](metricas.md)):

| Bateria / Evidência | Plataforma / Harness | Resultado | Latência média MCP pós-`open` | Observações registradas |
| --- | --- | --- | ---: | --- |
| Suíte guiada `1x` e `1.25x` (`desktop-acceptance`) | Ubuntu Wayland (`HDMI-1`) | **20/20 alvos** em ambas | `253 ms` (`1x`) / `261 ms` (`1.25x`) | 40/40 ações pós-`open` < 1 s; escala `1.25` restaurada ao fim |
| Suíte guiada multi-monitor (`desktop-multimonitor-acceptance`) | Ubuntu Wayland (`HDMI-1` + `DP-1`) | **20/20 alvos por tela** + arraste entre telas | `~250 ms` | Bloqueio pós-`stop` validado ([evidências](evidence/ubuntu-multimonitor/README.md)) |
| Repetibilidade autônoma — 1 tela | Ubuntu Wayland + Codex CLI | **10/10 sucessos** | `234–266 ms` | Meta ≥ 9/10 atingida ([detalhes](evidence/codex-desktop-repeatability-ubuntu/README.md)) |
| Repetibilidade autônoma — 2 telas | Ubuntu Wayland + Codex CLI | **9/10 sucessos** | `207–352 ms` | Tentativa 10 falhou por `HDMI-1` encoberta (preservada); 158 MCP OK / 11 erros ([detalhes](evidence/codex-dual-monitor-repeatability-ubuntu/README.md)) |
| Fluxo navegador (`playwright-browser`) | Ubuntu + Codex (`app-server` e `exec`) | Aprovado | `137–253 ms` | Bloqueio pré-`auth` preservado separado ([evidência](codex-autonomous.md)) |
| Suíte guiada Windows 11 (`100%` e `150%`, 2 telas) | Windows 11 (`win32-user32`) | **20/20 alvos por tela** | `299–300 ms` | Captura física `per-monitor-v2` em monitor 0 (1x) e monitor 1 (1,5x) |
| Repetibilidade autônoma desktop Windows 11 | Windows 11 + Claude Code (`claude-sonnet-5-5`) | **10/10 sucessos** | `298–311 ms` | Custo total US\$ 1,37 (10 rodadas independentes via `win32-user32`) |
| Repetibilidade navegador isolado Windows 11 | Windows 11 + Claude Code (`claude-sonnet-5-5`) | **10/10 sucessos** | `107–123 ms` | Custo total US$ 0,66 (`playwright-browser`) |
| Repetibilidade navegador isolado Windows 11 | Windows 11 + Antigravity CLI (`gemini-3.8-flash-low`) | **9/10 sucessos** | `90–112 ms` | Tentativa 8 falha preservada; meta ≥ 9/10 atingida |

Provas complementares integradas no Windows 11 ([PR #31](https://github.com/giuliagranado/EchoFlow/pull/31)/[#32](https://github.com/giuliagranado/EchoFlow/pull/32) e [PR #34](https://github.com/giuliagranado/EchoFlow/pull/34)): benchmark de 20 tarefas desktop **20/20** ([benchmark.md](benchmark.md)), multi-app CSV → LibreOffice Calc com 48 ações e 5 totais conferidos ([multiapp.md](multiapp.md)), Power BI **L1–L6** com verificador PBIR (**6/6** cumulativo, 13/13 checks PBIR, [powerbi-benchmark.md](powerbi-benchmark.md)), replay v3 com precondição de crop 128 px (**10/10**, zero cliques na tela errada, [evidência](evidence/task-replay-desktop-windows)) e grounding local via Ollama `LFM3-VL-2B` **50/50** em `0,73 s/item` + conjunto `grounding-hard` de 60 itens e avaliação ao vivo **25/25** ([grounding.md](grounding.md)).

---

## 5. Limitações conhecidas e transparência técnica

1. **Matriz de aceitação em andamento (`MVP-15`):** duas combinações desktop atingiram ≥ 9/10 (**Codex + Ubuntu** 10/10 em 1 tela e 9/10 em 2 telas; **Claude Code + Windows 11** 10/10) e **Antigravity + Windows** atingiu 9/10 no navegador; seguem pendentes Antigravity desktop (Windows e Ubuntu), Claude Code desktop (Ubuntu) e execução física do Codex no Windows (Codex mantido ativo no escopo do MVP, não legado).
2. **Validação física no Windows em duas máquinas:** além das baterias no Windows 11 (Arthur Galvão), a máquina Windows de Giulia Granado (`win32 x64`, Node `v24.18.0`) validou `npm test` (`86/86`), `npm run test:browser` (`9/9`) e captura/UIA ao vivo (`test/windows-worker.test.mjs`, `2/2` em PowerShell interativo); GDI `CopyFromScreen` exige sessão de usuário interativa (falha em sandboxes isolados) e UAC elevado segue fora de escopo.
3. **Pendências técnicas preservadas:** escala mista física em 2 telas no Ubuntu e AT-SPI no Ubuntu (UIA `elements`/`marks`/`click_mark` é exclusivo do Windows). Power BI L4–L6 foi posteriormente concluído e validado no Windows 11 ([PR #34](https://github.com/giuliagranado/EchoFlow/pull/34)).
4. **Escopo controlado pela fixture:** janelas encobertas no Ubuntu não são trazidas à frente automaticamente; no Windows há suporte auxiliar via `scripts/desktop/win-raise.ps1 -Once`.
5. **Governança e revisão:** revisão independente do PR #31/#32 registrada por Giulia Granado (Issues `#10`, `#11`, `#14`, `#15`, `#17`–`#20` em `status:revisao`); faltam aprovação formal da equipe em [decisoes.md](decisoes.md) (`MVP-04`/`MVP-05`), gravação do vídeo de reserva e fechamento formal das sprints.
