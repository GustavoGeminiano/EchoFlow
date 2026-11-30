# Roteiro de Demonstração e Entrega (MVP-17)

Documento de referência (`MVP-17`) atualizado para a release **`v0.3.3`**, contendo o **roteiro falado cronometrado de até 3 minutos** para o vídeo oficial do **Hack Brasil 2026** (Trilha 07 — **Logística & Automação**), o roteiro estendido ao vivo (5–7 min), o resumo de métricas auditadas, limitações transparentes e o checklist oficial de submissão.

- **Página pública HTTPS (sem instalação):** https://giuliagranado.github.io/EchoFlow/
- **Repositório (Licença MIT):** https://github.com/giuliagranado/EchoFlow
- **Release Windows nativa (`v0.3.3`):** https://github.com/giuliagranado/EchoFlow/releases/tag/v0.3.3

---

## 1. Roteiro falado cronometrado — Vídeo oficial Hack Brasil (≤ 3 minutos)

> **Regra do regulamento (Item 7.2):** máximo **3 minutos**, acessível **sem login** (YouTube não listado / Vimeo / Loom público, testar em aba anônima).

### `0:00 – 0:25` | Abertura e Problema
- **Tela:** abrir `https://giuliagranado.github.io/EchoFlow/` e deixar a execução real rodar na abertura.
- **Fala sugerida:**
  > *"Equipes de logística, operações e dados perdem horas todos os dias copiando informações entre planilhas, ERPs antigos e relatórios como o Power BI. Muitas vezes, isso só pode ser feito pela tela, porque não há API ou a equipe não tem acesso a ela. Macros comuns quebram se uma janela muda de lugar, e agentes de IA sem freio são lentos, caros e perigosos. Nós criamos o **EchoFlow**."*

### `0:25 – 1:05` | A Solução Híbrida e Segurança (DeskLens + MCP)
- **Tela:** alternar para o app local (`npm run app` na `v0.3.3`) e destacar a arquitetura híbrida e a borda azul DeskLens.
- **Fala sugerida:**
  > *"O EchoFlow é um servidor MCP open-source que conecta agentes como Antigravity, Claude Code e Codex ao desktop real no Windows e no Ubuntu Wayland. Ele é híbrido: quando o alvo é claro, age em milissegundos via código direto ou botões do sistema no nosso worker nativo em Rust — sem gastar tokens de visão. Só chama IA visual quando há dúvida ou mudança de tela. E você nunca perde o controle: o modo desktop exige permissão explícita, acende uma borda azul ao redor do monitor e para na hora com o botão Parar."*

### `1:05 – 2:10` | Demonstração Real em Ação
- **Tela:** executar uma demonstração real (no app local `v0.3.3`, na fixture `npm run acceptance:claude:desktop` / `acceptance:desktop:autonomous`, ou no simulador ao vivo da página HTTPS + corte rápido para um replay/evidência real no desktop com borda DeskLens).
- **Fala sugerida:**
  > *"Aqui vemos o EchoFlow operando na prática: ele pede consentimento, ativa a borda visual, preenche os campos, confirma a operação, baixa o arquivo e confere o resultado fora da IA via hash SHA-256. Tudo fica auditado linha a linha no `desktop.jsonl` e validado em um `report.json` independente."*

### `2:10 – 2:45` | Provas Auditadas e Impacto em Logística & Automação
- **Tela:** mostrar no site o erro e a correção na execução do Calc, a tabela com os 5 totais e as 69 execuções. Não mostrar os números do painel do Power BI ([limites](evidence/powerbi-claude-windows/README.md#limites)).
- **Fala sugerida:**
  > *"Não é protótipo de tela: temos **69 execuções reais versionadas**, com **65 sucessos** e as **4 falhas mantidas no repositório**. No teste principal, com uma tela, foram **10 de 10** no Windows com Claude Code e **10 de 10** no Ubuntu com Codex. No Ubuntu com Antigravity, foram **9 de 10**. Nesta execução, o agente levou um CSV para o LibreOffice Calc, errou, corrigiu e acertou os **5 totais**, conferidos fora da IA. Nas 8 operações medidas, nosso worker em Rust foi de **1,2 a 25 vezes** mais rápido que o PowerShell."*

### `2:45 – 3:00` | Encerramento e Chamada
- **Tela:** voltar para `https://giuliagranado.github.io/EchoFlow/` + URL `github.com/giuliagranado/EchoFlow`.
- **Fala sugerida:**
  > *"O EchoFlow é 100% gratuito sob licença MIT, levou menos de 3 minutos para instalar no nosso teste em Windows, e você pode testar a simulação agora no nosso link público. Obrigado!"*

---

## 2. Roteiro da demonstração ao vivo estendida (5–7 minutos — Final presencial)

1. **0:00 – 1:00 | Problema e Arquitetura MCP (`v0.3.3`):** divisão Harness (modelo visual) ↔ Servidor MCP EchoFlow (`src/server.ts`, `src/desktop.ts`, `src/profiles.ts`) ↔ Backends nativos (`native/win-worker/` Rust DXGI/UIA3 + `windows.ps1` fallback; `scripts/desktop/portal.py` Ubuntu Wayland).
2. **1:00 – 2:00 | Testes e Métricas:** rodar `npm test` / `npm run test:browser` (`14/14`) e mostrar [docs/metricas.md](metricas.md) (`69` execuções versionadas).
3. **2:00 – 5:00 | Execução autônoma ao vivo:**
   ```sh
   # Ubuntu — 1 tela ou 2 telas:
   ECHOFLOW_DESKTOP=1 npm run acceptance:desktop:autonomous
   ECHOFLOW_DUAL_MONITOR=1 npm run acceptance:desktop:autonomous

   # Windows 11 — Claude Code ou App local v0.3.3:
   npm.cmd run acceptance:claude:desktop
   npm.cmd run app
   ```
4. **5:00 – 6:30 | Auditoria independente (`report.json` + `desktop.jsonl`):** exibir `success: true`, `onlyDesktopTools: true` e SHA-256 exato.
5. **Plano B:** em caso de oscilação de rede/API ao vivo, abrir o vídeo de reserva offline e as evidências versionadas em [evidências de 2 telas](evidence/codex-dual-monitor-repeatability-ubuntu/README.md).

---

## 3. Métricas auditadas (`v0.3.3`)

Resumo consolidado a partir de `npm run metrics` ([docs/metricas.md](metricas.md)):

| Bateria / Evidência | Plataforma / Harness | Resultado | Latência média MCP pós-`open` | Observações |
| --- | --- | --- | ---: | --- |
| Suíte guiada `1x` e `1.25x` | Ubuntu Wayland (`HDMI-1`) | **20/20 alvos** em ambas | `253–261 ms` | 40/40 ações < 1 s |
| Multi-monitor (`HDMI-1` + `DP-1`) | Ubuntu Wayland | **20/20 alvos/tela** + arraste | `~250 ms` | Bloqueio pós-`stop` validado ([evidências](evidence/ubuntu-multimonitor/README.md)) |
| Repetibilidade autônoma — 1 tela | Ubuntu Wayland + Codex CLI | **10/10 sucessos** | `234–266 ms` | [detalhes](evidence/codex-desktop-repeatability-ubuntu/README.md) |
| Repetibilidade autônoma — 2 telas | Ubuntu Wayland + Codex CLI | **9/10 sucessos** | `207–352 ms` | Tentativa 10 falha preservada ([detalhes](evidence/codex-dual-monitor-repeatability-ubuntu/README.md)) |
| Repetibilidade autônoma — 1 tela | Ubuntu Wayland + Antigravity CLI | **9/10 sucessos** | `247–269 ms` | Tentativa 5 falha preservada |
| Repetibilidade autônoma desktop | Windows 11 + Claude Code | **10/10 sucessos** | `298–311 ms` | Custo total US\$ 1,37 |
| Navegador isolado | Windows 11 + Claude / Antigravity | **10/10** / **9/10** | `90–123 ms` | `playwright-browser` |

**Provas complementares integradas:** benchmark de 20 tarefas desktop **20/20** ([benchmark.md](benchmark.md)), multi-app CSV → LibreOffice Calc (`48` registros, `5/5` totais, [multiapp.md](multiapp.md)), estrutura de relatório no Power BI **L1–L6** (PBIR, **6/6**, sem conferir valores, [powerbi-benchmark.md](powerbi-benchmark.md)), replay resiliente v3 com crop `128 px` (**10/10**, [evidência](evidence/task-replay-desktop-windows)), grounding local `LFM3-VL-2B` **50/50** no conjunto sintético fácil, **52/60** no difícil e, em telas reais, **26/40** no Calc e **8/40** no Power BI ([grounding.md](grounding.md)) e worker nativo Rust `v0.3.3` validado com `SHA-256` (`1,2–25×` mais rápido que PowerShell).

---

## 4. Limitações conhecidas e transparência técnica

1. **Escopo MVP formalizado ([docs/decisoes.md](decisoes.md)):** todos os 3 harnesses (**Codex**, **Claude Code** e **Antigravity**) estão validados em execução real; as 3 combinações cruzadas restantes da matriz 6×10 (**Codex + Windows**, **Claude Code + Ubuntu** e bateria 10× **Antigravity desktop + Windows**) foram formalmente movidas para backlog pós-Hack Brasil.
2. **Acessibilidade no Linux:** UI Automation (`elements`/`marks`/`click_mark`) está disponível no Windows (Rust UIA3 / PowerShell); no Ubuntu Wayland o controle usa visão computacional (evolução futura: AT-SPI).
3. **Power BI:** o `6/6` confirma a estrutura do `.pbix`, mas não os valores. Na execução registrada, eles saíram 100 vezes maiores por causa do separador decimal ([detalhes](evidence/powerbi-claude-windows/README.md#limites)).
4. **Limites de ambiente:** GDI `CopyFromScreen` / `BitBlt` exige sessão interativa de usuário no Windows; janelas elevadas (UAC) ficam fora de escopo por segurança; escala mista física entre 2 telas no Ubuntu segue registrada como limitação conhecida.

---

## 5. Checklist oficial de entrega — Hack Brasil 2026

Baseado no **[Regulamento · Hack Brasil 2026](https://hackbrasil.com/regulamento)** (horários em Brasília UTC-3):

### Cronograma e regra crítica de congelamento
- **Prazo de submissão online:** **30/11/2026 às 23h59** em `hackbrasil.com`.
- **⚠️ CONGELAMENTO DO REPOSITÓRIO (Item 8.4):** entre **30/11 às 23h59** e a **final presencial (12/12 em São Paulo)**, **NÃO fazer nenhum commit** no repositório `giuliagranado/EchoFlow` (risco de desclassificação). Manter o repositório público até pelo menos `15/12/2026`.
- **Pós-submissão:** finalistas em **02/12** → confirmação até **04/12 às 23h59** → final presencial em **12/12 (São Paulo)**.

### Status dos itens obrigatórios (Item 7.2)
- [x] **Time elegível (Item 4.1):** 4 integrantes (Adriane da Costa, Arthur Galvão, Giulia Granado e Gustavo Geminiano).
- [x] **Repositório público + licença MIT + README completo:** `https://github.com/giuliagranado/EchoFlow` (`v0.3.3`).
- [x] **Dados sintéticos nas demos (Item 6.9):** `artifacts/` ignorado no Git, sem dados pessoais reais.
- [x] **Trilha definida (Item 5):** **Trilha 07 — Logística & Automação**.
- [x] **Link público da demo em HTTPS funcionando sem instalação (Itens 7.2 e 7.4):** `https://giuliagranado.github.io/EchoFlow/` (`HTTP 200`, `https_enforced: true`).
- [x] **Roteiro falado de ≤ 3 minutos pronto:** Seção 1 acima.
- [ ] **Vídeo de até 3 minutos sem login (Item 7.2):** gravar seguindo a Seção 1 e testar o link em aba anônima.
- [ ] **Submissão final + aceite do regulamento** no painel `hackbrasil.com` até **30/11 às 23h59**.
