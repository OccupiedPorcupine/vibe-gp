// Spectator grandstands: placed opposite the pits on the start straight and on the
// outside of the biggest corners wherever there's room, each a stepped concrete stand
// with coloured seats, a cantilevered roof, sponsor fascias and an instanced crowd.
import { MOBILE } from './quality.js';
import * as THREE from 'three/webgpu';
import {
  color, float, vec2, vec3, uv, mix, step, fract, floor, abs, sin, time, attribute, positionLocal, positionWorld, cameraPosition, length, smoothstep, hash, bumpMap, max, normalLocal, transformDirection, modelWorldMatrix,
} from 'three/tsl';
import { ribbonGeometry } from './geometry.js';
import { mergeGeometries } from './barriers.js';
import { adBoardColor } from './ads.js';
import { PIT } from './trackPath.js';
import { simpleMaterial, tnoise, wallAlong } from './materials.js';

const ROW_DEPTH = 0.85, ROW_RISE = 0.42, FRONT = 1.6; // front wall height above the floor
const SEAT_PITCH = 0.55;
const AISLE_EVERY = 14, AISLE_WIDTH = 1.2;
const SETBACK = 7; // gap from the barrier's concrete to the stand front (m)
const PLINTH = 4; // structure reaches this far below the floor

// shirt colours: team colours, flag colours and plenty of everyday ones
const SHIRTS = [0xe10600, 0xdc0000, 0x1e41ff, 0x0b1f4b, 0xff8000, 0xf2f2f2, 0x111111, 0xf2c200, 0x6b6b6b,
  0x2e7d32, 0x88c5ff, 0xc2185b, 0xffffff, 0x203a72, 0x8d6e63];
const PANTS = [0x1c2433, 0x111111, 0x2f3b52, 0x6b5b45, 0x3a3a3a, 0xc8b99a];
const SKIN = [0xf1d1b5, 0xe0ac69, 0xc68642, 0x8d5524, 0x5c3a21, 0xffdbac];
const SEATS = [0x1e41ff, 0xd81e1e, 0x1f7a3a, 0x8a8f96, 0xff8000, 0x1d2a4d];

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * Chooses stand sites: { i, side, L, rows, main }. A site must keep clear of every part
 * of the circuit and the pit lane, and the ground under it must be fairly level.
 */
function chooseSites(P) {
  const N = P.N, ds = P.ds;
  const sites = [];
  const out = (i, side) => (side > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i]);
  let back = 0; // extra setback of the listed stand being placed (a real one stands further from the wall)
  const frame = (i, side) => {
    const lx = P.leftX(i) * side, lz = P.leftZ(i) * side;
    const d = out(i, side) + SETBACK + back;
    return { ox: P.px[i] + lx * d, oz: P.pz[i] + lz * d, ax: P.tx[i], az: P.tz[i], dx: lx, dz: lz };
  };
  // nearest centreline sample within 60 m (null if none): a spatial grid, as
  // P.query() scans the whole lap
  const CELL = 30, grid = new Map(), key = (cx, cz) => cx * 65536 + cz;
  for (let i = 0; i < N; i++) {
    const k = key(Math.floor(P.px[i] / CELL), Math.floor(P.pz[i] / CELL));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  const nearest = (x, z) => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = -1, bd = 60 * 60;
    for (let gx = cx - 2; gx <= cx + 2; gx++) {
      for (let gz = cz - 2; gz <= cz + 2; gz++) {
        for (const i of grid.get(key(gx, gz)) ?? []) {
          const d = (P.px[i] - x) ** 2 + (P.pz[i] - z) ** 2;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
      }
    }
    if (best < 0) return null;
    return { i: best, lateral: (x - P.px[best]) * P.leftX(best) + (z - P.pz[best]) * P.leftZ(best) };
  };
  // automatic stands want level ground and elbow room; listed real ones are stepped up hills
  // in short sections, each nearly touching the next
  let maxRise = 4, standGap = 8;
  const fits = (i, side, L, depth) => {
    const f = frame(i, side);
    // level enough?
    const half = Math.round(L / 2 / ds);
    let lo = Infinity, hi = -Infinity;
    for (let k = -half; k <= half; k++) {
      const h = P.roadY(P.wrap(i + k), side * 1000); // (behind a banked corner: its raised edge)
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    if (hi - lo > maxRise) return null;
    for (let x = -L / 2; x <= L / 2 + 0.1; x += 8) {
      for (const z of [-1, depth / 2, depth + 2]) {
        const wx = f.ox + f.ax * x + f.dx * z, wz = f.oz + f.az * x + f.dz * z;
        const q = nearest(wx, wz);
        if (q && Math.abs(q.lateral) < out(q.i, q.lateral >= 0 ? 1 : -1) + 4) return null;
        if (P.pit) {
          const pq = P.pit.query(wx, wz);
          const d = Math.hypot(wx - P.pit.px[pq.j], wz - P.pit.pz[pq.j]);
          // (a listed stand across the track from the pits only has to clear the lane itself)
          const clear = standGap === 1 && side !== P.pit.side ? 3 : 24;
          if (d < P.pit.outerHw(pq.j) + PIT.wallClear + clear) return null;
        }
      }
    }
    return { ...f, y0: lo - 0.6 };
  };
  const clearOfOthers = (f, L, depth) => sites.every((o) => {
    const d = Math.hypot(f.ox + f.dx * depth / 2 - (o.f.ox + o.f.dx * o.depth / 2), f.oz + f.dz * depth / 2 - (o.f.oz + o.f.dz * o.depth / 2));
    return d > (L + o.L) / 2 + standGap;
  });
  const tryAdd = (i, side, lengths, rows, main, fill) => {
    const depth = rows * ROW_DEPTH;
    for (const L of lengths) {
      const f = fits(i, side, L, depth);
      if (f && clearOfOthers(f, L, depth)) {
        sites.push({ i, side, L, rows, depth, main, f, fill });
        return true;
      }
    }
    return false;
  };

  // where the real circuit has its stands (src/tracks/land/<id>.js `stands`), only there:
  // each entry [at, side, from, to, rows] split into stands of up to 150 m along the lap
  const real = P.def.land?.stands;
  if (real?.length) {
    maxRise = 7;
    standGap = 1;
    P.resolveEntries(real, (i0, sgn, a, b, e) => {
      if (!sgn) return;
      const rows = e[4] ?? 12, total = (b - a) * ds;
      back = e[5] ?? 0;
      const fill = e[6]; // crowd fill 0..1 (default 0.8, 0.92 in a main stand)
      let lo = Infinity, hi = -Infinity;
      for (let d = a; d <= b; d++) {
        const h = P.roadY(P.wrap(i0 + d), sgn * 1000);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      // up to 150 m each, shorter on a slope (about 3.5 m of climb each), never under 30 m
      const n = Math.max(1, Math.min(Math.ceil(total / 30), Math.max(Math.ceil(total / 150), Math.ceil((hi - lo) / 3.5))));
      const each = total / n;
      for (let k = 0; k < n; k++) {
        const mid = P.wrap(i0 + a + Math.round(((k + 0.5) * each) / ds));
        const L = Math.max(24, each - 2);
        tryAdd(mid, sgn, [L, L * 0.8, L * 0.6, L * 0.4], rows, k === 0 && rows >= 14, fill);
      }
    });
    back = 0;
    return sites;
  }

  // main grandstand facing the grid, across from the pits
  let mainSide = P.pit ? -P.pit.side : null;
  if (mainSide === null) {
    let k = 0;
    for (let i = 0; i < N; i++) k += P.curvature[i];
    mainSide = k > 0 ? -1 : 1; // outside of a mostly-left (or right) loop
  }
  const iMain = P.gridAt ? P.wrap(Math.round((P.gridAt - 50) / ds)) : P.wrap(-Math.round(50 / ds)); // (the grid's start line: P.gridAt)
  tryAdd(iMain, mainSide, [150, 120, 90, 60], 16, true) || tryAdd(iMain, -mainSide, [120, 90, 60], 16, true);

  // corners, tightest first, spaced out around the lap
  const cands = [];
  const step = Math.max(1, Math.round(15 / ds));
  for (let i = 0; i < N; i += step) {
    const k = P.curvature[i];
    if (Math.abs(k) < 1 / 250) continue;
    cands.push({ i, side: k > 0 ? -1 : 1, score: Math.abs(k) });
  }
  cands.sort((a, b) => b.score - a.score);
  const maxStands = Math.min(10, Math.max(3, Math.round(P.length / 650)));
  const gap = 220;
  for (const c of cands) {
    if (sites.length >= maxStands) break;
    const far = sites.every((o) => {
      const d = Math.abs(c.i - o.i) * ds;
      return Math.min(d, P.length - d) > gap;
    });
    if (far) tryAdd(c.i, c.side, [90, 70, 50], 12, false);
  }
  return sites;
}

// ---------------------------------------------------------------- materials

// Weathering shared by the stand's surfaces (#355): everything is a function of the world position
// (the stands are drawn merged), near the camera only, and Low (MOBILE) keeps the flat materials.
const standNear = () => smoothstep(90.0, 20.0, length(cameraPosition.sub(positionWorld)));
const standAcross = wallAlong; // a horizontal coordinate along the face, for vertical streaks

function concreteMaterial() {
  if (MOBILE) return simpleMaterial(0xbdb9b0, 0.85);
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld, near = standNear();
  const blotch = tnoise(p.xz, 0.12).r.mul(0.6).add(tnoise(p.xz, 0.7).g.mul(0.4)); // ~1-8 m stains
  const streak = smoothstep(0.6, 0.78, tnoise(vec2(standAcross().mul(1.3), p.y.mul(0.12)), 1.0).g); // rain runs, sparse
  const fine = tnoise(vec2(standAcross().mul(3.0), p.y.mul(3.0)), 0.3).a; // pits, ~10 cm
  let c = color(0xbdb9b0).mul(blotch.sub(0.5).mul(0.35).add(1.0));
  c = mix(c, color(0x6f6c64), streak.mul(0.28).mul(near.mul(0.6).add(0.4)));
  m.colorNode = c;
  m.roughnessNode = float(0.85).add(fine.sub(0.5).mul(0.1));
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(fine.mul(near), 0.04);
  return m;
}

/**
 * Roof sheeting: painted metal. The top gets only a light dusting; the underside, the only side
 * seen from the track, gets grime and damp at the sides, the front lip and, lighter, the back (the beams' own steel is the steel material; uv runs 0..1 across
 * the whole roof: u along it, v = 0 at the leading edge with the fascia and 1 at the back against the stand), darker and more matte there, patchy.
 */
function roofMaterial() {
  if (MOBILE) return simpleMaterial(0xe4e6e8, 0.45, 0.3);
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld, near = standNear();
  const n = transformDirection(normalLocal, modelWorldMatrix);
  const under = step(n.y, float(-0.3)); // facing down
  const u = uv().x, v = uv().y;
  const dust = smoothstep(0.5, 0.7, tnoise(p.xz, 0.2).r.mul(0.6).add(tnoise(p.xz, 0.9).b.mul(0.4))).mul(0.3);
  // damp where the roof ends: its two sides and the front lip (v = 0 is the leading edge with the fascia, v = 1 the back against the stand), a lighter band at the back
  const edge = max(smoothstep(0.75, 1.0, abs(u.mul(2.0).sub(1.0))), max(smoothstep(0.25, 0.0, v), smoothstep(0.88, 1.0, v).mul(0.5)))
  const blot = tnoise(p.xz, 0.4).g;
  const damp = edge.mul(smoothstep(0.3, 0.6, blot).mul(0.7).add(0.3)).add(smoothstep(0.5, 0.75, blot).mul(0.25)).clamp(0, 1).mul(under).mul(near.mul(0.6).add(0.4));
  const base = mix(color(0xe9ebed), color(0xb9b6ac), dust.mul(float(1).sub(under)));
  m.colorNode = mix(base, color(0x6c6a62), damp.mul(0.65));
  m.roughnessNode = mix(float(0.4), float(0.75), damp.add(dust));
  m.metalnessNode = float(0.3);
  return m;
}

/** Steel columns and beams: painted grey steel, chalked and rusted in patches (rust only where it can collect, low and in blotches). */
function steelMaterial() {
  if (MOBILE) return simpleMaterial(0x5c6066, 0.5, 0.7);
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld, near = standNear();
  const age = tnoise(p.xz, 0.25).r.mul(0.6).add(tnoise(vec2(standAcross(), p.y), 0.9).b.mul(0.4));
  const rust = smoothstep(0.55, 0.7, age).mul(near.mul(0.7).add(0.3));
  m.colorNode = mix(mix(color(0x5c6066), color(0x777b80), smoothstep(0.4, 0.6, age).mul(0.5)), color(0x6a4630), rust.mul(0.55));
  m.roughnessNode = mix(float(0.45), float(0.75), smoothstep(0.4, 0.65, age)).add(rust.mul(0.15));
  m.metalnessNode = mix(float(0.7), float(0.35), rust);
  return m;
}

/**
 * Seat rows: uv.x = metres along, uv.y = 0 (front) .. 1 (back) of a tread. The seat colour
 * is the geometry's `seatColor` (one for every stand, so they can be drawn together).
 */
function seatMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const x = fract(uv().x.div(SEAT_PITCH));
  const seat = step(0.08, x).mul(step(x, 0.92)).mul(step(0.4, uv().y)).mul(step(uv().y, 0.9));
  let seatCol = attribute('seatColor', 'vec3');
  let rough = mix(float(0.85), float(0.4), seat);
  if (!MOBILE) {
    // (#355) moulded plastic: each seat a little different (sun-faded, scuffed), a soft sheen
    const id = floor(uv().x.div(SEAT_PITCH)).add(floor(uv().y.mul(3.0)).mul(97.0));
    const age = hash(id);
    seatCol = mix(seatCol, seatCol.mul(1.25).add(0.05), age.mul(0.6)).mul(float(1).sub(smoothstep(0.85, 1.0, age).mul(0.25)));
    rough = mix(float(0.85), float(0.28).add(age.mul(0.3)), seat);
  }
  m.colorNode = mix(color(0xa9a59c), seatCol, seat);
  m.roughnessNode = rough;
  return m;
}

const AD_BOARD = 6.4; // m per board on a stand

/** One for every stand: each stand's boards are picked by an offset in its uvs (offsetAds). */
function adMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = adBoardColor(uv().x.add(100000), uv().y, AD_BOARD);
  m.roughnessNode = float(0.45);
  return m;
}

/**
 * Crowd: per-instance shirt, trousers and skin colours (instanced attributes), and the
 * excitable ones bounce. Geometry carries `part`: 0 shirt, 0.5 trousers, 1 skin.
 * The instance data are packed into three attributes (cTop: shirt + bounce phase, cLegs:
 * trousers + cheering, cSkin) and the geometry has no uvs: with the instance matrices,
 * and last frame's for the motion vectors of High's anti-aliasing (src/post.js), that's
 * WebGPU's limit of 8 vertex buffers.
 */
function crowdMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const part = attribute('part', 'float');
  const top = attribute('cTop', 'vec4'), legs4 = attribute('cLegs', 'vec4'), skin = attribute('cSkin', 'vec3');
  const legs = step(0.25, part).mul(step(part, 0.75));
  const head = step(0.75, part);
  m.colorNode = mix(mix(top.xyz, legs4.xyz, legs), skin, head);
  m.roughnessNode = float(0.85);
  const phase = top.w, cheering = legs4.w; // cheering: 1 = bounces
  const bounce = max(sin(time.mul(9).add(phase.mul(40))), 0).mul(0.12).mul(cheering);
  m.positionNode = positionLocal.add(vec3(0, bounce, 0));
  return m;
}

// ---------------------------------------------------------------- geometry

/** Axis-aligned quad helper for the stand's local frame (-Z faces the track). */
function quad(a0, b0, a1, b1, n, uv0 = [0, 0], uv1 = [1, 1]) {
  return ribbonGeometry(2, (k) => ({
    a: k ? a1 : a0, b: k ? b1 : b0, na: n,
    uva: [k ? uv1[0] : uv0[0], uv0[1]], uvb: [k ? uv1[0] : uv0[0], uv1[1]],
  }));
}

/** A seated spectator facing -Z, origin on the tread under the seat. */
function personGeometry() {
  const parts = [];
  const box = (w, h, d, x, y, z, part) => parts.push({ w, h, d, x, y, z, part });
  box(0.4, 0.58, 0.26, 0, 0.77, 0.04, 0); // torso
  box(0.44, 0.14, 0.2, 0, 0.98, 0.04, 0); // shoulders
  box(0.2, 0.24, 0.22, 0, 1.22, 0.02, 1); // head
  box(0.36, 0.14, 0.44, 0, 0.42, -0.18, 0.5); // thighs
  box(0.32, 0.42, 0.12, 0, 0.21, -0.38, 0.5); // shins
  box(0.1, 0.36, 0.1, 0.24, 0.62, -0.08, 0); // arms
  box(0.1, 0.36, 0.1, -0.24, 0.62, -0.08, 0);
  const geos = [], partArr = [];
  for (const p of parts) {
    const g = ribbonBox(p.w, p.h, p.d);
    g.translate(p.x, p.y, p.z);
    for (let k = 0; k < g.attributes.position.count; k++) partArr.push(p.part);
    geos.push(g);
  }
  const geo = mergeGeometries(geos);
  geo.deleteAttribute('uv'); // unused (see crowdMaterial)
  geo.setAttribute('part', new THREE.Float32BufferAttribute(partArr, 1));
  return geo;
}

/** Box without its bottom face (never seen), centred on the origin. */
function ribbonBox(w, h, d) {
  const x = w / 2, y = h / 2, z = d / 2;
  return mergeGeometries([
    quad([-x, -y, -z], [-x, y, -z], [x, -y, -z], [x, y, -z], [0, 0, -1]),
    quad([-x, -y, z], [-x, y, z], [x, -y, z], [x, y, z], [0, 0, 1]),
    quad([-x, -y, -z], [-x, y, -z], [-x, -y, z], [-x, y, z], [-1, 0, 0]),
    quad([x, -y, -z], [x, y, -z], [x, -y, z], [x, y, z], [1, 0, 0]),
    quad([-x, y, -z], [-x, y, z], [x, y, -z], [x, y, z], [0, 1, 0]),
  ]);
}

/**
 * One stand in its local frame: x along (-L/2..L/2), y up from the floor, z from the
 * front (0) back to `depth`. Returns { concrete, seats, ads, roof, columns } geometries.
 */
function standGeometry(L, rows) {
  const h = L / 2;
  const depth = rows * ROW_DEPTH;
  const yRow = (r) => FRONT + r * ROW_RISE;
  const top = yRow(rows - 1);
  const roofBack = top + 3.4, roofFront = top + 4.4, roofZ0 = depth * 0.22, roofZ1 = depth + 0.6;
  const concrete = [], seats = [], ads = [], roof = [], columns = [];
  // front wall: concrete with a sponsor fascia
  concrete.push(quad([-h, -PLINTH, 0], [-h, FRONT - 1.0, 0], [h, -PLINTH, 0], [h, FRONT - 1.0, 0], [0, 0, -1]));
  ads.push(quad([-h, FRONT - 1.0, -0.01], [-h, FRONT - 0.1, -0.01], [h, FRONT - 1.0, -0.01], [h, FRONT - 0.1, -0.01], [0, 0, -1], [h, 0], [-h, 1])); // u reversed: seen from the track, +X runs leftwards
  concrete.push(quad([-h, FRONT - 0.1, 0], [-h, FRONT, 0], [h, FRONT - 0.1, 0], [h, FRONT, 0], [0, 0, -1]));
  for (let r = 0; r < rows; r++) {
    const z0 = r * ROW_DEPTH, z1 = z0 + ROW_DEPTH, y = yRow(r);
    seats.push(quad([-h, y, z0], [-h, y, z1], [h, y, z0], [h, y, z1], [0, 1, 0], [-h, 0], [h, 1]));
    if (r) concrete.push(quad([-h, yRow(r - 1), z0], [-h, y, z0], [h, yRow(r - 1), z0], [h, y, z0], [0, 0, -1]));
    // stepped end walls
    for (const sx of [-1, 1]) concrete.push(quad([sx * h, -PLINTH, z0], [sx * h, y, z0], [sx * h, -PLINTH, z1], [sx * h, y, z1], [sx, 0, 0]));
  }
  // back wall, outside and in (the inside shows above the top row, under the roof)
  concrete.push(quad([-h, -PLINTH, depth], [-h, roofBack, depth], [h, -PLINTH, depth], [h, roofBack, depth], [0, 0, 1]));
  concrete.push(quad([-h, top, depth - 0.02], [-h, roofBack, depth - 0.02], [h, top, depth - 0.02], [h, roofBack, depth - 0.02], [0, 0, -1]));
  for (const sx of [-1, 1]) concrete.push(quad([sx * h, top, depth - 0.3], [sx * h, roofBack, depth - 0.3], [sx * h, top, depth], [sx * h, roofBack, depth], [sx, 0, 0]));
  // roof: slab rising towards the front, with a fascia board on its leading edge
  const yr = (z) => roofBack + ((roofZ1 - z) / (roofZ1 - roofZ0)) * (roofFront - roofBack);
  const T = 0.35;
  const slope = (roofFront - roofBack) / (roofZ1 - roofZ0);
  const nUp = new THREE.Vector3(0, 1, slope).normalize().toArray();
  roof.push(quad([-h - 1, yr(roofZ0), roofZ0], [-h - 1, yr(roofZ1), roofZ1], [h + 1, yr(roofZ0), roofZ0], [h + 1, yr(roofZ1), roofZ1], nUp));
  roof.push(quad([-h - 1, yr(roofZ0) - T, roofZ0], [-h - 1, yr(roofZ1) - T, roofZ1], [h + 1, yr(roofZ0) - T, roofZ0], [h + 1, yr(roofZ1) - T, roofZ1], nUp.map((v) => -v)));
  roof.push(quad([-h - 1, yr(roofZ1) - T, roofZ1], [-h - 1, yr(roofZ1), roofZ1], [h + 1, yr(roofZ1) - T, roofZ1], [h + 1, yr(roofZ1), roofZ1], [0, 0, 1]));
  for (const sx of [-1, 1]) {
    const x = sx * (h + 1);
    roof.push(quad([x, yr(roofZ0) - T, roofZ0], [x, yr(roofZ0), roofZ0], [x, yr(roofZ1) - T, roofZ1], [x, yr(roofZ1), roofZ1], [sx, 0, 0]));
  }
  const yF = yr(roofZ0);
  ads.push(quad([-h - 1, yF - 1.1, roofZ0 - 0.02], [-h - 1, yF + 0.05, roofZ0 - 0.02], [h + 1, yF - 1.1, roofZ0 - 0.02], [h + 1, yF + 0.05, roofZ0 - 0.02], [0, 0, -1], [h + 1, 0], [-h - 1, 1]));
  // steel columns behind the back wall, and raking roof beams
  const nCol = Math.max(2, Math.round(L / 12) + 1);
  for (let c = 0; c < nCol; c++) {
    const x = -h + (c / (nCol - 1)) * L;
    columns.push(ribbonBoxAt(0.35, roofBack + PLINTH, 0.35, x, (roofBack - PLINTH) / 2, depth + 0.3));
    const len = Math.hypot(roofZ1 - roofZ0, roofFront - roofBack);
    const beam = ribbonBox(0.25, 0.5, len);
    beam.rotateX(Math.atan(slope));
    beam.translate(x, (yr(roofZ0) + yr(roofZ1)) / 2 - T - 0.25, (roofZ0 + roofZ1) / 2);
    columns.push(beam);
  }
  return {
    concrete: mergeGeometries(concrete), seats: mergeGeometries(seats), ads: mergeGeometries(ads),
    roof: mergeGeometries(roof), columns: mergeGeometries(columns), depth, yRow, roofTop: roofFront,
  };
}

function ribbonBoxAt(w, hgt, d, x, y, z) {
  const g = ribbonBox(w, hgt, d);
  g.translate(x, y, z);
  return g;
}

// ---------------------------------------------------------------- builder

/**
 * Adds grandstands and their crowd to `group`. Returns footprints
 * [{ ox, oz, ax, az, dx, dz, L, depth, top }] (origin at front centre, a = along, d = away
 * from the track) so cameras can keep out of them.
 */
export function buildGrandstands(P, group, land = null) {
  const sites = chooseSites(P);
  if (!sites.length) return [];
  const rand = rng(Math.round(P.length * 10));
  const concrete = concreteMaterial();
  const roofMat = roofMaterial();
  const steel = steelMaterial();
  // shared by every stand, so the stands can be drawn together (src/staticScene.js)
  const ads = adMaterial(), seats = seatMaterial();
  const seatColor = new THREE.Color();
  const people = []; // { m: Matrix4, shirt, pants, skin, anim }
  const footprints = [];
  const local = new THREE.Matrix4(), person = new THREE.Matrix4();
  sites.forEach((site, n) => {
    const { f, L, rows } = site;
    const geo = standGeometry(L, rows);
    // not out over water (a harbour, a lake, the river: src/land.js); the back of a stand on
    // a narrow quay may reach the water's edge, so only stands mostly over water are left out
    if (land) {
      let wet = 0, all = 0;
      for (let a = -L / 2; a <= L / 2; a += 6) {
        for (let d = 0; d <= geo.depth; d += 3) {
          const w = land.waterAt(f.ox + f.ax * a + f.dx * d, f.oz + f.az * a + f.dz * d);
          all++;
          if (w && w.w > 0.5) wet++;
        }
      }
      if (wet > all * 0.25) return;
    }
    // local +Z = away from the track, +Y up, X picked so the basis is right-handed
    const X = new THREE.Vector3(f.ax, 0, f.az), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(f.dx, 0, f.dz);
    if (new THREE.Vector3().crossVectors(X, Y).dot(Z) < 0) X.negate();
    const frame = new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(f.ox, f.y0, f.oz);
    const stand = new THREE.Group();
    stand.matrixAutoUpdate = false;
    stand.matrix.copy(frame);
    const seatHex = SEATS[Math.floor(rand() * SEATS.length)];
    // this stand's own run of sponsors: whole boards further along the ad strip
    const adU = geo.ads.attributes.uv;
    for (let i = 0; i < adU.count; i++) adU.setX(i, adU.getX(i) + (n * 17 + 3) * AD_BOARD);
    const seatRgb = new Float32Array(geo.seats.attributes.position.count * 3);
    seatColor.setHex(seatHex);
    for (let i = 0; i < seatRgb.length; i += 3) seatColor.toArray(seatRgb, i);
    geo.seats.setAttribute('seatColor', new THREE.BufferAttribute(seatRgb, 3));
    const parts = [
      [geo.concrete, concrete, false], [geo.seats, seats, false],
      [geo.ads, ads, false], [geo.roof, roofMat, true], [geo.columns, steel, true],
    ];
    for (const [g, mat, cast] of parts) {
      const m = new THREE.Mesh(g, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      stand.add(m);
    }
    group.add(stand);
    footprints.push({ ox: f.ox, oz: f.oz, ax: f.ax, az: f.az, dx: f.dx, dz: f.dz, L, depth: geo.depth, top: geo.roofTop }); // (top: the roof's highest point above the stand's floor)

    // crowd: fuller in the main stand; each stand leans towards one colour (team fans)
    const fill = site.fill ?? (site.main ? 0.92 : 0.8);
    const favourite = SHIRTS[Math.floor(rand() * 5)];
    for (let r = 0; r < rows; r++) {
      for (let x = -L / 2 + 0.4; x <= L / 2 - 0.4; x += SEAT_PITCH) {
        if ((x + L / 2) % AISLE_EVERY < AISLE_WIDTH) continue;
        if (rand() > fill) continue;
        const yaw = (rand() - 0.5) * 0.5;
        local.makeRotationY(yaw).setPosition(x + (rand() - 0.5) * 0.08, geo.yRow(r), r * ROW_DEPTH + 0.52);
        person.multiplyMatrices(frame, local);
        const shirt = rand() < 0.3 ? favourite : SHIRTS[Math.floor(rand() * SHIRTS.length)];
        people.push({
          m: person.clone(),
          shirt,
          pants: PANTS[Math.floor(rand() * PANTS.length)],
          skin: SKIN[Math.floor(rand() * SKIN.length)],
          anim: [rand(), rand() < 0.18 ? 1 : 0],
        });
      }
    }
  });

  if (MOBILE) return footprints; // no crowd: over half of a circuit's triangles

  const geo = personGeometry();
  const count = people.length;
  const top = new Float32Array(count * 4), legs = new Float32Array(count * 4), skin = new Float32Array(count * 3);
  const c = new THREE.Color();
  const crowd = new THREE.InstancedMesh(geo, crowdMaterial(), count);
  people.forEach((p, k) => {
    crowd.setMatrixAt(k, p.m);
    c.setHex(p.shirt).toArray(top, k * 4);
    top[k * 4 + 3] = p.anim[0];
    c.setHex(p.pants).toArray(legs, k * 4);
    legs[k * 4 + 3] = p.anim[1];
    c.setHex(p.skin).toArray(skin, k * 3);
  });
  geo.setAttribute('cTop', new THREE.InstancedBufferAttribute(top, 4));
  geo.setAttribute('cLegs', new THREE.InstancedBufferAttribute(legs, 4));
  geo.setAttribute('cSkin', new THREE.InstancedBufferAttribute(skin, 3));
  crowd.computeBoundingSphere();
  crowd.receiveShadow = true;
  group.add(crowd);
  return footprints;
}
