# AI baselines (issue #156)

`normal.json`, `hard.json`, `expert.json`: 96 races each (8 tracks × 12 seeds: spa, monaco, suzuka, interlagos, montreal,
hungaroring, singapore, nordschleife at 2 laps; the rest 3 laps; 10 opponents; chaos 0.4; safety car on; resets on),
as `scripts/ai-compare.mjs run` writes them: `meta` (git sha, a hash of `src`, date, settings) and one `rows` entry
per race (every metric of `ai-check` with `JSON=1`).

- Compare a branch against a fresh main, run back to back (the default and the reliable one): `node scripts/ai-compare.mjs --level hard`
- Against one of these files (a convenience; it warns when `src` has changed since): `node scripts/ai-compare.mjs --baseline ai-baseline/hard.json --level hard`
- Races needed for a change of ±X%, from a run: `node scripts/ai-compare.mjs power ai-baseline/normal.json`
- Refresh after a change to `src` lands: `node scripts/ai-compare.mjs run --level normal --out ai-baseline/normal.json` (about 4 min on 8 cores).

**Reading a comparison.** About 29 metrics are tested at once, so with no real change about 1.5 of them show as outside the
noise (|z| > 1.96) by chance. Those are marked "(possible)"; "CLEARLY UP / DOWN" is |z| > 3 (about 0.08 by chance in a
whole table). A lone "possible" on a metric the change does not aim at is most likely noise: re-run with other seeds
(`--seeds`) before believing it.

## Scenarios (`scripts/ai-scenarios.mjs`)

Two cars, the faster a few metres behind the slower, both on the racing line at its speed there, over a braking zone, a
straight, a medium corner, or a whole lap (`lap`), across gaps (15, 40 m), pace deltas (+1%, +2.5%), the faster car's style and
seeds. `scenarios-{normal,hard,expert}.json` hold the trials of the committed baseline (744 each at normal and hard; expert
drops six spots where a car alone leaves the road). `node scripts/ai-scenarios.mjs --level hard` prints the outcome rates
(clean pass / pass with contact / no pass / contact / off, with Wilson intervals); `--compare` runs the same trials on
fork/main and on this tree and says which rates moved (two-proportion z, "CLEARLY" above 3). About 1 minute per level on 8 cores.
