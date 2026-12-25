# Bahrain road width: before / after (#131)

Headless Chrome, WebGL backend (`?webgl=1`), camera pinned 24 m behind and 14 m above each spot
(scripts/road-shots.mjs SPOTS mode). `before/`: fork/main (14 m everywhere). `after/`: the
bahrain-width branch (measured widths). `pairs/`: before | after side by side.

| spot | lap m | before | after |
|---|---|---|---|
| pit straight | 144 | 14 | 14.5 |
| Turn 1-2 | 614 | 14 | 16.5 |
| Turn 4 exit | 1391 | 14 | 22 |
| Turn 6 | 1830 | 14 | 12 |
| Turn 8 | 2451 | 14 | 12 |
| back straight | 2952 | 14 | 12 |
| Turn 11-12 | 3657 | 14 | 11 |
| Turn 12-13 | 3799 | 14 | 12 |
| Turn 14 | 4757 | 14 | 16 |
