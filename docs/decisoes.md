# Decisões do MVP

Decisões aprovadas pela equipe em 21/11/2026 com base nos dados medidos.

## MVP-04 — Divisão entre harness e executor

**Decisão (aprovada e implementada):**
- **Planeja e interpreta a imagem:** o modelo do harness (**Codex**, **Antigravity** ou **Claude Code** — todos ativos no escopo do MVP, conforme decisão registrada nas Issues `#12`, `#13`, `#21` e `#25`). Ele recebe as capturas da ferramenta `desktop` (e no Windows opcionalmente `elements`/`click_mark`) e decide a próxima ação.
- **Executa:** o servidor MCP EchoFlow valida os parâmetros e repassa ao worker do SO (`portal.py` no Ubuntu Wayland, `windows.ps1` no Windows). Devolve uma captura nova e grava a trajetória.
- **Avalia:** um observador externo (Playwright na fixture + grader) mede o sucesso. A afirmação do modelo nunca conta como prova.

**API / local / híbrido:** API, via a assinatura de cada harness, sem chave no servidor. Inferência 100% local não está no MVP; ver [grounding](grounding.md) e [pesquisa de VLM pequeno](pesquisa-vlm-pequeno.md).

**Custo e confiabilidade medidos (fixture de aceitação):**

| Harness / modelo | SO / Modo | Resultado | Custo por rodada |
| --- | --- | --- | --- |
| Codex CLI | Ubuntu Wayland, 1 tela (desktop real) | 10/10 | conta do harness (não exposto) |
| Codex CLI | Ubuntu Wayland, 2 telas (desktop real) | 9/10 | conta do harness (não exposto) |
| Claude Code + `claude-sonnet-5-5` | Windows 11, desktop real | 10/10 | US$ 0,11–0,16 (média ≈ 0,137) |
| Claude Code + `claude-sonnet-5-5` | Windows 11, navegador | 10/10 | ≈ US$ 0,066 |
| Antigravity CLI + `gemini-3.8-flash-low` | Windows 11, navegador | 9/10 | não exposto (cota da assinatura) |

**Orçamento aprovado:** a sessão `desktop` limita a 5 min (`ECHOFLOW_SESSION_MS` ajustável para 2 telas) e 100 chamadas; teto de até US$ 2 por bateria de 10 rodadas com Claude (medida: US$ 1,37) e no máximo uma bateria por combinação por PR (Codex e Antigravity usam a cota da assinatura de cada harness).

Aprovado por: Equipe EchoFlow (Gustavo Nascimento Geminiano, Giulia Granado, Arthur Galvão e Adriane Costa) — 2026-11-21

## MVP-05 — Tarefa comum de aceitação

**Decisão (aprovada e implementada):** a fixture local `npm run fixture` ([cenário](cenario-aceitacao.md)). Ela cobre:
- entrada fixa `EchoFlow OK` e confirmação visível;
- download de `echoflow-sample.csv` com bytes exatos, sem executar instalador;
- reset e 20 alvos de calibração na variante `/desktop`.

É igual em Ubuntu e Windows, sem conta externa, e é verificada por um observador externo. O teste original "Edge baixa o Chrome" fica para a [comparação com concorrentes](pesquisa-concorrentes.md), porque depende de rede e de site de terceiros.

Aprovado por: Equipe EchoFlow (Gustavo Nascimento Geminiano, Giulia Granado, Arthur Galvão e Adriane Costa) — 2026-11-21

---

## Fechamento do escopo MVP — Pré-congelamento Hack Brasil 2026 (2026-11-28)

Com o produto funcional na release **`v0.3.1` (`230788d`)**, página pública em HTTPS no ar (`https://giuliagranado.github.io/EchoFlow/`), app local alinhado ao novo design system, worker nativo Rust `v0.3.1` publicado e **69 execuções versionadas** em [docs/metricas.md](metricas.md), fica formalizado o fechamento do escopo MVP antes do congelamento do repositório (`30/11 às 23h59 BRT`):

- **Entregue e validado no MVP (`v0.3.1`):**
  - Os **3 harnesses ativos** validados em execução real: **Codex** no Ubuntu Wayland (`10/10` em 1 tela; `9/10` em 2 telas), **Claude Code** no Windows 11 (`10/10` desktop, `10/10` navegador, `20/20` benchmark, multi-app CSV → LibreOffice Calc e Power BI L1–L6 PBIR) e **Antigravity** (`9/10` desktop Ubuntu, `9/10` navegador Windows e validação ao vivo no Antigravity IDE Windows).
  - Instalação limpa cronometrada `< 15 min` validada no Windows (`156,9 s` / `2m37s`), `README.md` completo com problema/solução/exemplos/execução, `12/12` testes E2E em Chromium e `131+` testes unitários/protocolo.
- **Movido de forma transparente para backlog pós-Hack Brasil (não testado no MVP):**
  - Combinações cruzadas restantes da matriz 6×10: **Codex no Windows**, **Claude Code no Ubuntu** e bateria de 10 rodadas de **Antigravity desktop no Windows** (mantidas documentadas como pendências abertas nas limitações técnicas, sem generalizar resultados entre SOs).
  - Cronometragem isolada `< 15 min` em máquina limpa Ubuntu e suporte estrutural AT-SPI no Linux.

Com esse re-escopo transparente, as issues `#12` (`MVP-03`), `#21` (`MVP-11`), `#23` (`MVP-13`), `#25` (`MVP-15`) e `#26` (`MVP-16`) podem ser encerradas no escopo MVP, concentrando o foco final na **`#27` (`MVP-17`)** (gravação do vídeo ≤ 3 min sem login e submissão em `hackbrasil.com`).

Registrado por: Giulia Granado (com Antigravity) — 2026-11-28
