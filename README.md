# Suzuka road width: before / after (#131)

Headless Chrome, WebGL backend (`?webgl=1`), camera pinned 24 m behind and 14 m above each spot
(scripts/road-shots.mjs SPOTS mode). `before/`: fork/main (14 m everywhere). `after/`: the
suzuka-width branch (measured widths). `pairs/`: before | after side by side.

| spot | lap m | before | after |
|---|---|---|---|
| main straight | 72 | 14 | 16 |
| First Turn | 557 | 14 | 11 |
| Second Turn | 705 | 14 | 11 |
| S curves | 1095 | 14 | 11 |
| under the bridge (Degner to the hairpin) | 2314 | 14 | 10 |
| hairpin | 2749 | 14 | 15 |
| back straight | 4193 | 14 | 10 |
| over the bridge | 4745 | 14 | 10 |
| 130R | 4853 | 14 | 10 |
