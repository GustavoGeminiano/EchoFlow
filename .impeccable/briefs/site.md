# Surface brief: site/ (public landing page)

Scope: `site/` (GitHub Pages). Mode: Persuade.
Audience: hackathon judges, the course professor, developers evaluating EchoFlow. Job: understand that EchoFlow lets agents operate a real desktop with cheap routing, human control and an audit trail; believe it from real runs; install it.
Proof/content: docs/metricas.md (69 runs, 65 ok, 4 failures kept), Rust vs PowerShell medians (docs/windows-desktop.md), scenario results and install commands from README. Never invent numbers.
Constraints (user, 2026-11-28): minimalist, dark mode, professional, blue as the only highlight colour; the previous iridescent glass version was judged "slop" by the team.
Scene: projected in a dim lecture room and read by developers at night next to their editor, so dark is the scene's answer, not a category default.

## Direction contract

THESIS: The page is a transit map of one agent session: every action is a station, the router switches tracks between code, uia and vision, and only the route actually taken is drawn in blue. It refuses the glowing dark hero over a grid of feature cards.

OWN-WORLD: Standards-manual discipline on near-black ink (#0B0D11), bone text (#E9EBEF), graphite rules and idle tracks, one signal blue (#3D7BFF) for the travelled route, focus, links and the primary action; red only for stop and failed runs. Archivo set like a signage manual, JetBrains Mono only for logs, commands and measurements. 1px rules, 6px radii, round station nodes (hollow idle, filled travelled). No glass, glow, gradients or card grids.

STORY: The visitor runs one session and watches it route (uia, one ambiguous step escalated to vision, a code-side SHA-256 check), sees the human can stop it instantly, checks 69 real runs including the failures, then copies the install commands.

FIRST VIEWPORT: Left 5/12: wordmark in the bar, headline (two to three lines, ~64px), one sentence, primary "Executar a sessão" plus "Instalar". Right 7/12: the route map at full width of its column: three parallel tracks labelled code / uia / vision, eight stations from open to report.json, 45-degree track changes, a live readout and counters (calls/100, time/5:00) beneath, Stop beside Run. A 2px blue frame around the viewport only while the agent runs.

FORM: Vignelli-style transit diagram / signage standards manual on dark; position 1 of my list (alternate considered: flight-recorder incident report). seed: none (pinned) — "quero algo minimalista, dark mode e atual nivel profissional", "mantenha paleta de cor puxando apenas para o azul como cor destacada, vc tem liberdade para definir o restante".

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Signature interaction: running the session moves a train along the route (stroke drawn behind it), stations fill as reached, the readout narrates the routing decision; Stop halts the train in place, turns the frame red for one beat and logs `stop`.
Motion grammar: one authored moment (the run); one-time track draw on load; everything else is state feedback under 250ms with ease-out (cubic-bezier(0.23,1,0.32,1)). No scroll reveals.
