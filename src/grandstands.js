// Spectator grandstands: placed opposite the pits on the start straight and on the
// outside of the biggest corners wherever there's room, each a stepped concrete stand
// with coloured seats, a cantilevered roof, sponsor fascias and a crowd: one picture of a
// person per seat (an impostor: a quad turned to face the camera, from an atlas of rendered
// people, src/crowdAtlas.js).
import { MOBILE } from './quality.js';
import * as THREE from 'three/webgpu';
import {
  color, float, vec2, vec3, vec4, uv, mix, step, fract, floor, abs, sin, time, attribute, positionWorld, cameraPosition, length, smoothstep, hash, bumpMap, max, min, normalLocal, transformDirection, modelWorldMatrix,
  positionGeometry, varying, normalize, dot, acos, sqrt, log2, dFdx, dFdy, texture, screenCoordinate, interleavedGradientNoise, cameraViewMatrix, uniform,
} from 'three/tsl';
import { ribbonGeometry } from './geometry.js';
import { mergeGeometries } from './barriers.js';
import { adBoardColor } from './ads.js';
import { PIT } from './trackPath.js';
import { simpleMaterial, tnoise, wallAlong } from './materials.js';
import { CROWD_ATLAS } from './crowdAtlas.js';
import { crowdTextures, standTextures } from './sceneryAssets.js';

const ROW_DEPTH = 0.85, ROW_RISE = 0.42, FRONT = 1.6; // front wall height above the floor
const SEAT_PITCH = 0.55;
const AISLE_EVERY = 14, AISLE_WIDTH = 1.2;
const SETBACK = 7; // gap from the barrier's concrete to the stand front (m)
const PLINTH = 4; // structure reaches this far below the floor

// shirts: mostly everyday muted ones; fans in team colours sit together (TEAM_SHIRTS)
const SHIRTS = [0x2b3442, 0x3c3f44, 0x6d7178, 0xd9d6cf, 0xc9bfa6, 0x5b6146, 0x9e3a32, 0x3f5f86, 0x1d1e21,
  0x6a2e3a, 0x2f5f45, 0xc9a646, 0x8a8f9a, 0x9fc0dc, 0xf0eee8, 0x4a5a6a, 0xb8563a, 0x5a7fb0];
const TEAM_SHIRTS = [0xc8160f, 0xe8771a, 0x2c47c4, 0x1a6b54, 0x15203f];
const PANTS = [0x1f2a3d, 0x2f4b6e, 0x161719, 0x4b4f55, 0x8c7a5b, 0x2a2f26, 0xc9c2b0, 0x24324a];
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

// The photo-scanned surfaces (tools/scenery-asset/stands/: RGB colour detail around mid-grey, A
// height), and what mid-grey decodes to: a texel's colour over it is its detail
const MID_GREY = 0.216;
const detail = (t, k, amount) => mix(vec3(1), t.rgb.div(MID_GREY).clamp(0.35, 1.9), k.mul(amount));

/**
 * Concrete. On High, brushed concrete (2.5 m a repeat; on the faces along the wall, on the
 * treads and tops across the world's x and z) under the stains and rain runs.
 */
function concreteMaterial(tex) {
  if (MOBILE) return simpleMaterial(0xbdb9b0, 0.85);
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld, near = standNear();
  const blotch = tnoise(p.xz, 0.12).r.mul(0.6).add(tnoise(p.xz, 0.7).g.mul(0.4)); // ~1-8 m stains
  const streak = smoothstep(0.6, 0.78, tnoise(vec2(standAcross().mul(1.3), p.y.mul(0.12)), 1.0).g); // rain runs, sparse
  const fine = tnoise(vec2(standAcross().mul(3.0), p.y.mul(3.0)), 0.3).a; // pits, ~10 cm
  let c = color(0xbdb9b0).mul(blotch.sub(0.5).mul(0.35).add(1.0));
  let height = fine.mul(near);
  if (tex) {
    const n = transformDirection(normalLocal, modelWorldMatrix);
    const t = texture(tex.concrete, mix(p.xz, vec2(standAcross(), p.y), step(0.5, float(1).sub(abs(n.y)))).div(2.5));
    c = c.mul(detail(t, tex.ready, 0.55));
    height = height.add(t.a.mul(tex.ready).mul(near.mul(0.6).add(0.4)));
  }
  c = mix(c, color(0x6f6c64), streak.mul(0.28).mul(near.mul(0.6).add(0.4)));
  m.colorNode = c;
  m.roughnessNode = float(0.85).add(fine.sub(0.5).mul(0.1));
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(height, 0.04);
  return m;
}

/**
 * Roof sheeting: painted metal. The top gets only a light dusting; the underside, the only side
 * seen from the track, gets grime and damp at the sides, the front lip and, lighter, the back (the beams' own steel is the steel material; uv runs 0..1 across
 * the whole roof: u along it, v = 0 at the leading edge with the fascia and 1 at the back against the stand), darker and more matte there, patchy.
 * On High, corrugated sheets (the geometry's `uvm`: metres along the stand and up the slope, the
 * ridges running up it, 1.12 m a repeat).
 */
function roofMaterial(tex) {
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
  let base = mix(color(0xe9ebed), color(0xb9b6ac), dust.mul(float(1).sub(under)));
  if (tex) {
    const t = texture(tex.roof, attribute('uvm', 'vec2').div(1.12));
    // the troughs a little darker than the ridges (which also keeps the ribs showing where the
    // bump mapping has faded with distance)
    base = base.mul(detail(t, tex.ready, 0.5)).mul(mix(float(1), t.a.mul(0.25).add(0.8), tex.ready));
    m.normalNode = bumpMap(t.a.mul(tex.ready).mul(near.mul(0.5).add(0.5)), 0.08);
  }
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
 * Crowd impostors: each spectator a quad (positionGeometry: x across the cell, y up from the
 * floor) turned about its pivot to face the camera, showing the atlas cell nearest the angle it's
 * seen from (a dither between the two nearest, which High's anti-aliasing smooths), mirrored when
 * seen from their right. The atlas's mask tints the shirt and trousers per spectator; its normals
 * light them. Per-instance data, in three attributes (with the geometry's position and normal,
 * the instance matrices and last frame's for High's motion vectors, src/post.js: 7 of WebGPU's 8
 * vertex buffers):
 *   cA: shirt colour, and person + facing (the integer part the person in the atlas, the
 *       fraction the yaw they face, 0..1 for -PI..PI)
 *   cB: trouser colour, bounce phase
 *   cP: pivot (in the mesh's frame, which is the world's), cheering (1: bounces)
 */
function crowdMaterial(tex) {
  const A = CROWD_ATLAS, NV = A.views.length, [CW, CH] = A.cellMetres;
  const m = new THREE.MeshStandardNodeMaterial();
  const cA = attribute('cA', 'vec4'), cB = attribute('cB', 'vec4'), cP = attribute('cP', 'vec4');
  const person = floor(cA.w), yaw = fract(cA.w).mul(2 * Math.PI).sub(Math.PI);
  const q = positionGeometry;
  // vertex: towards the camera, about the vertical through the pivot
  const toCam = cameraPosition.sub(modelWorldMatrix.mul(vec4(cP.xyz, 1)).xyz);
  const t = normalize(vec3(toCam.x, 0, toCam.z.add(1e-5)));
  const right = vec3(t.z, 0, t.x.negate());
  const facing = vec3(sin(yaw), 0, yaw.cos());
  // the view: degrees off their front over the step between views (views 0, 30, 60, 90)
  const view = acos(dot(facing, t).clamp(-1, 1)).mul((NV - 1) / (Math.PI / 2)).min(NV - 1);
  const side = facing.z.mul(t.x).sub(facing.x.mul(t.z)); // > 0: the camera on their left
  const phase = cB.w, cheer = cP.w;
  const bounce = max(sin(time.mul(9).add(phase.mul(40))), 0).mul(0.1).mul(cheer);
  const sway = sin(time.mul(1.1).add(phase.mul(25))).mul(0.02).mul(q.y.div(CH)); // idle: a slow lean
  m.positionNode = cP.xyz.add(right.mul(q.x.add(sway))).add(vec3(0, q.y.add(bounce), 0));
  const vView = varying(view), vSide = varying(side), vRight = varying(right), vT = varying(t);
  // fragment: the cell
  const u = q.x.div(CW).add(0.5), v = q.y.div(CH);
  const k0 = floor(vView);
  const k = min(k0.add(step(interleavedGradientNoise(screenCoordinate.xy), smoothstep(0.2, 0.8, vView.sub(k0)))), NV - 1);
  const mirrored = step(vSide, 0);
  const idx = person.mul(NV).add(k);
  const row = floor(idx.div(A.cols)), col = idx.sub(row.mul(A.cols));
  const scale = vec2(1 / A.cols, 1 / A.rows);
  const cellUv = vec2(mix(u, float(1).sub(u), mirrored), float(1).sub(v));
  const auv = vec2(col, row).add(cellUv).mul(scale);
  // mip level from the smooth cell coordinates (the dither and the mirror jump)
  const gx = dFdx(vec2(u, v)).mul(scale), gy = dFdy(vec2(u, v)).mul(scale);
  const texA = texture(tex.albedo, auv).grad(gx, gy), texB = texture(tex.mask, auv).grad(gx, gy);
  // the smaller mip levels average the edges away: keep the coverage up with distance
  const lod = log2(max(length(gx.mul(vec2(A.cols * 128, A.rows * 256))), length(gy.mul(vec2(A.cols * 128, A.rows * 256)))).max(1e-6));
  m.opacityNode = texA.a.mul(lod.max(0).mul(0.55).add(1));
  m.alphaTestNode = float(0.5);
  const shirt = cA.xyz.mul(1.9), pants = cB.xyz.mul(1.7); // (the clothes are rendered light grey)
  m.colorNode = texA.rgb.mul(mix(mix(vec3(1), shirt, texB.r), pants, texB.g));
  const nx = texB.b.mul(2).sub(1).mul(float(1).sub(mirrored.mul(2))), ny = texB.a.mul(2).sub(1);
  const nz = sqrt(float(1).sub(nx.mul(nx)).sub(ny.mul(ny)).max(0));
  m.normalNode = transformDirection(vRight.mul(nx).add(vec3(0, ny, 0)).add(vT.mul(nz)), cameraViewMatrix);
  m.roughnessNode = float(0.85);
  m.metalnessNode = float(0);
  return m;
}

/** The crowd's quad: one atlas cell, its bottom edge the floor, centred on the pivot. */
function impostorGeometry() {
  const [w, h] = CROWD_ATLAS.cellMetres;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-w / 2, 0, 0, w / 2, 0, 0, w / 2, h, 0, -w / 2, h, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  // (turned about the vertical: the sphere round the cell covers every way it turns)
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, h / 2, 0), Math.hypot(w / 2, h / 2));
  return g;
}

// ---------------------------------------------------------------- geometry

/** Axis-aligned quad helper for the stand's local frame (-Z faces the track). */
function quad(a0, b0, a1, b1, n, uv0 = [0, 0], uv1 = [1, 1]) {
  return ribbonGeometry(2, (k) => ({
    a: k ? a1 : a0, b: k ? b1 : b0, na: n,
    uva: [k ? uv1[0] : uv0[0], uv0[1]], uvb: [k ? uv1[0] : uv0[0], uv1[1]],
  }));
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
  // steel columns behind the back wall, each carrying a roof truss: a top chord under the sheets,
  // a bottom chord deepest at the back, and diagonals between them
  const nCol = Math.max(2, Math.round(L / 12) + 1);
  const yUnder = (z) => yr(z) - T - 0.07;
  const trussDepth = (z) => 0.35 + ((z - roofZ0) / (roofZ1 - roofZ0)) * 1.05; // 0.35 m at the lip, 1.4 m at the back
  const panels = Math.max(3, Math.round((roofZ1 - roofZ0) / 1.6));
  for (let c = 0; c < nCol; c++) {
    const x = -h + (c / (nCol - 1)) * L;
    columns.push(ribbonBoxAt(0.35, roofBack + PLINTH, 0.35, x, (roofBack - PLINTH) / 2, depth + 0.3));
    columns.push(member([x, yUnder(roofZ0), roofZ0], [x, yUnder(roofZ1), roofZ1], 0.16));
    columns.push(member([x, yUnder(roofZ0) - trussDepth(roofZ0), roofZ0 + 0.3], [x, yUnder(roofZ1) - trussDepth(roofZ1), roofZ1], 0.16));
    for (let k = 0; k <= panels; k++) {
      const z = roofZ0 + 0.3 + (k / panels) * (roofZ1 - roofZ0 - 0.3);
      const top = [x, yUnder(z), z], bot = [x, yUnder(z) - trussDepth(z), z];
      columns.push(member(top, bot, 0.08));
      if (k < panels) {
        const z2 = roofZ0 + 0.3 + ((k + 1) / panels) * (roofZ1 - roofZ0 - 0.3);
        columns.push(k % 2 ? member(top, [x, yUnder(z2) - trussDepth(z2), z2], 0.08) : member(bot, [x, yUnder(z2), z2], 0.08));
      }
    }
  }
  // purlins: rails along the stand under the sheets, between the trusses
  for (let k = 0; k <= 4; k++) {
    const z = roofZ0 + 0.4 + (k / 4) * (roofZ1 - roofZ0 - 0.8);
    columns.push(member([-h - 1, yUnder(z) - 0.06, z], [h + 1, yUnder(z) - 0.06, z], 0.1));
  }
  // a railing along the front wall's top
  const RAIL = 1.0;
  for (let x = -h + 0.1; x <= h; x += 2) columns.push(member([x, FRONT, 0.06], [x, FRONT + RAIL, 0.06], 0.05));
  columns.push(member([-h, FRONT + RAIL, 0.06], [h, FRONT + RAIL, 0.06], 0.06));
  columns.push(member([-h, FRONT + RAIL / 2, 0.06], [h, FRONT + RAIL / 2, 0.06], 0.04));
  // the aisles (no seats there: see seatCrowd): a half step in each row and a handrail up the middle
  for (let a = 0; a < L - AISLE_WIDTH; a += AISLE_EVERY) {
    const xc = -h + a + AISLE_WIDTH / 2;
    for (let r = 0; r < rows; r++) {
      concrete.push(ribbonBoxAt(AISLE_WIDTH, ROW_RISE / 2, ROW_DEPTH / 2, xc, yRow(r) + ROW_RISE / 4, r * ROW_DEPTH + ROW_DEPTH * 0.75));
    }
    const y0 = FRONT + 0.9, y1 = top + 0.9;
    columns.push(member([xc, y0, 0.3], [xc, y1, depth - 0.3], 0.05));
    for (let r = 0; r < rows; r += 4) columns.push(member([xc, yRow(r), r * ROW_DEPTH + 0.3], [xc, yRow(r) + 0.9, r * ROW_DEPTH + 0.3], 0.05));
  }
  // stair towers behind the back wall (inside the footprint's margin: 2 m, see the other builders)
  if (L >= 40) {
    for (const sx of [-1, 1]) {
      const x = sx * (h - 6), zt = depth + 0.9, ht = top + 1.2;
      concrete.push(ribbonBoxAt(3.2, ht + PLINTH, 1.0, x, (ht - PLINTH) / 2, zt));
      // flights up its outside face, landing to landing
      const flights = Math.max(2, Math.round(ht / 2.2));
      for (let f = 0; f < flights; f++) {
        const ya = (f / flights) * ht, yb = ((f + 1) / flights) * ht, xa = x - 1.4 * (f % 2 ? -1 : 1);
        columns.push(member([xa, ya, zt + 0.7], [-xa + 2 * x, yb, zt + 0.7], 0.12));
        concrete.push(ribbonBoxAt(3.2, 0.15, 0.5, x, yb - 0.08, zt + 0.8)); // (to depth + 1.95)
      }
    }
  }
  const roofGeo = mergeGeometries(roof);
  // the sheets' own coordinates in metres (x along the stand, z up the slope), for the corrugations
  const rp = roofGeo.attributes.position, uvm = new Float32Array(rp.count * 2);
  for (let i = 0; i < rp.count; i++) {
    uvm[i * 2] = rp.getX(i);
    uvm[i * 2 + 1] = rp.getZ(i);
  }
  roofGeo.setAttribute('uvm', new THREE.BufferAttribute(uvm, 2));
  return {
    concrete: mergeGeometries(concrete), seats: mergeGeometries(seats), ads: mergeGeometries(ads),
    roof: roofGeo, columns: mergeGeometries(columns), depth, yRow, roofTop: roofFront,
  };
}

/** A square-section bar (side w) from a to b. */
function member(a, b, w) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = ribbonBox(w, len, w);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  g.applyQuaternion(q);
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return g;
}

function ribbonBoxAt(w, hgt, d, x, y, z) {
  const g = ribbonBox(w, hgt, d);
  g.translate(x, y, z);
  return g;
}

// ---------------------------------------------------------------- crowd

// the atlas's people by kind (src/crowdAtlas.js)
const SEATED = [], CHEERING = [], STANDING = [];
CROWD_ATLAS.people.forEach((p, i) => (p.cheer ? CHEERING : p.seated ? SEATED : STANDING).push(i));

/**
 * Fills a stand's seats: `people` gets each spectator's pivot and facing (world), atlas person,
 * colours and animation. Fuller in the main stand (5-15 % of seats empty unless the circuit's
 * list says otherwise); most sit, a few cheer or stand; fans in team colours sit in clusters.
 */
function seatCrowd(site, geo, frame, X, Z, rand, people) {
  const { L, rows } = site;
  const fill = site.fill ?? (site.main ? 0.94 : 0.87);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  // a few blocks of fans, a team colour each
  const clusters = [];
  for (let k = Math.max(1, Math.round(L / 22)); k > 0; k--) {
    clusters.push({ x: (rand() - 0.5) * L, r: rand() * rows, rad: 3 + rand() * 5, shirt: pick(TEAM_SHIRTS) });
  }
  const back = CROWD_ATLAS.pivotForward;
  const p = new THREE.Vector3();
  for (let r = 0; r < rows; r++) {
    for (let x = -L / 2 + 0.4; x <= L / 2 - 0.4; x += SEAT_PITCH) {
      if ((x + L / 2) % AISLE_EVERY < AISLE_WIDTH) continue;
      if (rand() > fill) continue;
      p.set(x + (rand() - 0.5) * 0.08, geo.yRow(r), r * ROW_DEPTH + 0.52 - back).applyMatrix4(frame);
      // facing the track (local -Z), give or take
      const j = (rand() - 0.5) * 0.5;
      const fx = X.x * Math.sin(j) - Z.x * Math.cos(j), fz = X.z * Math.sin(j) - Z.z * Math.cos(j);
      const kind = rand();
      const person = kind < 0.06 ? pick(STANDING) : kind < 0.14 ? pick(CHEERING) : pick(SEATED);
      let shirt = rand() < 0.12 ? pick(TEAM_SHIRTS) : pick(SHIRTS);
      for (const c of clusters) {
        if (Math.hypot(x - c.x, (r - c.r) * ROW_DEPTH) < c.rad && rand() < 0.7) shirt = c.shirt;
      }
      people.push({
        x: p.x, y: p.y, z: p.z, yaw: Math.atan2(fx, fz), person, shirt, pants: pick(PANTS),
        phase: rand(), cheer: CROWD_ATLAS.people[person].cheer ? 1 : 0,
      });
    }
  }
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
  const seed = Math.round(P.length * 10);
  const rand = rng(seed); // the stands' seat colours
  const crowdRand = rng(seed ^ 0x5bd1e995); // the crowd (its own, so the stands keep their colours whatever it draws)
  const surfaces = MOBILE ? null : standTextures(uniform);
  const concrete = concreteMaterial(surfaces);
  const roofMat = roofMaterial(surfaces);
  const steel = steelMaterial();
  // shared by every stand, so the stands can be drawn together (src/staticScene.js)
  const ads = adMaterial(), seats = seatMaterial();
  const seatColor = new THREE.Color();
  const people = []; // { x, y, z, yaw, person, shirt, pants, phase, cheer }
  const footprints = [];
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

    if (!MOBILE) seatCrowd(site, geo, frame, X, Z, crowdRand, people);
  });

  if (MOBILE) return footprints; // no crowd on Low
  const tex = crowdTextures();
  if (!tex || !people.length) return footprints; // (no page: the Node scripts)
  const count = people.length;
  const geo = impostorGeometry();
  const cA = new Float32Array(count * 4), cB = new Float32Array(count * 4), cP = new Float32Array(count * 4);
  const c = new THREE.Color(), m = new THREE.Matrix4();
  const crowd = new THREE.InstancedMesh(geo, crowdMaterial(tex), count);
  people.forEach((p, k) => {
    crowd.setMatrixAt(k, m.makeTranslation(p.x, p.y, p.z)); // (for the bounds: the material places them from cP)
    c.setHex(p.shirt).toArray(cA, k * 4);
    cA[k * 4 + 3] = p.person + Math.min(0.999, (p.yaw + Math.PI) / (2 * Math.PI));
    c.setHex(p.pants).toArray(cB, k * 4);
    cB[k * 4 + 3] = p.phase;
    cP.set([p.x, p.y, p.z, p.cheer], k * 4);
  });
  geo.setAttribute('cA', new THREE.InstancedBufferAttribute(cA, 4));
  geo.setAttribute('cB', new THREE.InstancedBufferAttribute(cB, 4));
  geo.setAttribute('cP', new THREE.InstancedBufferAttribute(cP, 4));
  crowd.computeBoundingSphere();
  crowd.receiveShadow = true;
  crowd.visible = false; // until the atlas is in
  tex.ready.then((ok) => { crowd.visible = ok; });
  group.add(crowd);
  return footprints;
}
