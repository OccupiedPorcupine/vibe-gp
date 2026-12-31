// node scripts/learntemp.mjs [trackId ...]     rebuild src/tracks/learnTemp.js (default: every track) from the profiles in aipaceMc.js
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { AI_PACE_MC } = await import('../src/tracks/aipaceMc.js');
const { learnTemps, readLearnTemps, writeLearnTemps } = await import('./lib/learn-temp.mjs');
const ids = process.argv.slice(2);
const table = await readLearnTemps();
for (const def of ids.length ? TRACKS.filter((t) => ids.includes(t.id)) : TRACKS) {
  const p = AI_PACE_MC[def.id];
  if (!p?.seg) continue;
  table[def.id] = await learnTemps(def, p.seg, p.brake);
  console.log(def.id.padEnd(12), `${Math.min(...table[def.id])}-${Math.max(...table[def.id])} C`);
}
writeLearnTemps(table);
