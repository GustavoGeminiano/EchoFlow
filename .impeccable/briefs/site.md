# Surface brief: site/ (public landing page)

Scope: `site/` (GitHub Pages). Mode: Persuade.
Audience: hackathon judges, the course professor, developers evaluating EchoFlow. Job: see what an agent can get done on a real computer through EchoFlow, believe it because the run is real and checked, try the simulation, and install it.
Proof/content: docs/metricas.md (69 runs, 65 ok, 4 failures kept), Rust vs PowerShell medians (docs/windows-desktop.md), scenario results and install commands from README. Never invent numbers.
Constraints (user, 2026-11-28): minimalist, dark mode, professional, blue as the only highlight colour; the previous iridescent glass version was judged "slop" by the team.
Scene: projected in a dim lecture room and read by developers at night next to their editor, so dark is the scene's answer, not a category default.

- User feedback (2026-11-30): keep dark and blue. The look was fine, but the site did not make clear what the project can do.
- Hackathon track: Logística & Automação. Relate routines to operations work, but never claim a use that was not run.

## Direction contract (2026-11-30)

THESIS: Show the work before explaining the system. The page opens with a real request and replays the run that fulfilled it, including the agent's mistake, its correction and the independent check.

OWN-WORLD: Same dark ink, bone text, hairlines, Archivo, JetBrains Mono and single signal blue. The transit line now links the moments of the run. Red marks stop, failed runs and the mistake. No glass, glow, gradients or card grids.

STORY: Request, run, mistake, correction, checked result. Then the routines already run and how each was checked, why screen automation fails, how each step is chosen, a simulation the visitor can stop, all 69 versioned runs, and installation.

FIRST VIEWPORT: Headline on the left; one paragraph and two actions on the right. Below them is the replay: request, "Execução real" label and play/pause at the top, the capture on the left and nine moments on the right. At 1440×900, play/pause and all nine moments are visible without scrolling.

HONESTY: Real runs and simulations are always labelled. Clicks and times come from the log. Power BI is listed as a structure check only, with its wrong values disclosed.

MOTION: The replay plays once when visible and can be paused. The simulation plays only on request. The agent's cursor draws a route down the whole page as the visitor scrolls, and each kind of content has its own entrance (see Motion in DESIGN.md).
