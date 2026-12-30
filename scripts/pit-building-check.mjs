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
const { buildPitStands, garageOpenings } = await import('../src/pitInterior.js');
let bad = 0, n = 0, stands = 0;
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
  if (why) bad++;
  console.log(`${def.id.padEnd(14)} ${spec === GENERIC_PIT ? 'generic' : 'osm    '} top ${y} m, depth ${depth.toFixed(1)} m, garages ${(pit.garageEnd - pit.garageStart).toFixed(0)} m, stands ${res.built}/${res.built + res.skipped} ${why ? 'FAIL ' + why : 'ok'}`);
}
console.log(bad ? `${bad} FAIL` : `pit-building: all ok (${n} circuits with garages, ${stands} stands)`);
process.exit(bad ? 1 : 0);
