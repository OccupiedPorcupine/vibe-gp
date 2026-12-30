// The pit building's upper floors (src/pitBuilding.js, #338): every circuit's tiers stand on the garage block's own footprint
// (the lane's outer wall line, garageDepthAt deep): setback + 3 m of depth at least left on every tier, tiers rising from the
// 8 m ground storey. The race sim never builds these meshes (only Track.buildPitLane does), so the digests can't move either.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { pitBuildingSpec, GENERIC_PIT } = await import('../src/pitBuilding.js');
const THREE = await import('three/webgpu');
const { buildPitStands, garageOpenings, buildGarageInteriors, buildExitLight } = await import('../src/pitInterior.js');
const { Builder } = await import('../src/cityscape.js');
const { PIT, WALL_THICKNESS } = await import('../src/trackPath.js');
const skippedExit = [];
let bad = 0, n = 0, stands = 0, exits = 0;
for (const def of TRACKS) {
  const P = new TrackPath(def);
  if (!P.pit || P.pit.garageEnd - P.pit.garageStart <= 0) { console.log(`${def.id.padEnd(14)} no garages`); continue; }
  const pit = P.pit, spec = pitBuildingSpec(def.id), j0 = Math.ceil(pit.garageStart / pit.ds), j1 = Math.floor(pit.garageEnd / pit.ds);
  let depth = Infinity;
  for (let j = j0; j <= j1; j++) depth = Math.min(depth, pit.garageDepthAt(j));
  let y = 8, why = '';
  for (const t of spec.tiers) {
    if (!(t.to > y)) why = `a tier tops at ${t.to}, not above ${y}`;
    if (t.setback + 3 > depth) why = `setback ${t.setback} leaves under 3 m of ${depth.toFixed(1)} m depth`;
    y = t.to;
  }
  n++;
  // the pit-wall stands (#338 (b)): every vertex within the wall's footprint in plan (the wall's lateral offset +-0.3, 0.4 m more on the
  // lane side for the roof), never on the track side
  const grp = new THREE.Group();
  const res = buildPitStands(P, pit, garageOpenings(pit, j0, j1), grp);
  stands += res.built;
  const wall = pit.side > 0 ? P.wallL : P.wallR;
  let sw = '';
  grp.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), z = pos.getZ(v), q = P.query(x, z), lat = Math.abs(q.lateral);
      if (lat < wall[q.i] - 0.3 - 0.02 || lat > wall[q.i] + 0.3 + 0.4 + 0.02) { sw = `a stand vertex at lateral ${lat.toFixed(2)} (wall ${wall[q.i].toFixed(2)})`; break; }
    }
  });
  if (sw && !why) why = sw;
  // (c): the interiors and the release lights stay behind the facade line; the exit light stands in the outer wall's footprint,
  // off the racing surface
  {
    const front = (j) => pit.outerHw(j) + PIT.wallClear, o = pit.outer;
    const at = (j, lat, y) => [pit.px[j] + pit.leftX(j) * o * lat, pit.py[j] + (y === 0 ? -1 : y), pit.pz[j] + pit.leftZ(j) * o * lat];
    const back = Array.from({ length: j1 - j0 + 1 }, (_, k) => pit.garageDepthAt(j0 + k));
    const Bs = new Builder(), Ls = new Builder();
    buildGarageInteriors(pit, at, front, back, j0, garageOpenings(pit, j0, j1), grp, Ls, Bs);
    const lateralOf = (Bd, f) => { if (!Bd.count) return; const pos = Bd.geometry().attributes.position; for (let v = 0; v < pos.count; v++) { const x = pos.getX(v), z = pos.getZ(v), qq = pit.query(x, z), l = qq.lateral * o; if (f(l, qq.j)) return `(${l.toFixed(2)} at j ${qq.j})`; } };
    const bad1 = lateralOf(Bs, (l, j) => l < front(j) - 0.04) || lateralOf(Ls, (l, j) => l < front(j) - 0.04);
    if (bad1 && !why) why = `interior or release light in front of the facade line ${bad1}`;
    const Be = new Builder(), Le = new Builder();
    const ex = buildExitLight(P, pit, Le, Be);
    if (!ex.built) skippedExit.push(`${def.id}: ${ex.why}`);
    else {
      const out = (l, j) => l < pit.outerHw(j) + PIT.wallClear - 0.03 || l > pit.outerHw(j) + PIT.wallClear + WALL_THICKNESS + 0.03;
      const bad2 = lateralOf(Be, out) || lateralOf(Le, out);
      if (bad2 && !why) why = `exit light outside the wall footprint ${bad2}`;
    }
    if (ex.built) exits++;
  }
  if (why) bad++;
  console.log(`${def.id.padEnd(14)} ${spec === GENERIC_PIT ? 'generic' : 'osm    '} top ${y} m, depth ${depth.toFixed(1)} m, garages ${(pit.garageEnd - pit.garageStart).toFixed(0)} m, stands ${res.built}/${res.built + res.skipped} ${why ? 'FAIL ' + why : 'ok'}`);
}
if (skippedExit.length) console.log('exit light skipped:\n  ' + skippedExit.join('\n  '));
console.log(bad ? `${bad} FAIL` : `pit-building: all ok (${n} circuits with garages, ${stands} stands, ${exits} exit lights)`);
process.exit(bad ? 1 : 0);
