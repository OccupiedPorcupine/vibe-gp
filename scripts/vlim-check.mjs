// The racing line's planned speed, compared between two checkouts (or two commits): after a change to
// the learned pace (src/tracks/aipace.js) or the plan, does the AI plan the same lap? (#143)
//
//   node scripts/vlim-check.mjs dump <out.json>             vlim per sample for every track of THIS checkout
//   node scripts/vlim-check.mjs compare <a.json> <b.json>    lap-time ratio (b/a) and where b is faster or slower, km/h;
//                                                            exits 1 unless every track is within 10 km/h and 0.2% of the lap
//
// An aipace.js entry with `edges` (a track converted from the old uneven sampling) lays its segments on the track's
// true metres as they were when it was made: if a PR changes a track's path (a new elevation profile changes the
// lap length), run this on it, or re-convert the entry.
//
// e.g. a worktree of main: (cd ../main && node scripts/vlim-check.mjs dump /tmp/main.json), then dump here and compare.
import fs from 'node:fs';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} };
const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'dump') {
  const { TRACKS } = await import('../src/tracks/index.js');
  const { TrackPath } = await import('../src/trackPath.js');
  const { racingLine } = await import('../src/ai.js');
  const res = {};
  for (const d of TRACKS) {
    const P = new TrackPath(d);
    res[d.id] = { ds: P.ds, v: Array.from(racingLine(P).vlim, (x) => +x.toFixed(3)) };
  }
  fs.writeFileSync(a, JSON.stringify(res));
  console.log(Object.keys(res).length, 'tracks');
} else if (cmd === 'compare') {
  const m = JSON.parse(fs.readFileSync(a)), r = JSON.parse(fs.readFileSync(b));
  let bad = 0;
  console.log('track        lap-time ratio  faster>2%  slower>2%  max faster  max slower  (by sample, km/h)');
  for (const id of Object.keys(m)) {
    const x = m[id].v, y = r[id].v, ds = m[id].ds;
    let ta = 0, tb = 0, f = 0, s = 0, mf = 0, ms = 0, mfAt = 0, msAt = 0;
    for (let i = 0; i < x.length; i++) {
      ta += ds / x[i]; tb += ds / y[i];
      const d = (y[i] - x[i]) * 3.6;
      if (y[i] > x[i] * 1.02) f++;
      if (y[i] < x[i] * 0.98) s++;
      if (d > mf) { mf = d; mfAt = i * ds; }
      if (-d > ms) { ms = -d; msAt = i * ds; }
    }
    const ratio = tb / ta;
    if (Math.max(mf, ms) > 10 || Math.abs(ratio - 1) > 0.002) bad++;
    console.log(id.padEnd(12), ratio.toFixed(4).padStart(8), `${(100 * f / x.length).toFixed(1)}%`.padStart(10), `${(100 * s / x.length).toFixed(1)}%`.padStart(10),
      `${mf.toFixed(0)} @${mfAt.toFixed(0)}m`.padStart(13), `${ms.toFixed(0)} @${msAt.toFixed(0)}m`.padStart(13));
  }
  if (bad) { console.log(`${bad} track(s) plan a different lap`); process.exitCode = 1; } else console.log('every track plans the same lap');
} else { console.log('usage: node scripts/vlim-check.mjs dump <out.json> | compare <a.json> <b.json>'); process.exitCode = 1; }
