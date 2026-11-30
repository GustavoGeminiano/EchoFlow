# EchoFlow design system (site/)

The visual world shared by `site/` and `app/` (updated 2026-11-30). The site's direction contract lives in `.impeccable/briefs/site.md`. The site shows what EchoFlow can do; the app is the tool for doing it. They share tokens, type and the route line, but not layouts.

## World

Evidence comes first: the site opens with a real run, replayed from its audit log and original captures, including the mistake the agent made and fixed. The transit map then explains how EchoFlow chooses each step.

A transit map of one agent session, set like a signage standards manual on dark ink. Every action is a station, the router switches between three parallel tracks (`code`, `uia`, `vision`) on 45-degree diagonals, and only the route actually travelled is drawn in blue. Minimal, professional, one accent.

Refused on purpose: glass and blur, glow, gradient text, aurora or ASCII backgrounds, eyebrow labels, card grids, decorative motion.

## Color (restrained: tinted neutrals + one accent)

| Token | Value | Job |
|---|---|---|
| `--bg` | `#0b0d11` | page ground |
| `--bg-2` | `#11141a` | raised panels (map, code) |
| `--bg-3` | `#171b22` | inline code |
| `--line` | `#1f232b` | hairline rules |
| `--line-2` | `#2c313b` | idle tracks, control borders |
| `--text` | `#e9ebef` | primary text |
| `--text-2` | `#a7adb8` | secondary text |
| `--text-3` | `#7f8694` | labels, captions (≥ 4.5:1 on `--bg`) |
| `--blue` | `#3d7bff` | travelled route, marks, active strokes |
| `--blue-strong` | `#2e63e6` | filled controls (white text passes AA) |
| `--blue-ink` | `#86abff` | links and accent text |
| `--blue-wash` | `rgba(61,123,255,.08)` | the one highlighted table row |
| `--red` | `#f0555a` | stop, failed runs and the mistake in the replay |
| `--warn` | `#e5a93c` | app only: saved steps that change content |
| `--idle` | `#5a6170` | neutral comparison series (PowerShell) |

Blue is the only highlight. Red is semantic (stop, failure, mistake) and always paired with a label or a hollow shape.

## Type

- **Archivo** (variable, `wdth` 96–100): display at `clamp(36px, 4.1vw, 56px)`, weight 650, tracking −0.03em; section heads `clamp(28px, 3.2vw, 40px)`, −0.025em; body 17px/1.6.
- **JetBrains Mono** only for logs, commands, identifiers and measurements, with `tabular-nums` on numbers.

## Components

- **Run replay** (site hero): request, capture, log line, moments and a timeline with one tick per log entry, placed at its real time. Frames are unedited crops of real captures, and clicks come from the log. The last moment shows the independent check. Always label real runs as "Execução real" and simulations as "Simulação". Every frame's source is listed in `docs/evidence/multiapp-claude-windows/README.md`. Never publish a capture that shows personal folders, names or notifications.
- **Task flow** (app): Descrever, Confirmar, Acompanhar, as three stations on one line.
- **Stop** (app): one button in the top bar on every screen during a run. A failed stop request must leave it usable.
- Hairline rules (1px `--line`) instead of cards; 6–10px radii; elevation by border only, no shadows.
- Station nodes: hollow when idle, filled blue when travelled, red ring when halted. Terminals are rounded squares.
- Buttons: primary filled `--blue-strong`; quiet outlined; stop outlined red while armed. `scale(0.97)` on press.
- Tabs: text with a 2px blue underline that grows from the left.
- Tables carry data (comparison, benchmark, scenarios); the benchmark uses 4px bars on a log scale with a legend and written values.

## Motion

The replay plays once when it comes into view, has a pause button at the top of the player, and starts paused on the finished sheet under `prefers-reduced-motion`. The simulation plays only on request: the session moves a train along the route (ease-in-out, ≤1.1s per leg) while the route stroke draws behind it. Tracks draw once, the first time the map is on screen. In the replay, captures cross-fade in 180ms and a ring marks each logged click when the cursor gets there. While it plays, the leg to the next station fills for as long as the current moment stays on screen.

Everything else is state feedback under 250ms with `cubic-bezier(0.23, 1, 0.32, 1)`: button press, tabs, FAQ and advanced options, toast, and in the app the travelled leg between steps, the newest station and its row. The step list follows new steps unless the user scrolls up. Switching app screens is instant. Stop can be clicked from its first frame. No scroll reveals. `prefers-reduced-motion` jumps the train and drops the draw.

## Browser surfaces

`::selection` in `--blue-strong`, `caret-color` blue, themed scrollbars, 2px `--blue-ink` focus ring, `color-scheme: dark`, `theme-color #0b0d11`.

## Logo

`site/assets/logo.svg`: the agent's cursor, whose tail becomes a route that turns at 45 degrees. No frame. It works in one colour (`--blue`) and stays legible at 16px. On dark UI, the cursor is `--text` and the route is `--blue`. `site/assets/logo-180.png` is the touch icon on ink. The app inlines the same paths.
