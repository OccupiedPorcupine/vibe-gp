// Road width along a lap, measured off aerial imagery (Esri World Imagery, zoom 19: ~0.18 m a
// pixel at 52 deg N). Research tool for issue #131: where OSM has no `width` tags and no road
// surface polygons, the painted edge lines in the imagery are the next best source.
//
//   node scripts/research/aerial-width.mjs <track> [--release N] [--zoom 19] [--block 25] [--strips dir] [--from m --to m] [--lines] [--asphalt 150]
//
// 1. The imagery is straightened along the track's centreline (src/tracks/<id>.js projected
//    back to lat/lon through its `geo`): a row every 0.5 m of lap, 0.1 m pixels across, HALF m
//    either side. Cached in node_modules/.cache/aerial/<id>-<geometry hash>-<release>.rgb.
// 2. The road's edges: rows averaged over 6 m of lap (the painted edge lines and the kerbs run
//    along the road, so they stay sharp while the asphalt's noise averages out), then on each
//    side, out from the centre, the first place the asphalt ends: a band >= 0.2 m clearly
//    brighter than the asphalt (the white line, a kerb's white blocks, light run-off), or
//    coloured (grass, painted run-off, gravel), or much darker (a wall's shadow). Its inner
//    side is the edge. Rows where the centre itself is not asphalt (cloud, a bridge's shadow)
//    are skipped. --asphalt N: the brightest the asphalt may be (default 150; Zandvoort's pale
//    asphalt in the Dutch orthophoto needs 215).
// 3. Per block of lap metres: median left / right offsets and width, and how many rows found
//    both edges. --strips writes the straightened imagery in 250 m pieces (lap running up the
//    page, the left of the road on the left) with the found edges (red / blue), the game's
//    current road edges (yellow) and a tick every metre across (white, longer every 5 m), to
//    check the detection by eye.
//
// --lines: instead of 2.-3., the width between the two painted edge lines' centres, per block
// (--block 10 suits it): the median brightness across the road over the block, the asphalt its
// darkest 3 m within 6 m of the centreline, and either side the first brightness peak beyond the
// asphalt (sub-pixel). Where the imagery is zoom 18 (~0.5 m a pixel; Esri has no zoom 19 at
// Suzuka) the threshold edges of 2. read ~1 m inside the blurred lines; their peaks don't move.
//
// --release N: an Esri World Imagery Wayback release (an older capture, where the current one is
// cloudy); the list is https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json
// The imagery itself is not kept in the repo; only the widths read off it.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} rect() {} };
const { TRACKS } = await import('../../src/tracks/index.js');
const { TrackPath } = await import('../../src/trackPath.js');

const args = process.argv.slice(2);
const id = args[0];
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const HALF = +opt('half', 22), STRIPS = opt('strips', null), Z = +opt('zoom', 19), BLOCK = +opt('block', 25);
const RELEASE = opt('release', null), ASPHALT = +opt('asphalt', 150);
const def = TRACKS.find((t) => t.id === id);
if (!def) throw new Error(`no track ${id}`);
const P = new TrackPath(def);
const L = P.length;
const FROM = +opt('from', 0), TO = Math.min(L, +opt('to', L));
const R = 6371008.8, d2r = Math.PI / 180, { lat: lat0, lon: lon0, projLat = lat0 } = def.geo;
const toGeo = (x, z) => [lat0 + -z / R / d2r, lon0 + x / (R * Math.cos(projLat * d2r)) / d2r];

// ---- tiles
const cache = 'node_modules/.cache/aerial';
mkdirSync(cache, { recursive: true });
const tileUrl = (tx, ty) => RELEASE
  ? `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/${RELEASE}/${Z}/${ty}/${tx}`
  : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${Z}/${ty}/${tx}`;
const tiles = new Map();
const N2 = 2 ** Z;
async function tile(tx, ty) {
  const k = `${tx}_${ty}`;
  if (tiles.has(k)) return tiles.get(k);
  const f = `${cache}/${RELEASE ?? 'live'}_${Z}_${k}.jpg`;
  if (!existsSync(f)) {
    for (let t = 0; ; t++) {
      const r = await fetch(tileUrl(tx, ty), { headers: { 'User-Agent': 'vibe-gp-track-import/1.0' } }); // a release's redirect goes to the one it repeats
      if (r.ok && /image/.test(r.headers.get('content-type') ?? '')) { writeFileSync(f, Buffer.from(await r.arrayBuffer())); break; }
      if (t > 4) throw new Error(`tile ${k}: ${r.status}`);
      await new Promise((res) => setTimeout(res, 2000 * (t + 1)));
    }
  }
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 22 });
  tiles.set(k, raw);
  return raw;
}
const merc = (lat, lon) => {
  const r = lat * d2r;
  return [((lon + 180) / 360) * N2 * 256, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N2 * 256];
};
async function px(lat, lon, out, o) {
  const [X, Y] = merc(lat, lon);
  const x0 = Math.floor(X - 0.5), y0 = Math.floor(Y - 0.5), fx = X - 0.5 - x0, fy = Y - 0.5 - y0;
  const acc = [0, 0, 0];
  for (const [dx, dy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
    const gx = x0 + dx, gy = y0 + dy, t = await tile(gx >> 8, gy >> 8), q = ((gy & 255) * 256 + (gx & 255)) * 3;
    for (let c = 0; c < 3; c++) acc[c] += t[q + c] * w;
  }
  for (let c = 0; c < 3; c++) out[o + c] = Math.round(acc[c]);
}

// ---- 1. the straightened imagery: row r is lap metre r * DS, column k is offset HALF - k * RES (left first)
const DS = 0.5, RES = 0.1, M = Math.round((2 * HALF) / RES) + 1, ROWS = Math.floor(L / DS);
// keyed by the geometry too: the straightened strip follows the centreline, so a changed track file needs a new one
const geo = createHash('md5').update(JSON.stringify(def.points)).digest('hex').slice(0, 8);
const rgbFile = `${cache}/${id}-${geo}-${RELEASE ?? 'live'}-${Z}-${HALF}.rgb`;
let img;
if (existsSync(rgbFile)) img = readFileSync(rgbFile);
else {
  img = Buffer.alloc(ROWS * M * 3);
  for (let r = 0; r < ROWS; r++) {
    const s = r * DS, f = s / P.ds, i0 = Math.floor(f) % P.N, i1 = (i0 + 1) % P.N, t = f - Math.floor(f);
    const x = P.px[i0] + (P.px[i1] - P.px[i0]) * t, z = P.pz[i0] + (P.pz[i1] - P.pz[i0]) * t;
    // left normal (heading forward = (sin, cos) in x/z, so left = (cos, -sin) = (tz, -tx))
    const nx = P.tz[i0], nz = -P.tx[i0];
    for (let k = 0; k < M; k++) {
      const o = HALF - k * RES;
      await px(...toGeo(x + nx * o, z + nz * o), img, (r * M + k) * 3);
    }
    if (r % 2000 === 0) process.stderr.write(`  ${s.toFixed(0)} m\r`);
  }
  writeFileSync(rgbFile, img);
}

if (args.includes('--lines')) {
  const C = (M - 1) / 2, lumAt = (r, k) => { const q = (r * M + k) * 3; return 0.299 * img[q] + 0.587 * img[q + 1] + 0.114 * img[q + 2]; };
  const blocks = [];
  console.log(`${def.name}: lap ${L.toFixed(0)} m (true); game width ${def.width}; imagery ${RELEASE ? `Wayback release ${RELEASE}` : 'current'}, zoom ${Z}; edge line to edge line`);
  console.log('   from    to  legacy  left  right  width');
  for (let b = FROM; b + BLOCK <= TO; b += BLOCK) {
    const r0 = Math.floor(b / DS), r1 = Math.floor((b + BLOCK) / DS), p = [];
    for (let k = 0; k < M; k++) { const v = []; for (let r = r0; r < r1; r++) v.push(lumAt(r, k)); v.sort((x, y) => x - y); p.push(v[v.length >> 1]); }
    const ps = p.map((_, k) => (p[Math.max(0, k - 1)] + p[k] + p[Math.min(M - 1, k + 1)]) / 3);
    let best = Infinity, bc = C;
    for (let k = C - 60; k <= C + 60; k++) { let m = 0; for (let j = -15; j <= 15; j++) m += ps[k + j]; if (m < best) { best = m; bc = k; } }
    const aL = best / 31;
    const side = (dir) => { // dir -1: towards column 0, the left
      let k = bc;
      while (k > 2 && k < M - 3 && ps[k] < aL + 18) k += dir;
      if (k <= 2 || k >= M - 3) return null;
      let pk = k;
      for (let j = 0; j < 12 && pk + dir > 1 && pk + dir < M - 2; j++) { const n = k + dir * j; if (ps[n] > ps[pk]) pk = n; }
      if (ps[pk] < aL + 30) return null;
      const a = ps[pk - 1], b0 = ps[pk], c = ps[pk + 1], d = (a - c) / (2 * (a - 2 * b0 + c) || 1);
      return dir * (pk + d - C) * RES; // metres out from the centreline on that side
    };
    const l = side(-1), r = side(1), w = l !== null && r !== null ? l + r : null;
    blocks.push({ from: b, to: b + BLOCK, legacy: +P.legacyAt(b + BLOCK / 2).toFixed(0), l, r, w });
    console.log(`${String(b).padStart(7)} ${String(b + BLOCK).padStart(5)} ${P.legacyAt(b + BLOCK / 2).toFixed(0).padStart(7)} ${l?.toFixed(1).padStart(5) ?? '    -'} ${r?.toFixed(1).padStart(6) ?? '     -'} ${w?.toFixed(1).padStart(6) ?? '     -'}`);
  }
  if (opt('json', null)) writeFileSync(opt('json'), JSON.stringify({ track: id, release: RELEASE, zoom: Z, lines: true, blocks }));
  process.exit(0);
}

// ---- 2. edges
const lum = new Float32Array(ROWS * M), sat = new Float32Array(ROWS * M), hueG = new Float32Array(ROWS * M);
for (let q = 0; q < ROWS * M; q++) {
  const r = img[q * 3], g = img[q * 3 + 1], b = img[q * 3 + 2];
  lum[q] = 0.299 * r + 0.587 * g + 0.114 * b;
  sat[q] = Math.max(r, g, b) - Math.min(r, g, b);
  hueG[q] = g - (r + b) / 2; // green-ness
}
const AVG = Math.round(6 / DS / 2); // rows either side
const c = (M - 1) / 2;
const edges = []; // per row: { s, l, r } (m from the centreline, left +, right as a positive distance)
for (let r = Math.floor(FROM / DS); r < Math.floor(TO / DS); r++) {
  // per column, the median over the rows (painted lines across the road, a car, a shadow: a row or two)
  const L_ = new Float32Array(M), S_ = new Float32Array(M), G_ = new Float32Array(M);
  const rowsAt = [];
  for (let d = -AVG; d <= AVG; d++) rowsAt.push(((r + d) % ROWS + ROWS) % ROWS);
  const medOf = (arr, k) => { const v = rowsAt.map((rr) => arr[rr * M + k]).sort((a, b) => a - b); return v[v.length >> 1]; };
  for (let k = 0; k < M; k++) { L_[k] = medOf(lum, k); S_[k] = medOf(sat, k); G_[k] = medOf(hueG, k); }
  // the asphalt: the middle of the road (+-3 m), its median brightness and colour
  const mid = (arr) => [...arr.slice(c - 30, c + 31)].sort((a, b) => a - b)[30];
  const aL = mid(L_), aS = mid(S_), aG = mid(G_);
  const ok = aL < ASPHALT && aS < 40; // cloud, or not asphalt under the centreline
  const side = (dir) => {
    if (!ok) return null;
    const bright = (k) => L_[k] > aL + Math.max(22, aL * 0.25) && G_[k] <= aG + 10;
    const other = (k) => G_[k] > aG + 12 || S_[k] > aS + 22 || L_[k] < aL * 0.55; // grass, paint, gravel, shadow
    for (let j = 25; j < c - 3; j++) { // from 2.5 m out
      const k = c + dir * j;
      if (bright(k) && bright(k + dir)) {
        // the painted line: its outer side is the road's edge; a wide bright band (light run-off,
        // concrete) has no line to find, so its inner side
        let e = j;
        while (e + 1 < c - 1 && bright(c + dir * (e + 1))) e++;
        return ((e - j + 1) * RES <= 0.8 ? e + 1 : j) * RES;
      }
      if (other(k) && other(k + dir) && other(k + 2 * dir)) return j * RES;
    }
    return null;
  };
  // dir -1 is towards column 0, the left
  edges.push({ s: r * DS, l: side(-1), r: side(1) });
}

const med = (a) => { const b = a.filter((v) => v !== null).sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
const corners = (def.corners ?? []).map((cn) => {
  const [x, y] = def.points[cn.at];
  let bi = 0, bd = Infinity;
  for (let i = 0; i < P.N; i++) { const d = Math.hypot(P.px[i] - x, P.pz[i] + y); if (d < bd) { bd = d; bi = i; } }
  return { name: cn.name, s: bi * P.ds };
});
console.log(`${def.name}: lap ${L.toFixed(0)} m (true), legacy ${P.legacyLength.toFixed(0)} m; game width ${def.width}; imagery ${RELEASE ? `Wayback release ${RELEASE}` : 'current'}`);
console.log('   from    to  legacy  left  right  width  ok/rows  corner');
const out = [];
for (let b = FROM; b < TO; b += BLOCK) {
  const rs = edges.filter((e) => e.s >= b && e.s < b + BLOCK);
  const both = rs.filter((e) => e.l !== null && e.r !== null);
  const w = med(both.map((e) => e.l + e.r)), l = med(rs.map((e) => e.l)), r = med(rs.map((e) => e.r));
  const cn = corners.filter((k) => k.s >= b && k.s < b + BLOCK).map((k) => k.name).join(', ');
  out.push({ from: b, to: b + BLOCK, legacy: +P.legacyAt(b + BLOCK / 2).toFixed(0), l, r, w, ok: both.length, n: rs.length });
  console.log(`${String(b).padStart(7)} ${String(b + BLOCK).padStart(5)} ${P.legacyAt(b + BLOCK / 2).toFixed(0).padStart(7)} ${l?.toFixed(1).padStart(5) ?? '    -'} ${r?.toFixed(1).padStart(6) ?? '     -'} ${w?.toFixed(1).padStart(6) ?? '     -'}  ${String(both.length).padStart(3)}/${String(rs.length).padEnd(3)}  ${cn}`);
}
if (opt('json', null)) writeFileSync(opt('json'), JSON.stringify({ track: id, release: RELEASE, blocks: out, edges }));

if (STRIPS) {
  mkdirSync(STRIPS, { recursive: true });
  const PER = Math.round(250 / DS), hw = def.width / 2;
  const byRow = new Map(edges.map((e) => [Math.round(e.s / DS), e]));
  for (let r0 = Math.floor(FROM / DS); r0 < Math.floor(TO / DS); r0 += PER) {
    const H = Math.min(PER, ROWS - r0), buf = Buffer.alloc(M * H * 3);
    for (let y = 0; y < H; y++) {
      const r = r0 + y, Y = H - 1 - y; // the lap runs up the page
      img.copy(buf, Y * M * 3, r * M * 3, (r + 1) * M * 3);
      const put = (o, col) => { const k = Math.round((HALF - o) / RES); if (k >= 0 && k < M) buf.set(col, (Y * M + k) * 3); };
      const e = byRow.get(r);
      if (e?.l != null) put(e.l, [255, 0, 0]);
      if (e?.r != null) put(-e.r, [0, 140, 255]);
      if (y % 4 === 0) { put(hw, [255, 230, 0]); put(-hw, [255, 230, 0]); }
      // a metre scale along the top of each 50 m
      if (y % 100 < (y % 100 === 0 ? 1 : 0) + 0) {}
      if (y % 100 < 6) for (let m = -HALF; m <= HALF; m++) if (y % 100 < (m % 5 === 0 ? 6 : 2)) put(m, [255, 255, 255]);
    }
    const f = `${STRIPS}/${id}-${String(Math.round(r0 * DS)).padStart(4, '0')}.png`;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${M}x${H}`, '-i', '-', f], { input: buf });
  }
  console.log(`strips in ${STRIPS}`);
}
