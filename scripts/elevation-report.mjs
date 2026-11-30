// Vertical profile report: how smoothly each circuit climbs and falls, as the game sees it
// (TrackPath's heights, every ~2 m).
//
//   node scripts/elevation-report.mjs [trackId ...]
//
// Per circuit: range, steepest grade, the tightest vertical curvature (as a radius, over
// 10 m) and the largest change of grade over 100 m, both outside documented features
// (scripts/elevation-sources.mjs), and the grade jitter (mean change of grade between
// consecutive 20 m stretches). Exits 1 if any circuit is over the targets in
// scripts/elevation-profile.mjs (MAX_CURV, MAX_SLOPE_CHANGE), except profiles still stored
// at the old method's 20 m spacing, which are listed as pending regeneration.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { SOURCES } = await import('./elevation-sources.mjs');
const { profileStats, MAX_CURV, MAX_SLOPE_CHANGE } = await import('./elevation-profile.mjs');

/** Stats for one track definition (null without an elevation profile). */
export function trackElevationStats(def) {
  if (!(def.elevation?.length > 3)) return null;
  const P = new TrackPath(def);
  // documented features are allowed past the targets, and so are the ~30 m joins at their ends
  const skip = (SOURCES[def.id]?.features ?? []).map((f) => [f.from - 30, f.to + 30]);
  // stored at the old method's 20 m spacing: not regenerated yet, measured but not judged
  const pending = P.length / def.elevation.length > 15;
  return { ...profileStats(Array.from(P.py), P.ds, skip), features: skip.length, pending };
}

const ids = process.argv.slice(2);
const pct = (x) => `${(x * 100).toFixed(1)}%`.padStart(6);
let bad = 0;
console.log('circuit        range   grade  min radius (at)      slope change/100 m (at)  jitter');
for (const def of TRACKS.filter((t) => !ids.length || ids.includes(t.id))) {
  const s = trackElevationStats(def);
  if (!s) continue;
  const over = s.maxCurv > MAX_CURV * 1.02 || s.maxSlopeChange > MAX_SLOPE_CHANGE * 1.02;
  if (over && !s.pending) bad++;
  console.log(
    `${def.id.padEnd(13)} ${s.range.toFixed(1).padStart(6)} m ${pct(s.maxGrade)}  ${(1 / s.maxCurv).toFixed(0).padStart(6)} m (${s.curvAt.toFixed(0).padStart(5)})` +
    `     ${pct(s.maxSlopeChange)} (${s.slopeAt.toFixed(0).padStart(5)})          ${(s.jitter * 100).toFixed(2)}%` +
    (s.features ? `  features: min radius ${(1 / s.featCurv).toFixed(0)} m` : '') + (s.pending ? '  old method: pending regeneration' : over ? '  OVER TARGET' : ''),
  );
}
console.log(`targets: min vertical radius ${(1 / MAX_CURV).toFixed(0)} m, slope change ${pct(MAX_SLOPE_CHANGE).trim()} per 100 m (outside documented features)`);
if (bad) process.exit(1);
