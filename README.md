# COTA road width: before / after (#131)

Headless Chrome, WebGL backend (`?webgl=1`), camera pinned 24 m behind and 14 m above each spot
(scripts/road-shots.mjs SPOTS mode). `before/`: fork/main (14 m everywhere). `after/`: the
cota-width branch (measured widths). `pairs/`: before | after side by side.

| spot | lap m | before | after |
|---|---|---|---|
| Start/finish straight | 143 | 14 | 14.5 |
| Turn 1 entry | 322 | 14 | 28 |
| Turn 1 apex | 362 | 14 | 20 |
| Turn 2 climb | 644 | 14 | 12.5 |
| Esses | 1149 | 14 | 12.5 |
| Turn 11 entry | 2250 | 14 | 23.6 |
| Back straight | 2684 | 14 | 13.5 |
| Turn 12 | 3457 | 14 | 18.5 |
| Turn 13-14 | 3700 | 14 | 15 |
| Turn 17 entry | 4193 | 14 | 15 |
| Turn 19-20 | 4863 | 14 | 14 |
