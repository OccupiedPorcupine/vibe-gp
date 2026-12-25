# Silverstone road width: before / after (#131)

Headless Chrome, WebGL backend (`?webgl=1`), camera pinned 24 m behind and 14 m above each spot
(scripts/road-shots.mjs SPOTS mode). `before/`: fork/main (14 m everywhere). `after/`: the
silverstone-width branch (measured widths). `pairs/`: before | after side by side.

| spot | lap m | before | after |
|---|---|---|---|
| Hamilton Straight | 143 | 14 | 14.5 |
| Abbey | 446 | 14 | 15 |
| Village | 920 | 14 | 16.5 |
| Wellington Straight | 1570 | 14 | 12.5 |
| Luffield | 2203 | 14 | 12.5 |
| National straight | 2800 | 14 | 13.5 |
| Copse | 3111 | 14 | 15 |
| Hangar Straight | 4493 | 14 | 12.5 |
| Stowe | 5089 | 14 | 15 |
| Club | 5718 | 14 | 15 |
