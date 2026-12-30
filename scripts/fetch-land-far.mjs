// Fetch the woods, scrub and water FAR out around a circuit (past what scripts/fetch-land.mjs keeps:
// 900 m) and write src/tracks/land/osm/<id>-far.js. They give the distant ground its canopy
// colour (a coarse far texture, src/land.js) and the stand-in trees their places (terrain.js).
//
//   node scripts/fetch-land-far.mjs <trackId> [<trackId> ...]     (or "all")
//
// Only forest, scrub and water (natural=water, waterway=riverbank: the lakes and rivers past the near raster, #345), and only the areas with no part within 900 m (the ones that reach in
// are already in the circuit's osm/<id>.js, whole), simplified to FAR_TOL m. Data (c)
// OpenStreetMap contributors, ODbL, via the Overpass API (cached in
// node_modules/.cache/osm/<id>-far.json). Map metres, as fetch-land.mjs.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { TRACKS } from '../src/tracks/index.js';
import { TrackPath } from '../src/trackPath.js';

const NEAR = 900; // m: what fetch-land.mjs covers
const FAR = 2500; // m from the centreline
const FAR_TOL = 10; // m: outline simplification
const R = 6371008.8, d2r = Math.PI / 180;
const WOODS = ['forest', 'scrub', 'water'];

const kindOf = (t) => (t.natural === 'water' || t.waterway === 'riverbank' ? 'water' : t.landuse === 'forest' || t.natural === 'wood' ? 'forest' : t.natural === 'scrub' || t.natural === 'heath' ? 'scrub' : null);

const ids = process.argv[2] === 'all' ? TRACKS.filter((t) => t.geo).map((t) => t.id) : process.argv.slice(2);
if (!ids.length) {
  console.error('Usage: node scripts/fetch-land-far.mjs <trackId ...|all>');
  process.exit(1);
}
for (const id of ids) await fetchFar(id);

async function fetchFar(id) {
  const def = TRACKS.find((t) => t.id === id);
  if (!def?.geo) throw new Error(`no track with geo: ${id}`);
  const { lat, lon, projLat = lat } = def.geo;
  const proj = (la, lo) => [(lo - lon) * d2r * R * Math.cos(projLat * d2r), (la - lat) * d2r * R];
  const P = new TrackPath({ ...def, city: undefined, elevation: undefined });
  const b = P.bounds();
  const toLat = (y) => lat + y / R / d2r, toLon = (x) => lon + x / (R * Math.cos(projLat * d2r)) / d2r;
  const pad = FAR + 100;
  const bbox = `${toLat(-b.maxZ - pad).toFixed(6)},${toLon(b.minX - pad).toFixed(6)},${toLat(-b.minZ + pad).toFixed(6)},${toLon(b.maxX + pad).toFixed(6)}`;

  const cacheDir = 'node_modules/.cache/osm';
  mkdirSync(cacheDir, { recursive: true });
  const cacheFile = `${cacheDir}/${id}-far.json`;
  let data;
  if (existsSync(cacheFile)) data = JSON.parse(readFileSync(cacheFile, 'utf8'));
  else {
    const query = `[out:json][timeout:300];
(
  way["landuse"="forest"](${bbox}); relation["landuse"="forest"]["type"="multipolygon"](${bbox});
  way["natural"~"^(wood|scrub|heath)$"](${bbox}); relation["natural"~"^(wood|scrub|heath)$"]["type"="multipolygon"](${bbox});
);
out body geom;`;
    data = await overpass(query, id);
    writeFileSync(cacheFile, JSON.stringify(data));
  }
  // the water, cached apart (the woods above are as they were fetched)
  const waterFile = `${cacheDir}/${id}-far-water.json`;
  let water;
  if (existsSync(waterFile)) water = JSON.parse(readFileSync(waterFile, 'utf8'));
  else {
    water = await overpass(`[out:json][timeout:300];
(
  way["natural"="water"](${bbox}); relation["natural"="water"]["type"="multipolygon"](${bbox});
  way["waterway"="riverbank"](${bbox}); relation["waterway"="riverbank"](${bbox});
);
out body geom;`, id);
    writeFileSync(waterFile, JSON.stringify(water));
  }
  data = { elements: [...data.elements, ...water.elements] };

  // distance from the centreline (spatial hash of its samples)
  const cell = 50, grid = new Map();
  for (let i = 0; i < P.N; i++) {
    const k = `${Math.floor(P.px[i] / cell)},${Math.floor(-P.pz[i] / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  const near = (x, y, r) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), n = Math.ceil(r / cell);
    for (let gx = cx - n; gx <= cx + n; gx++) {
      for (let gy = cy - n; gy <= cy + n; gy++) {
        for (const i of grid.get(`${gx},${gy}`) ?? []) if (Math.hypot(P.px[i] - x, -P.pz[i] - y) < r) return true;
      }
    }
    return false;
  };
  const centroid = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  // (every point of a ring, not every third: a thin wood can have its only near point missed)
  const anyNear = (pts, r) => pts.some(([x, y]) => near(x, y, r)) || near(...centroid(pts), r);
  const r1 = (v) => Math.round(v * 10) / 10;
  const ring = (geom) => geom.filter(Boolean).map((g) => proj(g.lat, g.lon));
  const closed = (r) => r.length > 3 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 0.01;
  const area = (pts) => Math.abs(pts.reduce((s, [x, y], k) => { const [x2, y2] = pts[(k + 1) % pts.length]; return s + x * y2 - x2 * y; }, 0) / 2);
  const joinRings = (members) => {
    const parts = members.map((m) => ring(m.geometry ?? [])).filter((r) => r.length > 1);
    const out = [];
    while (parts.length) {
      let cur = parts.shift();
      for (let changed = true; changed && !closed(cur); ) {
        changed = false;
        for (let k = 0; k < parts.length; k++) {
          const p = parts[k], e = cur[cur.length - 1];
          const same = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1]) < 0.05;
          if (same(e, p[0])) cur = [...cur, ...p.slice(1)];
          else if (same(e, p[p.length - 1])) cur = [...cur, ...p.slice(0, -1).reverse()];
          else continue;
          parts.splice(k, 1);
          changed = true;
          break;
        }
      }
      if (closed(cur)) out.push(cur);
    }
    return out;
  };

  const areas = [], stats = {};
  for (const e of data.elements) {
    const kind = kindOf(e.tags ?? {});
    if (!kind) continue;
    const rings = e.type === 'way' ? [ring(e.geometry ?? [])].filter(closed) : joinRings((e.members ?? []).filter((m) => m.role === 'outer'));
    const inners = e.type === 'way' ? [] : joinRings((e.members ?? []).filter((m) => m.role === 'inner')).filter((r) => area(r) >= 5000);
    for (const r of rings) {
      // (areas that reach within NEAR are in the circuit's own land file: not repeated here)
      if (area(r) < 8000 || anyNear(r, NEAR) || !anyNear(r, FAR)) continue;
      const holes = inners.filter((h) => inRing(r, h[0]));
      const flatRing = (x) => simplify(x, FAR_TOL).flat().map(r1);
      areas.push([kind, ...flatRing(r), ...holes.flatMap((h) => [null, ...flatRing(h)])]);
      stats[kind] = (stats[kind] ?? 0) + 1;
    }
  }
  const rows = areas.map((a) => `    [${a.map((v) => (typeof v === 'string' ? `'${v}'` : v === null ? 'null' : v)).join(', ')}],`).join('\n');
  writeFileSync(`src/tracks/land/osm/${id}-far.js`, `// Generated by scripts/fetch-land-far.mjs: do not edit by hand.
// ${def.name}: woods, scrub and water from ${NEAR} to ${FAR} m from the circuit from OpenStreetMap ((c) OpenStreetMap contributors, ODbL),
// in the track's map metres (+x east, +y north, origin on the start line); areas as in ./${id}.js.
// ${WOODS.map((k) => `${stats[k] ?? 0} ${k}`).join(', ')} areas.
export default {
  areas: [
${rows}
  ],
};
`);
  console.log(`${id}: ${data.elements.length} elements -> ${areas.length} areas (${Object.entries(stats).map(([k, v]) => `${k} ${v}`).join(', ')})`);
}

async function overpass(query, id) {
  const mirrors = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  for (let tries = 0; ; tries++) {
    const url = mirrors[tries % mirrors.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'User-Agent': 'vibe-gp-land-import/1.0', 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        signal: AbortSignal.timeout(320000),
      });
      if (r.ok) return await r.json();
      console.log(`  ${id}: ${url} -> ${r.status}`);
    } catch (e) {
      console.log(`  ${id}: ${url} -> ${e.message}`);
    }
    if (tries > 8) throw new Error(`Overpass failed for ${id}`);
    await new Promise((res) => setTimeout(res, 5000 * (tries + 1)));
  }
}

function inRing(pts, [x, y]) {
  let inside = false;
  for (let k = 0, j = pts.length - 1; k < pts.length; j = k++) {
    const [xi, yi] = pts[k], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const [fx, fy] = pts[0], [lx, ly] = pts[pts.length - 1];
  if (pts.length > 3 && Math.hypot(fx - lx, fy - ly) < 0.01) {
    let far = 0, fd = -1;
    pts.forEach(([x, y], k) => { const d = Math.hypot(x - fx, y - fy); if (d > fd) { fd = d; far = k; } });
    return [...simplify(pts.slice(0, far + 1), tol), ...simplify(pts.slice(far), tol).slice(1)];
  }
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, c] = stack.pop();
    let best = -1, bd = tol;
    const [ax, ay] = pts[a], [cx, cy] = pts[c];
    const L = Math.hypot(cx - ax, cy - ay) || 1e-9;
    for (let k = a + 1; k < c; k++) {
      const d = Math.abs((cx - ax) * (ay - pts[k][1]) - (ax - pts[k][0]) * (cy - ay)) / L;
      if (d > bd) { bd = d; best = k; }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([a, best], [best, c]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}
