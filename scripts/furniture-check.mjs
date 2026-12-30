// Check the trackside furniture (#187) on every circuit: the braking-distance boards, marshal posts
// and pit-lane signs that src/furniturePlan.js places.
//  - The marshal posts and pit-lane signs must all stand clear of the road, kerbs, run-off and
//    barriers of every section of the lap, and of the pit lane, its walls and garages.
//  - The braking boards (#234) stand beside the track, in front of the barrier: on the run-off they
//    must keep off every section's asphalt and kerbs, the pit lane (its walls, garages and the strip
//    between it and the track) and every barrier, and nothing may stand between them and the track
//    (no barrier between the track at their spot and any part of them: none behind the barrier). On
//    top of a barrier (where there's no run-off) they must not reach over any asphalt or kerb or
//    beyond the barrier's back face, and must stand over the wall's top. No board may overlap a post
//    or a sign.
//
//  - The fire-extinguisher posts and medical points beside the marshal posts stand beyond the barriers like the posts, clear of everything.
//  - The pit-entry warning boards (PIT 300/200/100 m before the lane) are braking-style boards: the same rules.
//
//   node scripts/furniture-check.mjs [trackId ...]       (default: all tracks; exits 1 on any failure)
//   VERBOSE=1 ...   also lists every braking zone and its boards
//
// The test here is independent of the one the placement uses (furniturePlan.js Clearance, a spatial
// hash with a margin): every item's footprint is sampled on a grid, and each point is tested by
// brute force against every centreline sample it lies abeam of (the asphalt, kerb and run-off out to
// that side's barrier), every pit-lane sample (the lane, its walls and garage block, and everything
// between it and the track) and every barrier segment. A point within MARGIN of any of them fails.
// The game's own plan also keeps the posts and signs clear of grandstands, buildings and floodlight
// masts (Track.buildFurniture), which only ever drops an item or moves it to another spot that passes
// the same placement test; the boards are the same in the game as here.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath, PIT, KERB_WIDTH, WALL_THICKNESS } = await import('../src/trackPath.js');
const { racingLine } = await import('../src/ai.js');
const { planFurniture, POST_EVERY, MARGIN, BOARD_DISTS, BOARD, WALL_TOP, MARKER_SHIFTS } = await import('../src/furniturePlan.js');
const { sectorBounds } = await import('../src/sectors.js');

const ids = process.argv.slice(2);
const defs = TRACKS.filter((t) => !ids.length || ids.includes(t.id));
const VERBOSE = !!process.env.VERBOSE;

/**
 * What a point is on, or null if it's clear: { what, by } (by: how far inside, m). board: a braking
 * board's point, which may stand on the run-off ('runoff') or over the barrier too ('wall').
 */
function hit(P, x, z, board = null) {
  let worst = null;
  const fail = (what, by) => {
    if (!worst || by > worst.by) worst = { what, by };
  };
  // every section of the lap the point is abeam of
  for (let i = 0; i < P.N; i++) {
    const dx = x - P.px[i], dz = z - P.pz[i];
    if (Math.abs(dx * P.tx[i] + dz * P.tz[i]) > P.ds * 0.75) continue;
    const lat = dx * P.leftX(i) + dz * P.leftZ(i), off = Math.abs(lat), left = lat > 0;
    const hw = P.hwI[i];
    const open = (left ? P.openL : P.openR)[i];
    const wall = left ? P.wallL[i] : P.wallR[i], tyre = left ? P.tyreL[i] : P.tyreR[i];
    const m = board === 'wall' ? 0 : MARGIN; // (over a barrier, off the kerb is enough: it's above the cars)
    if (off <= hw + m) fail('road', hw + m - off);
    else if (off <= hw + KERB_WIDTH + m) fail(P.surfaceAt(i, lat) === 'kerb' ? 'kerb' : 'verge by the kerb', hw + KERB_WIDTH + m - off);
    else if (board) continue; // a board may stand on the run-off and on the barrier: the segments below and the sightline test the rest
    else if (!open && off <= wall - WALL_THICKNESS / 2) fail(`run-off (${P.surfaceAt(i, lat)})`, wall + tyre + WALL_THICKNESS / 2 + MARGIN - off);
    else if (!open && off <= wall + tyre + WALL_THICKNESS / 2 + MARGIN) fail('barrier', wall + tyre + WALL_THICKNESS / 2 + MARGIN - off);
  }
  // the pit lane: its asphalt, walls and garages, and the strip between it and the track
  const pit = P.pit;
  if (pit) {
    for (let j = 0; j < pit.N; j++) {
      const dx = x - pit.px[j], dz = z - pit.pz[j];
      if (Math.abs(dx * pit.tx[j] + dz * pit.tz[j]) > pit.ds * 0.75) continue;
      const lat = (dx * pit.leftX(j) + dz * pit.leftZ(j)) * pit.outer;
      if (lat >= 0) {
        const lane = pit.outerHw(j), wall = lane + PIT.wallClear + WALL_THICKNESS;
        if (lat <= lane + MARGIN) fail('pit lane', lane + MARGIN - lat);
        else if (lat <= wall + MARGIN) fail('pit-lane wall', wall + MARGIN - lat);
        else if (pit.inGarage(j) && lat <= wall + pit.garageDepthAt(j) + MARGIN) fail('garage', wall + pit.garageDepthAt(j) + MARGIN - lat);
      } else {
        const between = Math.max(PIT.hw, Math.abs(pit.mainLat[j]));
        if (-lat <= PIT.hw + MARGIN) fail('pit lane', PIT.hw + MARGIN + lat);
        else if (-lat <= between + MARGIN) fail('between the pit lane and the track', between + MARGIN + lat);
      }
    }
  }
  // every barrier segment (the track's, the pit lane's, the walls closing the run-off at its ends)
  const S = P.seg;
  if (board !== 'wall') {
    for (let k = 0; k < S.n; k++) {
      const ex = S.bx[k] - S.ax[k], ez = S.bz[k] - S.az[k], l2 = ex * ex + ez * ez || 1;
      const t = Math.min(1, Math.max(0, ((x - S.ax[k]) * ex + (z - S.az[k]) * ez) / l2));
      const d = Math.hypot(x - S.ax[k] - ex * t, z - S.az[k] - ez * t);
      if (d <= WALL_THICKNESS / 2 + MARGIN) fail('barrier', WALL_THICKNESS / 2 + MARGIN - d);
    }
  }
  return worst;
}

/** Does the segment (ax, az)-(bx, bz) cross any barrier segment (its centreline, or within `pad` of it)? */
function crossesBarrier(P, ax, az, bx, bz, pad = 0) {
  const S = P.seg;
  for (let k = 0; k < S.n; k++) {
    // sample the sightline every 0.25 m against the segment, so a near miss within pad counts
    const ex = S.bx[k] - S.ax[k], ez = S.bz[k] - S.az[k], l2 = ex * ex + ez * ez || 1;
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.ceil(len / 0.25));
    // quick reject: the sightline's bounding box against the segment's
    if (Math.max(ax, bx) < Math.min(S.ax[k], S.bx[k]) - pad - 1 || Math.min(ax, bx) > Math.max(S.ax[k], S.bx[k]) + pad + 1) continue;
    if (Math.max(az, bz) < Math.min(S.az[k], S.bz[k]) - pad - 1 || Math.min(az, bz) > Math.max(S.az[k], S.bz[k]) + pad + 1) continue;
    for (let q = 0; q <= n; q++) {
      const x = ax + ((bx - ax) * q) / n, z = az + ((bz - az) * q) / n;
      const t = Math.min(1, Math.max(0, ((x - S.ax[k]) * ex + (z - S.az[k]) * ez) / l2));
      if (Math.hypot(x - S.ax[k] - ex * t, z - S.az[k] - ez * t) <= pad) return true;
    }
  }
  return false;
}

/** A braking board's own failures: behind (or through) a barrier, off its wall, too low over it. */
function boardFails(P, it) {
  const i = it.ground.i, side = Math.sign(it.ground.lat);
  const wall = (side > 0 ? P.wallL : P.wallR)[i], tyre = (side > 0 ? P.tyreL : P.tyreR)[i];
  // from the kerb's outer edge at its spot out to each point of it: no barrier on the way (on the
  // run-off: none within half a wall's thickness; on a wall: up to the wall's own track face)
  const edge = P.hwI[i] + 1.6;
  const ox = P.px[i] + P.leftX(i) * side * edge, oz = P.pz[i] + P.leftZ(i) * side * edge;
  for (const [x, z] of footprint(it)) {
    const lat = (x - P.px[i]) * P.leftX(i) + (z - P.pz[i]) * P.leftZ(i);
    if (it.mount === 'wall') {
      // on the barrier: not beyond its back face, and nothing between it and the track short of the wall's own face
      if (side * lat > wall + tyre + WALL_THICKNESS / 2 + 0.05) return `beyond the barrier's back face (${(side * lat - wall - tyre - WALL_THICKNESS / 2).toFixed(2)} m)`;
      const inX = x - P.leftX(i) * side * Math.max(0, side * lat - (wall - WALL_THICKNESS / 2) + 0.05), inZ = z - P.leftZ(i) * side * Math.max(0, side * lat - (wall - WALL_THICKNESS / 2) + 0.05);
      if (side * lat > edge && crossesBarrier(P, ox, oz, inX, inZ, WALL_THICKNESS / 2 - 0.05)) return 'a barrier between it and the track';
    } else if (crossesBarrier(P, ox, oz, x, z, WALL_THICKNESS / 2)) return 'behind or on a barrier';
  }
  if (it.mount === 'wall' && BOARD.wallBottom < WALL_TOP + 0.05) return 'lower than the wall it stands on';
  return null;
}

/** The footprint's sample points: a grid over the rectangle, edges included. */
function footprint(it) {
  const rx = it.fz, rz = -it.fx, pts = [];
  for (let a = -2; a <= 2; a++) {
    for (let b = -1; b <= 1; b++) {
      const u = (a / 2) * it.hw, v = b * it.hd;
      pts.push([it.x + rx * u + it.fx * v, it.z + rz * u + it.fz * v]);
    }
  }
  return pts;
}

/** Is (x, z) inside an item's footprint? */
function inside(it, x, z) {
  const dx = x - it.x, dz = z - it.z;
  return Math.abs(dx * it.fz - dz * it.fx) < it.hw && Math.abs(dx * it.fx + dz * it.fz) < it.hd;
}

let failures = 0;
const rows = [];
for (const def of defs) {
  const P = new TrackPath(def);
  const plan = planFurniture(P, racingLine(P));
  const low = planFurniture(P, racingLine(P), { postEvery: POST_EVERY * 2 });
  const bad = [];
  const where = (it) => (it.ground.i !== undefined ? `s=${(it.ground.i * P.ds).toFixed(0)}` : `lane s=${(it.ground.j * P.pit.ds).toFixed(0)}`);
  for (const it of [...plan.boards, ...plan.signs, ...plan.markers, ...plan.posts, ...plan.aids]) {
    const board = it.kind === 'board' || it.marker ? it.mount : null;
    for (const [x, z] of footprint(it)) {
      const h = hit(P, x, z, board);
      if (h) {
        bad.push(`${it.kind} ${it.face ?? it.n}${board ? ` (${board})` : ''} at ${where(it)}: ${h.what} (${h.by.toFixed(2)} m in)`);
        break;
      }
    }
    if (board) {
      const why = boardFails(P, it);
      if (why) bad.push(`board ${it.face} (${board}) at ${where(it)}: ${why}`);
      // no post or sign in its way (they stand beyond the barriers, so this is only ever a wall board's back)
      for (const o of [...plan.signs, ...plan.markers, ...plan.posts, ...plan.aids]) {
        if (o === it || Math.hypot(o.x - it.x, o.z - it.z) > 6) continue;
        if (footprint(it).some(([x, z]) => inside(o, x, z)) || footprint(o).some(([x, z]) => inside(it, x, z))) bad.push(`board ${it.face} at ${where(it)}: overlaps ${o.kind} ${o.face ?? o.n}`);
      }
    }
  }
  // the sector and timing-line markers: all three, within the furthest allowed shift of their line, on the right side of the road's far end
  if (plan.markers.length !== 3) bad.push(`${plan.markers.length} of 3 sector / timing markers placed (${plan.markers.map((m) => m.face).join(', ')})`);
  for (const m of plan.markers) if (Math.abs(m.shift) > Math.max(...MARKER_SHIFTS)) bad.push(`marker ${m.face} is ${m.shift} m from its line`);
  const [sb1, sb2] = sectorBounds(def.id, P.length);
  for (const [face, at] of [['timing', 0], ['sector1', sb1], ['sector2', sb2]]) {
    const m = plan.markers.find((o) => o.face === face);
    if (m && Math.abs(m.at - at) > 1e-6) bad.push(`marker ${face} was planned for s=${m.at.toFixed(0)}, the clock times it at ${at.toFixed(0)}`);
  }
  failures += bad.length;
  const perDist = BOARD_DISTS.map((d) => plan.boards.filter((b) => b.d === d).length);
  const withBoards = plan.zones.filter((z) => z.boards.length).length;
  // how far past the kerb's outer edge the run-off boards stand (their near edge): least / mean / most
  const offs = plan.boards.filter((b) => b.mount === 'runoff').map((b) => {
    const i = b.ground.i, far = Math.hypot(b.hw, 0) * 0; // (near edge: centre less its reach across)
    const reach = b.hw * Math.abs(b.fz * P.leftX(i) * -1 + -b.fx * P.leftZ(i) * -1) + b.hd * Math.abs(b.fx * P.leftX(i) + b.fz * P.leftZ(i));
    return Math.abs(b.ground.lat) - reach - P.hwI[i] - KERB_WIDTH + far;
  });
  const offTxt = offs.length ? `${Math.min(...offs).toFixed(1)}/${(offs.reduce((a, b) => a + b, 0) / offs.length).toFixed(1)}/${Math.max(...offs).toFixed(1)}` : '-';
  const nWarn = plan.boards.filter((b) => b.pitWarn).length;
  const nRun = plan.boards.filter((b) => b.mount === 'runoff').length;
  rows.push([def.id, plan.zones.length, withBoards, plan.boards.length - plan.turns.length - nWarn, perDist.join('/'), `${nRun}/${plan.boards.length - nRun}`, offTxt, plan.posts.length, low.posts.length, `${plan.turns.length}/${(def.corners ?? []).length}`, plan.signs.map((s) => s.face).join(' '), plan.boards.filter((b) => b.pitWarn).map((b) => b.pitWarn).join('/') || '-', `${plan.aids.filter((a) => a.kind === 'extinguisher').length}/${plan.aids.filter((a) => a.kind === 'medical').length}`, `${plan.markers.length}/3 (${Math.max(0, ...plan.markers.map((m) => Math.abs(m.shift)))})`, bad.length]);
  // the boards don't depend on the posts' spacing (the game's Low has the same ones as the headless races)
  if (JSON.stringify(low.boards) !== JSON.stringify(plan.boards)) { bad.push('boards differ on Low'); failures++; rows.at(-1)[14]++; }
  if (VERBOSE) {
    for (const z of plan.zones) {
      console.log(`  ${def.id} corner s=${(z.corner * P.ds).toFixed(0)} (${z.turn > 0 ? 'left' : 'right'}): ${(z.vTop * 3.6).toFixed(0)} -> ${(z.vLow * 3.6).toFixed(0)} km/h, braking from s=${(z.top * P.ds).toFixed(0)}; boards ${z.boards.join(' ') || '-'}${z.missed.length ? ` (no room: ${z.missed.join(' ')})` : ''}`);
    }
  }
  for (const b of bad) console.log(`  FAIL ${def.id}: ${b}`);
}

const head = ['track', 'zones', 'w/ boards', 'boards', '300/200/100/50', 'run-off/wall', 'off kerb (m)', 'posts', 'posts (Low)', 'turn boards/corners', 'pit signs', 'pit warn', 'fire/medical', 'markers (max shift m)', 'failures'];
const w = head.map((h, k) => Math.max(h.length, ...rows.map((r) => String(r[k]).length)));
const fmt = (r) => r.map((c, k) => String(c).padEnd(w[k])).join('  ');
console.log(fmt(head));
for (const r of rows) console.log(fmt(r));
const tot = (k) => rows.reduce((a, r) => a + r[k], 0);
const mounts = rows.reduce((a, r) => { const [x, y] = r[5].split('/').map(Number); return [a[0] + x, a[1] + y]; }, [0, 0]);
console.log(`\n${rows.length} tracks: ${tot(1)} major braking zones, ${tot(3)} braking boards and ${rows.reduce((a, r) => a + parseInt(r[9], 10), 0)} turn boards (${mounts[0]} on the run-off, ${mounts[1]} on a barrier), ${tot(7)} marshal posts (${tot(8)} on Low), ${rows.reduce((a, r) => a + r[10].split(' ').filter(Boolean).length, 0)} pit-lane signs, ${rows.reduce((a, r) => a + (r[11] === '-' ? 0 : r[11].split('/').length), 0)} pit-entry warning boards, ${rows.reduce((a, r) => a + +r[12].split('/')[0], 0)} extinguisher posts and ${rows.reduce((a, r) => a + +r[12].split('/')[1], 0)} medical points; ${failures} failures (boards on a road, kerb, the pit lane or behind a barrier; posts, signs, extinguishers or medical points on the road, run-off, barriers or pit lane)`);
process.exit(failures ? 1 : 0);
