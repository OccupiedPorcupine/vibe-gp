// Check every circuit's landmarks (src/tracks/landmarks/<id>.js, src/landmarks.js; issue #188) against its
// road: each item has to be built, and every part of it clear of the road, run-off, barriers and pit lane
// (the corridor the city's buildings keep out of, plus 1 m) and of the grandstands. A footprint over a
// tunnel stands on its roof, which is allowed. Also fails a `hide` or `footprint` that matches nothing
// (the OSM data moved under it).
//
//   node scripts/landmark-check.mjs [trackId ...]      (default: every circuit with a landmark file)
//
// Pure data, no browser: the plans of src/cityscape.js (planBuildings) and src/landmarks.js (planLandmarks)
// on the real track, land and stands. Exits 1 on any failure.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
// the grandstands' ad boards draw on a canvas: a stand-in that draws nothing (only their footprints matter here)
globalThis.document ??= {
  createElement: () => ({
    getContext: () => new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 0 }) : () => {}), set: () => true }),
    width: 0, height: 0,
  }),
};
const THREE = await import('three/webgpu');
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { TerrainField } = await import('../src/terrain.js');
const { LandMap } = await import('../src/land.js');
const { buildGrandstands } = await import('../src/grandstands.js');
const { planBuildings, Corridor, densify } = await import('../src/cityscape.js');
const { planLandmarks } = await import('../src/landmarks.js');

const ids = process.argv.slice(2);
const defs = TRACKS.filter((t) => t.loadLandmarks && (!ids.length || ids.includes(t.id)));
if (ids.length && defs.length < ids.length) console.log(`no landmark file: ${ids.filter((i) => !defs.some((d) => d.id === i)).join(', ')}`);
let failed = 0;
for (let def of defs) {
  const [osm, city, lm] = await Promise.all([def.loadLandOsm?.(), def.loadCity?.(), def.loadLandmarks()]);
  def = { ...def, landOsm: osm?.default, landmarks: lm.default, ...(city && { city: city.default }) };
  const P = new TrackPath(def);
  const field = new TerrainField(P);
  const land = def.landOsm || def.land?.areas ? new LandMap(P, def, field) : null;
  field.land = land;
  let stands = [];
  try {
    stands = buildGrandstands(P, new THREE.Group(), land);
  } catch (e) {
    console.log(`(grandstands not checked: ${e.message})`);
  }
  // the buildings as buildCityscape plans them (a circuit without a city file: its OSM land buildings)
  const cdef = def.city ? def : { ...def, city: { buildings: def.landOsm?.buildings ?? [], walls: [] } };
  const { list, matchers, stats } = planBuildings(P, cdef, stands);
  const plan = planLandmarks(P, def, land);
  // margins: the outline is clear of the corridor widened by this much more (m)
  const LEVELS = [0, 2, 5, 10];
  const corrs = LEVELS.map((m) => new Corridor(P, 1.0 + m));
  const inStand = (x, z) => stands.some((f) => {
    const a = (x - f.ox) * f.ax + (z - f.oz) * f.az, d = (x - f.ox) * f.dx + (z - f.oz) * f.dz;
    return Math.abs(a) < f.L / 2 && d > 0 && d < f.depth;
  });
  const tunnelOk = (pr) => pr.i >= 0 && P.tunnels.some(([s0, s1]) => pr.i * P.ds >= s0 - 6 && pr.i * P.ds <= s1 + 6);
  // { clear, margin, stand } of an outline (world xz); over a tunnel: those points don't count
  const judge = (outline, tunnel = false) => {
    const pts = densify(outline, 1);
    const hits = (c) => pts.filter(([x, z]) => {
      const pr = c.probe(x, z);
      return pr && !(tunnel && tunnelOk(pr));
    }).length;
    const bad = hits(corrs[0]);
    let margin = 0;
    for (let k = 1; k < LEVELS.length && !bad; k++) if (!hits(corrs[k])) margin = LEVELS[k];
    return { bad, margin, stand: pts.filter(([x, z]) => inStand(x, z)).length };
  };
  console.log(`== ${def.name} (${def.id}): ${stands.length} stands; buildings ${stats.total}, ${stats.hidden} hidden, ${stats.landmark} reshaped`);
  const rows = [];
  const fail = (name, why) => {
    rows.push([name, 'FAIL', why]);
    failed++;
  };
  for (const h of def.landmarks.hide ?? []) {
    if (!matchers.used.get(h)) fail(h.name ?? `hide ${JSON.stringify(h.at ?? h.pts[0])}`, 'matches no building');
    else rows.push([h.name ?? 'hide', 'ok', `${matchers.used.get(h)} building(s) hidden`]);
  }
  for (const it of def.landmarks.items ?? []) {
    if (it.kind === 'footprint') {
      if (!matchers.used.get(it)) {
        fail(it.name, 'its `at` is in no building');
        continue;
      }
      const mine = list.filter((b) => b.lm === it);
      if (!mine.length) {
        fail(it.name, 'its building was dropped (in the corridor or on a stand)');
        continue;
      }
      const j = mine.map((b) => ({ ...judge(b.pts, b.tunnel), tunnel: b.tunnel }));
      const bad = j.reduce((s, x) => s + x.bad, 0), st = j.reduce((s, x) => s + x.stand, 0);
      const margin = Math.min(...j.map((x) => x.margin));
      const note = `${mine.length > 1 ? `${mine.length} steps, ` : ''}${j.some((x) => x.tunnel) ? 'on the tunnel roof, ' : ''}clear by ${margin ? `${margin}+` : '<2'} m`;
      if (bad || st) fail(it.name, `${bad} outline points in the corridor, ${st} on a stand`);
      else rows.push([it.name, 'ok', note]);
      continue;
    }
    if (it.kind === 'yachts') {
      const ys = plan.yachts, ps = plan.pontoons;
      if (!ys.length) {
        fail(it.name, 'no yacht placed');
        continue;
      }
      const jy = ys.map((y) => judge(y.outline)), jp = ps.map((p) => judge(p.pts));
      const bad = [...jy, ...jp].filter((x) => x.bad || x.stand).length;
      const margin = Math.min(...[...jy, ...jp].map((x) => x.margin));
      const dry = ys.filter((y) => densify(y.outline, 1.5).some(([x, z]) => !(land.waterAt(x, z)?.w > 0.5))).length;
      const lens = ys.map((y) => y.L);
      if (bad || dry) fail(it.name, `${bad} hulls / pontoons in the corridor or on a stand, ${dry} hulls partly on land`);
      else rows.push([it.name, 'ok', `${ys.length} yachts (${Math.min(...lens).toFixed(0)}-${Math.max(...lens).toFixed(0)} m), ${ps.length} pontoons, clear by ${margin ? `${margin}+` : '<2'} m`]);
      continue;
    }
    const parts = plan.parts.filter((p) => p.it === it), dropped = plan.dropped.filter((d) => d.name === it.name);
    for (const d of dropped) fail(it.name, `left out: ${d.why}`);
    if (!parts.length && !dropped.length) {
      fail(it.name, 'not placed');
      continue;
    }
    if (!parts.length) continue;
    const j = parts.map((p) => judge(p.outline));
    const bad = j.reduce((s, x) => s + x.bad + x.stand, 0), margin = Math.min(...j.map((x) => x.margin));
    if (bad) fail(it.name, `${bad} outline points in the corridor or on a stand`);
    else if (!dropped.length) rows.push([it.name, 'ok', `${parts.length > 1 ? `${parts.length} parts, ` : ''}clear by ${margin ? `${margin}+` : '<2'} m${it.kind === 'rock' ? `; ${matchers.used.get(it) ?? 0} buildings on it` : ''}`]);
  }
  const wName = Math.max(...rows.map((r) => r[0].length));
  for (const [name, st, why] of rows) console.log(`  ${name.padEnd(wName)}  ${st.padEnd(4)}  ${why}`);
}
console.log(failed ? `FAIL: ${failed} problem(s)` : 'landmarks: all clear');
process.exit(failed ? 1 : 0);
