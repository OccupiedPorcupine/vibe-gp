// Are the learned profiles (aipace.js, aipaceMc.js, tyrework.js) made on each track's geometry as it is now? Exits 1 on any mismatch.
//   node scripts/geo-check.mjs [track ...]
const { TRACKS } = await import('../src/tracks/index.js');
const { profileGeoIssues } = await import('../src/trackGeo.js');
const ids = process.argv.slice(2);
const defs = TRACKS.filter((t) => !ids.length || ids.includes(t.id));
const issues = defs.flatMap(profileGeoIssues);
for (const i of issues) console.log('FAIL', i);
console.log(issues.length ? `${issues.length} stale profile(s)` : `all ok: ${defs.length} tracks, every learned profile matches its geometry`);
process.exit(issues.length ? 1 : 0);
