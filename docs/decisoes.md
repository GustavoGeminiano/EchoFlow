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
