// Road width along a lap from OSM road-surface polygons (area:highway=raceway), for the survey of
// issue #131. Research only: prints the width per stretch where the lap's centreline is inside a
// polygon (walking out either side until it leaves it).
//
//   node scripts/research/polygon-width.mjs <track> <overpass.json (out geom)> [--block 100]
globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} rect() {} };
import { readFileSync } from 'node:fs';
const { TRACKS } = await import('../../src/tracks/index.js');
const { TrackPath } = await import('../../src/trackPath.js');
const [id, file] = process.argv.slice(2);
const i = process.argv.indexOf('--block'), BLOCK = i > 0 ? +process.argv[i + 1] : 100;
const def = TRACKS.find((t) => t.id === id);
const P = new TrackPath(def);
const R = 6371008.8, d2r = Math.PI / 180, { lat: lat0, lon: lon0, projLat } = def.geo;
const toXZ = (la, lo) => [(lo - lon0) * d2r * R * Math.cos(projLat * d2r), -(la - lat0) * d2r * R];
const rings = [];
for (const e of JSON.parse(readFileSync(file, 'utf8')).elements) {
  if (e.type === 'way' && e.geometry) rings.push(e.geometry.map((g) => toXZ(g.lat, g.lon)));
  if (e.type === 'relation') {
    // join member ways into rings (even-odd makes inner/outer roles unnecessary)
    const segs = e.members.filter((m) => m.geometry).map((m) => m.geometry.map((g) => toXZ(g.lat, g.lon)));
    const key = (p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
    while (segs.length) {
      let ring = segs.shift();
      for (let guard = 0; key(ring[0]) !== key(ring[ring.length - 1]) && guard < 1000; guard++) {
        const end = key(ring[ring.length - 1]);
        const k = segs.findIndex((s) => key(s[0]) === end || key(s[s.length - 1]) === end);
        if (k < 0) break;
        const s = segs.splice(k, 1)[0];
        ring = ring.concat(key(s[0]) === end ? s.slice(1) : s.reverse().slice(1));
      }
      rings.push(ring);
    }
  }
}
const inside = (x, z) => {
  let c = false;
  for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
    const [xa, za] = r[a], [xb, zb] = r[b];
    if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za) + xa) c = !c;
  }
  return c;
};
const rows = [];
for (let s = 0; s < P.length; s += 5) {
  const k = P.wrap(Math.round(s / P.ds)), x = P.px[k], z = P.pz[k], nx = P.tz[k], nz = -P.tx[k];
  if (!inside(x, z)) { rows.push({ s, w: null }); continue; }
  const out = (dir) => { let o = 0; while (o < 60 && inside(x + nx * dir * (o + 0.25), z + nz * dir * (o + 0.25))) o += 0.25; return o; };
  const l = out(1), r = out(-1);
  rows.push({ s, w: l < 60 && r < 60 ? l + r : null });
}
const med = (a) => { const b = a.filter((v) => v !== null).sort((p, q) => p - q); return b.length ? b[b.length >> 1] : null; };
const all = rows.map((r) => r.w).filter((v) => v !== null).sort((a, b) => a - b);
const q = (f) => all[Math.min(all.length - 1, Math.floor(f * all.length))];
console.log(`${def.name}: ${rings.length} rings, centreline inside on ${((all.length / rows.length) * 100).toFixed(0)}% of the lap; width p10 ${q(0.1)?.toFixed(1)} median ${q(0.5)?.toFixed(1)} p90 ${q(0.9)?.toFixed(1)} max ${q(0.99)?.toFixed(1)} (game ${def.width})`);
const corners = (def.corners ?? []).map((cn) => {
  const [px, py] = def.points[cn.at]; return { name: cn.name, s: P.query(px, -py).s };
});
for (let b = 0; b < P.length; b += BLOCK) {
  const w = med(rows.filter((r) => r.s >= b && r.s < b + BLOCK).map((r) => r.w));
  const cn = corners.filter((c) => c.s >= b && c.s < b + BLOCK).map((c) => c.name).join(', ');
  console.log(`${String(b).padStart(6)} ${w === null ? '    -' : w.toFixed(1).padStart(5)}  ${cn}`);
}
