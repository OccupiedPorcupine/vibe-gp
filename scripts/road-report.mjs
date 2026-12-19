// Road geometry report for every track (or the ones named): sample spacing, folded ribbon edges and the pit lane against the track
// (issue #146; the checks in track-check.mjs are the same measurements for one track).
//   node scripts/road-report.mjs [trackId ...]
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { spacing, folds, pitOverlap } = await import('./road-measure.mjs');
const want = process.argv.slice(2);
console.log('track            samples  step min/p1/p99/max (m)     outside 1-3 m   grade error   folds (edges)   pit vs track (cm: lo..hi, points)');
for (const def of TRACKS) {
  if (want.length && !want.includes(def.id)) continue;
  const P = new TrackPath(def);
  const sp = spacing(P), fo = folds(P), po = pitOverlap(P);
  const folded = fo.reduce((a, f) => a + f.count, 0);
  console.log(`${def.id.padEnd(16)} ${String(sp.n).padStart(6)}  ${[sp.min, sp.p1, sp.p99, sp.max].map((x) => x.toFixed(2)).join(' / ').padEnd(24)} ${String(sp.outside).padStart(6)} (${((100 * sp.outside) / sp.n).toFixed(1)}%)  ${(sp.gradeErr * 100).toFixed(1).padStart(5)} pts   ${String(folded).padStart(5)} (${fo.length})   ` +
    (po ? `${(po.lo * 100).toFixed(1)}..${(po.hi * 100).toFixed(1)}, ${po.points}` : 'no pit lane'));
}
