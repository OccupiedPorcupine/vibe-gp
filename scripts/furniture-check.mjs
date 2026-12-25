// Check the trackside furniture (#187) on every circuit: the braking-distance boards, marshal posts
// and pit-lane signs that src/furniturePlan.js places must all stand clear of the road, kerbs,
// run-off and barriers of every section of the lap, and of the pit lane, its walls and garages.
//
//   node scripts/furniture-check.mjs [trackId ...]       (default: all tracks; exits 1 on any failure)
//   VERBOSE=1 ...   also lists every braking zone and its boards
//
// The test here is independent of the one the placement uses (furniturePlan.js Clearance, a spatial
// hash with a margin): every item's footprint is sampled on a grid, and each point is tested by
// brute force against every centreline sample it lies abeam of (the asphalt, kerb and run-off out to
// that side's barrier), every pit-lane sample (the lane, its walls and garage block, and everything
// between it and the track) and every barrier segment. A point within MARGIN of any of them fails.
// The game's own plan also keeps clear of grandstands, buildings and floodlight masts (Track
// .buildFurniture), which only ever drops an item or moves it to another spot that passes the
// same placement test.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath, PIT, KERB_WIDTH, WALL_THICKNESS } = await import('../src/trackPath.js');
const { racingLine } = await import('../src/ai.js');
const { planFurniture, POST_EVERY, MARGIN, BOARD_DISTS } = await import('../src/furniturePlan.js');

const ids = process.argv.slice(2);
const defs = TRACKS.filter((t) => !ids.length || ids.includes(t.id));
const VERBOSE = !!process.env.VERBOSE;

/** What a point is on, or null if it's clear: { what, by } (by: how far inside, m). */
function hit(P, x, z) {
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
    if (off <= hw + MARGIN) fail('road', hw + MARGIN - off);
    else if (off <= hw + KERB_WIDTH + MARGIN) fail(P.surfaceAt(i, lat) === 'kerb' ? 'kerb' : 'run-off', hw + KERB_WIDTH + MARGIN - off);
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
  for (let k = 0; k < S.n; k++) {
    const ex = S.bx[k] - S.ax[k], ez = S.bz[k] - S.az[k], l2 = ex * ex + ez * ez || 1;
    const t = Math.min(1, Math.max(0, ((x - S.ax[k]) * ex + (z - S.az[k]) * ez) / l2));
    const d = Math.hypot(x - S.ax[k] - ex * t, z - S.az[k] - ez * t);
    if (d <= WALL_THICKNESS / 2 + MARGIN) fail('barrier', WALL_THICKNESS / 2 + MARGIN - d);
  }
  return worst;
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

let failures = 0;
const rows = [];
for (const def of defs) {
  const P = new TrackPath(def);
  const plan = planFurniture(P, racingLine(P));
  const low = planFurniture(P, racingLine(P), { postEvery: POST_EVERY * 2 });
  const bad = [];
  for (const it of [...plan.boards, ...plan.signs, ...plan.posts]) {
    for (const [x, z] of footprint(it)) {
      const h = hit(P, x, z);
      if (h) {
        const s = it.ground.i !== undefined ? `s=${(it.ground.i * P.ds).toFixed(0)}` : `lane s=${(it.ground.j * P.pit.ds).toFixed(0)}`;
        bad.push(`${it.kind} ${it.face ?? it.n} at ${s}: ${h.what} (${h.by.toFixed(2)} m in)`);
        break;
      }
    }
  }
  failures += bad.length;
  const perDist = BOARD_DISTS.map((d) => plan.boards.filter((b) => b.d === d).length);
  const withBoards = plan.zones.filter((z) => z.boards.length).length;
  rows.push([def.id, plan.zones.length, withBoards, plan.boards.length, perDist.join('/'), plan.posts.length, low.posts.length, plan.signs.map((s) => s.face).join(' '), bad.length]);
  if (VERBOSE) {
    for (const z of plan.zones) {
      console.log(`  ${def.id} corner s=${(z.corner * P.ds).toFixed(0)} (${z.turn > 0 ? 'left' : 'right'}): ${(z.vTop * 3.6).toFixed(0)} -> ${(z.vLow * 3.6).toFixed(0)} km/h, braking from s=${(z.top * P.ds).toFixed(0)}; boards ${z.boards.join(' ') || '-'}${z.missed.length ? ` (no room: ${z.missed.join(' ')})` : ''}`);
    }
  }
  for (const b of bad) console.log(`  FAIL ${def.id}: ${b}`);
}

const head = ['track', 'zones', 'w/ boards', 'boards', '300/200/100/50', 'posts', 'posts (Low)', 'pit signs', 'on road/run-off/pit'];
const w = head.map((h, k) => Math.max(h.length, ...rows.map((r) => String(r[k]).length)));
const fmt = (r) => r.map((c, k) => String(c).padEnd(w[k])).join('  ');
console.log(fmt(head));
for (const r of rows) console.log(fmt(r));
const tot = (k) => rows.reduce((a, r) => a + r[k], 0);
console.log(`\n${rows.length} tracks: ${tot(1)} major braking zones, ${tot(3)} boards, ${tot(5)} marshal posts (${tot(6)} on Low), ${rows.reduce((a, r) => a + r[7].split(' ').filter(Boolean).length, 0)} pit-lane signs; ${failures} on the road, run-off, barriers or pit lane`);
process.exit(failures ? 1 : 0);
