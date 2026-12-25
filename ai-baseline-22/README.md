# AI baselines at 22 cars (issue #152)

`normal.json`, `hard.json`, `expert.json`: the full grid on main as it was before the AI was tuned for it (a3c6824, src
`ae1ef643abb6`): 21 opponents, otherwise as `ai-baseline/` (8 tracks × 12 seeds: spa, monaco, suzuka, interlagos,
montreal, hungaroring, singapore, nordschleife at 2 laps; the rest 3 laps; chaos 0.4; safety car on; resets on), written by

    node scripts/ai-compare.mjs run --opponents 21 --level normal --out ai-baseline-22/normal.json

(about 10 min a level with 6 jobs). Each row also has `closePairs` (pair-seconds of two racing cars within 1 s of each
other, scripts/race-metrics.mjs), `closeStart` (the part of it in the first 15 s) and `startTouches` / `startHard`
(car-to-car touches and hard contacts in the first 15 s), so contact rates compare across grid sizes: touches per close
pair-second, not per race.

- Compare a branch at 22 against these: `node scripts/ai-compare.mjs --baseline ai-baseline-22/hard.json --level hard --opponents 21`
- Or against a fresh main, back to back (the reliable one): `node scripts/ai-compare.mjs --level hard --opponents 21`

At a glance (per race, 96 races; the 11-car column is the same tracks and seeds at `--opponents 10` on the same main):

| | Normal 11 | Normal 22 | Hard 11 | Hard 22 | Expert 11 | Expert 22 |
|---|---|---|---|---|---|---|
| touches per 100 close pair-s | 1.39 | 1.60 | 1.22 | 1.36 | 1.49 | 1.61 |
| car-to-car touches | 8.3 | 33.1 | 6.6 | 24.8 | 8.1 | 30.9 |
| of them in the first 15 s | 4.6 | 12.3 | 3.7 | 10.2 | 4.2 | 9.8 |
| hard contacts | 1.53 | 6.81 | 1.14 | 4.85 | 1.65 | 7.76 |
| real passes | 4.1 | 23.0 | 2.9 | 16.3 | 3.3 | 18.3 |
| pit stops | 8.3 | 17.4 | 8.3 | 17.1 | 8.3 | 17.3 |

Per close pair the 22-car field touches about 1.1× as often as the 11-car one at every level; per race it has 4-6× the
hard contacts, two thirds of them on lap 1 (`HARDLOG=1 node scripts/ai-check.mjs ...` prints each one: who, where, in what
state), most involving a team's second car (half of them two second cars), which started in the back half of the grid whatever their pace.
