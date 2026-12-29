// Record which geometry a learned profile was made on: src/tracks/profilegeo.js, { <track>: { pace, mc, tyre } }.
//   node scripts/profile-geo.mjs backfill   record every profile as made on the track as it is now (only when they are known to match)
// ai-learn.mjs and tyre-work.mjs call recordProfileGeo(kind, defs) after writing their file.
import { writeFileSync } from 'node:fs';
import { trackGeoHash } from '../src/trackGeo.js';
const FILE = new URL('../src/tracks/profilegeo.js', import.meta.url);

export async function recordProfileGeo(kind, defs) {
  const { PROFILE_GEO } = await import(`${FILE.href}?${Date.now()}`); // not the copy trackGeo.js loaded
  const geo = structuredClone(PROFILE_GEO);
  for (const def of defs) (geo[def.id] ??= {})[kind] = trackGeoHash(def);
  const body = Object.keys(geo).sort().map((id) => `  ${id}: { ${Object.entries(geo[id]).sort().map(([k, v]) => `${k}: '${v}'`).join(', ')} },`).join('\n');
  writeFileSync(FILE, `// Made by scripts/ai-learn.mjs and scripts/tyre-work.mjs: the hash of each track's geometry (src/trackGeo.js) its learned profiles\n// were made on. Do not edit by hand.\nexport const PROFILE_GEO = {\n${body}\n};\n`);
}

if (process.argv[2] === 'backfill') {
  const { TRACKS } = await import('../src/tracks/index.js');
  const { AI_PACE } = await import('../src/tracks/aipace.js'), { AI_PACE_MC } = await import('../src/tracks/aipaceMc.js'), { TYRE_WORK } = await import('../src/tracks/tyrework.js');
  await recordProfileGeo('pace', TRACKS.filter((t) => AI_PACE[t.id]));
  await recordProfileGeo('mc', TRACKS.filter((t) => AI_PACE_MC[t.id]));
  await recordProfileGeo('tyre', TRACKS.filter((t) => TYRE_WORK[t.id]));
  console.log('recorded');
}
