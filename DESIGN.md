# EchoFlow design system (site/)

The public site's visual world, as built in `site/` (2026-11-28). The direction contract lives in `.impeccable/briefs/site.md`.

## World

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
| `--red` | `#f0555a` | stop and failed runs only |
| `--idle` | `#5a6170` | neutral comparison series (PowerShell) |

Blue is the only highlight. Red is semantic (stop, failure) and always paired with a label or a hollow shape.

## Type

- **Archivo** (variable, `wdth` 96–100): display at `clamp(38px, 4.6vw, 62px)`, weight 650, tracking −0.03em; section heads `clamp(28px, 3.2vw, 40px)`, −0.025em; body 17px/1.6.
- **JetBrains Mono** only for logs, commands, identifiers and measurements, with `tabular-nums` on numbers.

## Components

- Hairline rules (1px `--line`) instead of cards; 6–10px radii; elevation by border only, no shadows.
- Station nodes: hollow when idle, filled blue when travelled, red ring when halted. Terminals are rounded squares.
- Buttons: primary filled `--blue-strong`; quiet outlined; stop outlined red while armed. `scale(0.97)` on press.
- Tabs: text with a 2px blue underline that grows from the left.
- Tables carry data (comparison, benchmark, scenarios); the benchmark uses 4px bars on a log scale with a legend and written values.

## Motion

One authored moment: running the session moves a train along the route (ease-in-out, ≤1.1s per leg) while the route stroke draws behind it. Tracks draw once on load. Everything else is state feedback under 250ms with `cubic-bezier(0.23, 1, 0.32, 1)`. No scroll reveals. `prefers-reduced-motion` jumps the train and drops the draw.

## Browser surfaces

`::selection` in `--blue-strong`, `caret-color` blue, themed scrollbars, 2px `--blue-ink` focus ring, `color-scheme: dark`, `theme-color #0b0d11`.

## Logo

`site/assets/logo.svg`: the agent's cursor with two echoes inside a screen frame, monochrome blue on ink.
