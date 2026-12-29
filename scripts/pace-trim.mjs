// Hand trim of a learned pace profile: scale src/tracks/aipaceMc.js seg values for a track over track metres.
//   node scripts/pace-trim.mjs <track> <factor> <from>-<to>[,<from>-<to>...]
// ai-learn rewrites the whole entry, so a relearn drops any trim: record each one in the track's entry in
// scripts/circuits.mjs (Istanbul: x0.90 over s2150-2750, Lusail: x0.93 over s3450-3800 and s4250-4400) and re-apply it after the relearn.
import fs from 'node:fs';
const [id, fac, ranges] = process.argv.slice(2);
if (!id || !fac || !ranges) { console.error('usage: node scripts/pace-trim.mjs <track> <factor> <from>-<to>[,...]'); process.exit(1); }
const f = new URL('../src/tracks/aipaceMc.js', import.meta.url).pathname;
let s = fs.readFileSync(f, 'utf8');
const m = s.match(new RegExp(`(  ${id}: \\{ brake: [0-9.]+, seg: \\[)([^\\]]*)(\\])`));
if (!m) { console.error(`no ${id} entry in aipaceMc.js`); process.exit(1); }
const seg = m[2].split(',').map(Number);
const AI_SEG = 20;
for (const r of ranges.split(',')) {
  const [a, b] = r.split('-').map(Number);
  for (let i = Math.floor(a / AI_SEG); i <= Math.floor(b / AI_SEG); i++) seg[i] = +(seg[i] * Number(fac)).toFixed(3);
}
fs.writeFileSync(f, s.replace(m[0], m[1] + seg.join(', ') + m[3]));
console.log(`${id}: x${fac} over ${ranges}`);
