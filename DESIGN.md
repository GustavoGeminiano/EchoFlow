# EchoFlow design system (site/)

The visual world shared by `site/` and `app/` (updated 2026-11-30). The site's direction contract lives in `.impeccable/briefs/site.md`. The site shows what EchoFlow can do; the app is the tool for doing it. They share tokens, type and the route line, but not layouts.

## World

Evidence comes first: the site opens with a real run, replayed from its audit log and original captures, including the mistake the agent made and fixed. The transit map then explains how EchoFlow chooses each step.

A transit map of one agent session, set like a signage standards manual on dark ink. Every action is a station, the router switches between three parallel tracks (`code`, `uia`, `vision`) on 45-degree diagonals, and only the route actually travelled is drawn in blue. Minimal, professional, one accent.

Refused on purpose: glass and blur, glow, gradient text, aurora or ASCII backgrounds, eyebrow labels, card grids, and motion that has nothing to do with the route, the run or the visitor's own action.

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

### Themes

Dark + blue is the default for everyone, whatever the system setting. The sun/moon button in the top bar switches to the light theme (white + green), and the browser remembers the choice (`localStorage`, key `echoflow-theme`). `data-theme="light"` on `<html>` overrides the same token names, so in light the `--blue*` tokens hold green. The overrides are in `site/theme.css` and `app/styles.css`. New styles must use tokens, or add a light value. In light, `--line-2` is `#7c8982` and `--idle` is `#75827b`, to reach 3:1. On the site, the new theme opens in a circle from the button. The favicon stays blue.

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
- Site nav and install tabs share one pattern: a 2px underline that glides between items.
- Tables carry data (comparison, benchmark, scenarios); the benchmark uses 4px bars on a log scale with a legend and written values.

## Motion

**One idea on the site:** the agent's cursor (the logo) travels the page and draws its route as the visitor scrolls. The route runs down one margin, crosses the gap before each section on 45-degree turns, lights a station at each section title and ends at the logo in the footer. Scrolling back undoes it. Scrolling itself is always native, never slowed or taken over, and the route never passes behind text.

- **Where it lives:** `site/motion.js` and `site/motion.css` hold the page route, entrances, the pinned router and click and hover feedback. `site/main.js` holds the motion of each component. The page is complete without `motion.js`.
- **Entrances:** each happens once, and each kind of content has its own gesture. Title words rise out of their line, table rows are wiped in from the left, the 69 runs arrive in a wave with the failures last, and panels rise. Numbers count up and always end on the written value. Benchmark bars take longer in proportion to the gain (capped), so Rust arrives first. That timing is illustrative: the written values are the data.
- **Router:** on desktop screens tall enough for it, the section stays in place while scrolling plays three examples. A person's own click or slider change always wins. Changes caused by scrolling are not announced to screen readers.
- **Replay:** it plays once when it comes into view. Clicking the capture plays or pauses, and dragging the timeline moves between moments. Captures cross-fade in 180ms. A ring marks each logged click whose position is known, when the cursor gets there. While it plays, the leg to the next station fills for as long as the current moment stays on screen.
- **Simulation:** it plays only on request. A train draws the route (ease-in-out, at most 1.1s per leg), and each station sends out a ring. Stop answers at once: the train jolts and the edge of the screen turns red. Motion never delays it.
- **Click and hover:** a click leaves the same ring the agent leaves, in red on the simulation's Stop button. Primary actions lean towards the pointer. Stop never does. The hovered table row lights up and the others dim. Runs swell together with their neighbours. Copying a step's commands marks it as visited. Hover effects need a real pointer.
- **Curves:** `cubic-bezier(0.23, 1, 0.32, 1)` for entrances and feedback, `cubic-bezier(0.77, 0, 0.175, 1)` for travel, and a spring only for small marks and for releasing a button. Presses respond within 90ms. Animate `transform` and `opacity`. Small drawn details such as strokes, table washes and benchmark bars are the exception.
- **Reduced motion:** there is no page route, entrance, pin, ring or count, and the simulation train jumps. The replay opens paused on the finished sheet. Everything else still works. Without JavaScript, all the text is visible.

**The app is a tool, so it stays quick.** Its motion is feedback under 250ms: button press, advanced options, toasts, the travelled leg between steps, and the newest station and its row. The step list follows new steps unless the user scrolls up. Switching screens or themes is instant. Stop can be clicked from its first frame. The app has no entrances on scroll.

## Browser surfaces

`::selection` in `--blue-strong`, `caret-color` blue, themed scrollbars, 2px `--blue-ink` focus ring. `color-scheme` and `theme-color` follow the theme (`#0b0d11` in dark, `#f3f6f4` in light).

## Logo

`site/assets/logo.svg`: the agent's cursor, whose tail becomes a route that turns at 45 degrees. No frame. It works in one colour (`--blue`) and stays legible at 16px. On dark UI, the cursor is `--text` and the route is `--blue`. `site/assets/logo-180.png` is the touch icon on ink. The app inlines the same paths.
