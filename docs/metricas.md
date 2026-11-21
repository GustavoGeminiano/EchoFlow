# Métricas e trajetórias (MVP-09)

Tabela consolidada gerada automaticamente a partir das evidências versionadas em `docs/evidence/` via:

```sh
npm run metrics
```

## Execuções registradas

| Execução | Data (UTC) | Harness / Runner | Modo / Backend | SO / Escala | Sucesso | Passos | Tempo (s) | Latência média (ms) | Tokens (in/out) | Custo (USD) |
| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| codex-ubuntu | 2026-11-18 00:57:57 | codex-app-server | playwright-browser (determinístico) | linux | Sim | 7 | 1.77 | 253 | - | n/a |
| codex-autonomous-blocked | 2026-11-18 02:06:11 | codex-exec | playwright-browser (autônomo) | linux | Não | 0 | - | - | 47192 / 146 | n/a |
| codex-autonomous-ubuntu | 2026-11-18 02:07:09 | codex-exec | playwright-browser (autônomo) | linux | Sim | 6 | 0.82 | 137 | 110932 / 333 | n/a |
| desktop-ubuntu-100 | 2026-11-18 03:43:58 | desktop-acceptance | xdg-desktop-portal | linux (1x (1440x900)) | Sim | 42 | 16.17 | 253 | - | n/a |
| desktop-ubuntu-125 | 2026-11-18 04:01:33 | desktop-acceptance | xdg-desktop-portal | linux (1.25x (1152x720)) | Sim | 42 | 15.08 | 261 | - | n/a |
| codex-desktop-autonomous-ubuntu | 2026-11-18 12:31:57 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 68.35 | 246 | 288032 / 529 | n/a |
| desktop-repeat-01 | 2026-11-18 12:46:18 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 4.72 | 234 | 219983 / 393 | n/a |
| desktop-repeat-02 | 2026-11-18 12:46:56 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 5.72 | 249 | 175689 / 347 | n/a |
| desktop-repeat-03 | 2026-11-18 12:47:31 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 4.25 | 247 | 175818 / 350 | n/a |
| desktop-repeat-04 | 2026-11-18 12:48:08 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 6.86 | 261 | 220254 / 386 | n/a |
| desktop-repeat-05 | 2026-11-18 12:49:11 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 27.34 | 253 | 203095 / 408 | n/a |
| desktop-repeat-06 | 2026-11-18 12:50:13 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 31.22 | 255 | 175728 / 359 | n/a |
| desktop-repeat-07 | 2026-11-18 12:51:12 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 5.48 | 251 | 219820 / 401 | n/a |
| desktop-repeat-08 | 2026-11-18 12:51:50 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 8.18 | 266 | 219743 / 382 | n/a |
| desktop-repeat-09 | 2026-11-18 12:52:36 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 8 | 5.44 | 259 | 197939 / 368 | n/a |
| desktop-repeat-10 | 2026-11-18 12:53:11 | codex-exec | xdg-desktop-portal (autônomo) | linux | Sim | 9 | 4.10 | 244 | 219828 / 400 | n/a |
| codex-dual-autonomous-ubuntu | 2026-11-20 19:06:57 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 18 | 8.58 | 271 | 348342 / 681 | n/a |
| dual-repeat-01 | 2026-11-20 19:34:36 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 15 | 21.55 | 248 | 272467 / 553 | n/a |
| dual-repeat-02 | 2026-11-20 19:35:33 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 19 | 16.33 | 298 | 308695 / 659 | n/a |
| dual-repeat-03 | 2026-11-20 19:36:32 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 15 | 51.02 | 226 | 290557 / 623 | n/a |
| dual-repeat-04 | 2026-11-20 19:38:12 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 22 | 26.16 | 352 | 334370 / 627 | n/a |
| dual-repeat-05 | 2026-11-20 19:39:17 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 19 | 19.30 | 221 | 334542 / 632 | n/a |
| dual-repeat-06 | 2026-11-20 19:40:16 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 16 | 9.45 | 225 | 372159 / 617 | n/a |
| dual-repeat-07 | 2026-11-20 19:41:09 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 16 | 21.76 | 233 | 376402 / 636 | n/a |
| dual-repeat-08 | 2026-11-20 19:42:13 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 16 | 10.55 | 228 | 398601 / 655 | n/a |
| dual-repeat-09 | 2026-11-20 19:44:05 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Sim | 21 | 27.86 | 286 | 341893 / 686 | n/a |
| dual-repeat-10 | 2026-11-20 19:45:08 | codex-exec | xdg-desktop-portal (autônomo, 2 telas) | linux | Não | 10 | 25.54 | 207 | 190584 / 406 | n/a |
| desktop-windows-monitor0-100 | 2026-11-20 20:49:59 | desktop-acceptance | win32-user32 | win32 (1x (1920x1080)) | Sim | 44 | 13.23 | 299 | - | n/a |
| desktop-windows-monitor1-150 | 2026-11-20 20:49:39 | desktop-acceptance | win32-user32 | win32 (1.5x (1920x1080)) | Sim | 44 | 13.35 | 300 | - | n/a |
| claude-desktop-win-01 | 2026-11-20 22:35:38 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.81 | 300 | 180278 / 1285 | 0.1549 |
| claude-desktop-win-02 | 2026-11-20 22:35:56 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.84 | 304 | 178962 / 1329 | 0.1545 |
| claude-desktop-win-03 | 2026-11-20 22:36:13 | claude | win32-user32 (autônomo) | win32 | Sim | 7 | 1.57 | 311 | 166789 / 1298 | 0.1412 |
| claude-desktop-win-04 | 2026-11-20 22:36:32 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.82 | 302 | 205283 / 1300 | 0.1572 |
| claude-desktop-win-05 | 2026-11-20 22:36:51 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.81 | 299 | 179720 / 1355 | 0.1277 |
| claude-desktop-win-06 | 2026-11-20 22:37:09 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.80 | 298 | 179652 / 1288 | 0.1269 |
| claude-desktop-win-07 | 2026-11-20 22:37:26 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.83 | 303 | 205618 / 1408 | 0.1310 |
| claude-desktop-win-08 | 2026-11-20 22:37:45 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.81 | 299 | 205824 / 1535 | 0.1324 |
| claude-desktop-win-09 | 2026-11-20 22:38:06 | claude | win32-user32 (autônomo) | win32 | Sim | 7 | 1.51 | 300 | 167178 / 1239 | 0.1131 |
| claude-desktop-win-10 | 2026-11-20 22:38:24 | claude | win32-user32 (autônomo) | win32 | Sim | 8 | 1.81 | 300 | 179767 / 1343 | 0.1275 |
| agy-desktop-ubuntu-01 | 2026-11-21 17:33:35 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.35 | 269 | 498552 / 10418 | n/a |
| agy-desktop-ubuntu-02 | 2026-11-21 17:36:51 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.29 | 257 | 492382 / 9820 | n/a |
| agy-desktop-ubuntu-03 | 2026-11-21 17:40:21 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.30 | 259 | 494247 / 10617 | n/a |
| agy-desktop-ubuntu-04 | 2026-11-21 17:43:39 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.32 | 264 | 497979 / 10136 | n/a |
| agy-desktop-ubuntu-05 | 2026-11-21 17:47:16 | agy | xdg-desktop-portal (autônomo) | linux | Não | 0 | - | - | 0 / 0 | n/a |
| agy-desktop-ubuntu-06 | 2026-11-21 17:47:21 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.30 | 260 | 507714 / 11341 | n/a |
| agy-desktop-ubuntu-07 | 2026-11-21 17:51:03 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.33 | 266 | 530071 / 13302 | n/a |
| agy-desktop-ubuntu-08 | 2026-11-21 17:54:59 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.29 | 258 | 471019 / 7896 | n/a |
| agy-desktop-ubuntu-09 | 2026-11-21 17:58:02 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.28 | 255 | 493681 / 10026 | n/a |
| agy-desktop-ubuntu-10 | 2026-11-21 18:01:08 | agy | xdg-desktop-portal (autônomo) | linux | Sim | 7 | 1.24 | 247 | 495638 / 10501 | n/a |
| claude-browser-win-01 | 2026-11-20 19:26:37 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.68 | 113 | 99714 / 996 | 0.0720 |
| claude-browser-win-02 | 2026-11-20 19:26:52 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.70 | 116 | 107966 / 983 | 0.0647 |
| claude-browser-win-03 | 2026-11-20 19:27:07 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.64 | 107 | 99802 / 983 | 0.0719 |
| claude-browser-win-04 | 2026-11-20 19:27:21 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.70 | 118 | 108007 / 1058 | 0.0653 |
| claude-browser-win-05 | 2026-11-20 19:27:36 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.64 | 107 | 99882 / 1026 | 0.0643 |
| claude-browser-win-06 | 2026-11-20 19:27:51 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.66 | 110 | 99842 / 996 | 0.0640 |
| claude-browser-win-07 | 2026-11-20 19:28:09 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.74 | 123 | 108092 / 968 | 0.0645 |
| claude-browser-win-08 | 2026-11-20 19:28:23 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.69 | 115 | 99770 / 979 | 0.0636 |
| claude-browser-win-09 | 2026-11-20 19:28:37 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.67 | 112 | 99840 / 1016 | 0.0642 |
| claude-browser-win-10 | 2026-11-20 19:28:51 | claude | playwright-browser (autônomo) | win32 | Sim | 6 | 0.68 | 113 | 99840 / 1015 | 0.0641 |
| agy-browser-win-01 | 2026-11-20 19:31:34 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.63 | 90 | 156582 / 3152 | n/a |
| agy-browser-win-02 | 2026-11-20 19:32:46 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.66 | 94 | 164770 / 5261 | n/a |
| agy-browser-win-03 | 2026-11-20 19:34:20 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.71 | 102 | 166882 / 5311 | n/a |
| agy-browser-win-04 | 2026-11-20 19:36:02 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.76 | 109 | 170514 / 5701 | n/a |
| agy-browser-win-05 | 2026-11-20 19:37:37 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.66 | 94 | 164825 / 4914 | n/a |
| agy-browser-win-06 | 2026-11-20 19:39:07 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.66 | 95 | 171236 / 6108 | n/a |
| agy-browser-win-07 | 2026-11-20 19:40:58 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.67 | 95 | 164672 / 4873 | n/a |
| agy-browser-win-08 | 2026-11-20 19:42:50 | agy | playwright-browser (autônomo) | win32 | Não | 7 | 0.67 | 95 | 205819 / 5937 | n/a |
| agy-browser-win-09 | 2026-11-20 19:44:40 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.67 | 96 | 166991 / 5200 | n/a |
| agy-browser-win-10 | 2026-11-20 19:46:32 | agy | playwright-browser (autônomo) | win32 | Sim | 7 | 0.78 | 112 | 166882 / 5231 | n/a |
