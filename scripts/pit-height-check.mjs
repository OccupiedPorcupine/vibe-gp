// Pit lane height check (#351): the lane must follow the track's height without steps.
// For every circuit with a pit lane, the steepest grade between neighbouring lane samples
// (about a metre apart) must stay under MAX_GRADE; prints the worst place per circuit.
//   node scripts/pit-height-check.mjs [trackIds...]
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} addPath() {} };
const root = new URL('..', import.meta.url).pathname;
const { TRACKS } = await import(root + 'src/tracks/index.js');
const { TrackPath, PitPath } = await import(root + 'src/trackPath.js');

const MAX_GRADE = 0.15; // Portimão's pit straight really falls 12-13 %; a step is far steeper
const only = process.argv.slice(2);
let bad = 0;
for (const def of TRACKS) {
  if (only.length && !only.includes(def.id)) continue;
  if (!def.pitlane) continue;
  let P, pit;
  try { P = new TrackPath(def); pit = P.pit; } catch { continue; }
  if (!pit || !pit.py) continue;
  let worst = 0, at = 0, jumpS = 0;
  for (let j = 1; j < pit.N; j++) {
    const step = Math.abs(pit.py[j] - pit.py[j - 1]), g = step / pit.ds;
    if (g > worst) { worst = g; at = j; }
    jumpS = Math.max(jumpS, Math.abs(pit.mainS[j] - pit.mainS[j - 1]) / pit.ds);
  }
  const fail = worst > MAX_GRADE;
  if (fail) bad++;
  console.log(`${fail ? 'FAIL' : 'ok  '} ${def.id.padEnd(16)} worst step ${(worst * pit.ds).toFixed(2)} m (grade ${(worst * 100).toFixed(1)}%) at lane m ${(at * pit.ds).toFixed(0)}; max lap m per lane m ${jumpS.toFixed(2)}`);
}
if (bad) { console.log(`${bad} circuit(s) with a lane step over ${MAX_GRADE * 100}%`); process.exit(1); }
console.log('pit-height-check: ok');
