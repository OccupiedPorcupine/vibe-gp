// The real city around a street circuit (def.city, from OpenStreetMap via
// scripts/fetch-city.mjs): every building footprint extruded on the terrain, the tunnels
// (P.tunnels) and old fortress walls (def.city.walls).
//
//  - buildCityscape: footprints that would stand on the road, the pit lane or a grandstand
//    are clipped back behind the walls (or dropped); buildings over a tunnel are kept and
//    stand on its roof. Walls and flat roofs merged into one mesh per TILE, one facade
//    material: storeys and windows come from the shader (uv = bays along the wall, metres
//    up), the colour per building from a vertex colour.
//  - buildTunnels: side walls, ceiling and roof over the road wall to wall, portals and
//    rows of ceiling lights; a shade mask darkens everything under the ceiling.
//  - buildCityWalls: thick crenellated sandstone walls with round towers, cut where they
//    would cross the track's corridor.
//
// Map coordinates: +x east, +y north; world.x = x, world.z = -y.
import * as THREE from 'three/webgpu';
import {
  attribute, color, float, vec2, vec3, vec4, uv, mix, step, fract, floor, abs, max, min,
  smoothstep, positionWorld, normalWorld, mx_noise_float, texture, materialColor, mod, pow, sin,
  cameraPosition, length, fwidth, bumpMap,
} from 'three/tsl';
import { nightU } from './night.js';
import { VERGE } from './terrain.js';
import { OCC, makeOccupied, tunnelFlank, tunnelHillMesh, TUNNEL_SLOPE, TUNNEL_TOP } from './terrainCore.js';
import { PIT } from './trackPath.js';
import { planRetainingWalls } from './retainingPlan.js';
import { simpleMaterial, tnoise, fineGrain, wetten } from './materials.js';
import { MOBILE } from './quality.js';

const TILE = 350; // building meshes are merged per tile so views and shadows cull whole tiles
const CEIL = 6.5; // tunnel ceiling above the road (m)
const ROOF = 7.7; // top of the tunnel's roof slab above the road (m)
const FILL = 7; // strength of the fill light under a ceiling
const TUNNEL_OUT = 2.2; // tunnel structure reaches this far beyond the barrier face (m)
const CLEAR = 1.0; // buildings keep this far back from the walls (m)

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Barrier offset on one side (wall line + any tyre stack), as the concrete stands. */
const wallAt = (P, i, side) => (side > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i]);

export function polyArea(pts) {
  let a = 0;
  for (let k = 0; k < pts.length; k++) {
    const [x0, z0] = pts[k], [x1, z1] = pts[(k + 1) % pts.length];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}

export function inPoly(pts, x, z) {
  let inside = false;
  for (let k = 0, j = pts.length - 1; k < pts.length; j = k++) {
    const [xi, zi] = pts[k], [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Keep the part of a polygon where (p - o) . n >= d (Sutherland-Hodgman, one plane). */
export function clipHalf(pts, ox, oz, nx, nz, d) {
  const out = [];
  const f = (p) => (p[0] - ox) * nx + (p[1] - oz) * nz - d;
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], b = pts[(k + 1) % pts.length];
    const fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  // drop near-duplicate points
  return out.filter((p, k) => {
    const q = out[(k + 1) % out.length];
    return out.length < 2 || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05;
  });
}

/** Points every `step` m along the polygon's outline (closed). */
export function densify(pts, stepLen) {
  const out = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], b = pts[(k + 1) % pts.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepLen));
    for (let m = 0; m < n; m++) out.push([a[0] + ((b[0] - a[0]) * m) / n, a[1] + ((b[1] - a[1]) * m) / n]);
  }
  return out;
}

/**
 * Which points are inside the circuit's corridor: the track out to its walls (+ pad),
 * the pit lane and its garage block. probe() reports the deepest sample it is inside.
 */
export class Corridor {
  constructor(P, pad) {
    this.P = P;
    this.pad = pad;
    this.cell = 16;
    this.grid = new Map();
    let reach = 0;
    for (let i = 0; i < P.N; i++) {
      this.add(P.px[i], P.pz[i], i);
      reach = Math.max(reach, wallAt(P, i, 1), wallAt(P, i, -1));
    }
    const pit = P.pit;
    if (pit) {
      for (let j = 0; j < pit.N; j++) {
        this.add(pit.px[j], pit.pz[j], -1 - j);
        reach = Math.max(reach, this.pitLim(j, pit.outer));
      }
    }
    this.R = Math.ceil((reach + pad + 4) / this.cell);
  }

  add(x, z, id) {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    if (!this.grid.has(k)) this.grid.set(k, []);
    this.grid.get(k).push(id);
  }

  key(cx, cz) {
    return cx * 100003 + cz;
  }

  /** Pit-lane corridor half width on one side (left = +1): the garage block on its outer side. */
  pitLim(j, side) {
    const pit = this.P.pit;
    if (side !== pit.outer) return PIT.hw + 2.5;
    return pit.outerHw(j) + PIT.wallClear + (pit.inGarage(j) || Math.abs(j * pit.ds - (pit.garageStart + pit.garageEnd) / 2) < (pit.garageEnd - pit.garageStart) / 2 + 12 ? 17 : 2.5);
  }

  /**
   * Deepest corridor sample containing (x, z): { pen (m inside), i (main sample) or j
   * (pit sample), side, ox, oz, nx, nz, lim } or null. `limFn(i, side)` overrides the main
   * corridor half width (default: barrier + pad).
   */
  probe(x, z, limFn = null, pitToo = true) {
    const P = this.P, pit = P.pit;
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell), R = this.R;
    let best = null;
    for (let gx = cx - R; gx <= cx + R; gx++) {
      for (let gz = cz - R; gz <= cz + R; gz++) {
        const list = this.grid.get(this.key(gx, gz));
        if (!list) continue;
        for (const id of list) {
          let ox, oz, tx, tz, lx, lz, ds;
          if (id >= 0) {
            ox = P.px[id]; oz = P.pz[id]; tx = P.tx[id]; tz = P.tz[id]; lx = P.leftX(id); lz = P.leftZ(id); ds = P.ds;
          } else {
            if (!pitToo) continue;
            const j = -1 - id;
            ox = pit.px[j]; oz = pit.pz[j]; tx = pit.tx[j]; tz = pit.tz[j]; lx = pit.leftX(j); lz = pit.leftZ(j); ds = pit.ds;
          }
          const dx = x - ox, dz = z - oz;
          if (Math.abs(dx * tx + dz * tz) > ds * 0.75) continue;
          const lat = dx * lx + dz * lz;
          const side = lat >= 0 ? 1 : -1;
          const lim = id >= 0 ? (limFn ? limFn(id, side) : wallAt(P, id, side) + this.pad) : this.pitLim(-1 - id, side);
          if (lim <= 0) continue;
          const pen = lim - Math.abs(lat);
          if (pen > 0 && (!best || pen > best.pen)) {
            best = { pen, i: id >= 0 ? id : -1, j: id >= 0 ? -1 : -1 - id, side, ox, oz, nx: lx * side, nz: lz * side, lim };
          }
        }
      }
    }
    return best;
  }

  /** Corridor centre points inside a polygon (the road runs right through it)? */
  crossing(pts, bb) {
    const P = this.P, pit = P.pit;
    const hits = [];
    const cx0 = Math.floor(bb[0] / this.cell), cx1 = Math.floor(bb[2] / this.cell);
    const cz0 = Math.floor(bb[1] / this.cell), cz1 = Math.floor(bb[3] / this.cell);
    for (let gx = cx0; gx <= cx1; gx++) {
      for (let gz = cz0; gz <= cz1; gz++) {
        for (const id of this.grid.get(this.key(gx, gz)) ?? []) {
          const x = id >= 0 ? P.px[id] : pit.px[-1 - id], z = id >= 0 ? P.pz[id] : pit.pz[-1 - id];
          if (x >= bb[0] && x <= bb[2] && z >= bb[1] && z <= bb[3] && inPoly(pts, x, z)) hits.push(id);
        }
      }
    }
    return hits;
  }
}

/** Lap-sample flags for every def.tunnels range (+ margin samples each end). */
function tunnelFlags(P, def, margin = 0) {
  const flags = new Uint8Array(P.N);
  for (const [s0, s1] of P.tunnels) {
    const a = Math.ceil(s0 / P.ds) - margin, b = Math.floor(s1 / P.ds) + margin;
    for (let i = a; i <= b; i++) flags[P.wrap(i)] = 1;
  }
  return flags;
}

export function bbox(pts) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  return [x0, z0, x1, z1];
}

/** Douglas-Peucker on a closed outline: drop corners within `tol` metres of the line between their neighbours. */
function simplify(pts, tol) {
  if (pts.length <= 4) return pts;
  // split at the two points furthest apart, simplify both halves
  let a = 0, b = 0, best = -1;
  for (let k = 0; k < pts.length; k++) {
    const d = Math.hypot(pts[k][0] - pts[0][0], pts[k][1] - pts[0][1]);
    if (d > best) { best = d; b = k; }
  }
  const run = (i0, i1) => {
    const seg = [];
    for (let k = i0; ; k = (k + 1) % pts.length) { seg.push(pts[k]); if (k === i1) break; }
    return seg;
  };
  const dp = (seg) => {
    if (seg.length < 3) return seg;
    let worst = 0, wi = 0;
    for (let k = 1; k < seg.length - 1; k++) {
      const d = segDist(seg[k][0], seg[k][1], seg[0], seg[seg.length - 1]);
      if (d > worst) { worst = d; wi = k; }
    }
    if (worst <= tol) return [seg[0], seg[seg.length - 1]];
    return [...dp(seg.slice(0, wi + 1)).slice(0, -1), ...dp(seg.slice(wi))];
  };
  const out = [...dp(run(a, b)).slice(0, -1), ...dp(run(b, a)).slice(0, -1)];
  return out.length >= 3 ? out : pts;
}

/**
 * The circuit's landmark file (def.landmarks, src/tracks/landmarks/<id>.js; src/landmarks.js has
 * the format) as far as the generated buildings are concerned: which ones its `hide` areas drop,
 * which one each `footprint` item reshapes (the building its `at` point stands in), and which
 * stand on a `rock`. World coordinates (x, z = -map y). `used` counts the matches, so a check can
 * tell an entry that matches nothing (the OSM data moved under it).
 */
export function landmarkMatchers(def) {
  const lm = def.landmarks ?? {};
  const w = ([x, y]) => [x, -y];
  const used = new Map();
  const hit = (e) => used.set(e, (used.get(e) ?? 0) + 1);
  const hides = (lm.hide ?? []).map((e) => ({ e, c: e.at && w(e.at), pts: e.pts?.map(w) }));
  const items = lm.items ?? [];
  const prints = items.filter((it) => it.kind === 'footprint').map((it) => ({ it, at: w(it.at) }));
  const rocks = items.filter((it) => it.kind === 'rock').map((it) => ({ it, pts: it.pts.map(w) }));
  const centre = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  return {
    used,
    any: hides.length + prints.length + rocks.length > 0,
    /** The hide entry dropping a building with this outline (its centroid inside the area), or null. */
    hidden(pts) {
      const [cx, cz] = centre(pts);
      const h = hides.find((e) => (e.c ? Math.hypot(cx - e.c[0], cz - e.c[1]) <= e.e.r : inPoly(e.pts, cx, cz)));
      if (h) hit(h.e);
      return h?.e ?? null;
    },
    /** The footprint item reshaping this building (its `at` inside the outline), or null. */
    footprint(pts) {
      const f = prints.find((p) => inPoly(pts, p.at[0], p.at[1]));
      if (f) hit(f.it);
      return f?.it ?? null;
    },
    /** The rock item a building with this outline stands on (its centroid inside), or null. */
    rock(pts) {
      const [cx, cz] = centre(pts);
      const r = rocks.find((r) => inPoly(r.pts, cx, cz));
      if (r) hit(r.it);
      return r?.it ?? null;
    },
  };
}

/** Keep a landmark's footprint off a grandstand: cut it back behind or beside the stand, whichever keeps most. */
function clipOffStand(pts, f) {
  const opts = [
    [f.dx, f.dz, f.depth + 2], [-f.dx, -f.dz, 2], [f.ax, f.az, f.L / 2 + 2], [-f.ax, -f.az, f.L / 2 + 2],
  ].map(([nx, nz, d]) => clipHalf(pts, f.ox, f.oz, nx, nz, d)).filter((p) => p.length >= 3);
  return opts.sort((a, b) => polyArea(b) - polyArea(a))[0] ?? [];
}

/** A footprint cut into `steps` bands across direction (tx, tz) (world), as [{ pts, k }] (k = 0 first). */
function bands(pts, tx, tz, steps) {
  const l = Math.hypot(tx, tz) || 1;
  tx /= l; tz /= l;
  const proj = pts.map(([x, z]) => x * tx + z * tz);
  const lo = Math.min(...proj), hi = Math.max(...proj), w = (hi - lo) / steps;
  const out = [];
  for (let k = 0; k < steps; k++) {
    let p = k ? clipHalf(pts, 0, 0, tx, tz, lo + w * k) : pts;
    if (k < steps - 1 && p.length >= 3) p = clipHalf(p, 0, 0, -tx, -tz, -(lo + w * (k + 1)));
    if (p.length >= 3 && polyArea(p) > 4) out.push({ pts: p, k });
  }
  return out;
}

/**
 * Decide what to build: each kept building as { pts (world xz, CCW seen from above),
 * height, minHeight, tunnel (true: stands on a tunnel roof), lm (the landmark footprint item
 * reshaping it), band (its terrace step), rock (the landmark rock it stands on) }. Pure data
 * (no three.js), so scripts can check it. Returns { list, stats, corridor, matchers }.
 */
export function planBuildings(P, def, stands = []) {
  const corridor = new Corridor(P, CLEAR);
  const inTunnel = tunnelFlags(P, def, 3);
  const matchers = landmarkMatchers(def);
  const inStand = (f, x, z) => {
    const a = (x - f.ox) * f.ax + (z - f.oz) * f.az, d = (x - f.ox) * f.dx + (z - f.oz) * f.dz;
    return Math.abs(a) < f.L / 2 + 2 && d > -2 && d < f.depth + 2;
  };
  const standHit = (x, z) => stands.some((f) => inStand(f, x, z));
  const standCorners = stands.map((f) => [[-1, 0], [1, 0], [-1, 1], [1, 1], [0, 0.5]].map(([sa, sd]) => [
    f.ox + f.ax * (sa * f.L) / 2 + f.dx * sd * f.depth, f.oz + f.az * (sa * f.L) / 2 + f.dz * sd * f.depth,
  ]));
  const stats = { total: 0, kept: 0, clipped: 0, dropped: 0, tunnel: 0, stand: 0, hidden: 0, landmark: 0 };
  const list = [];
  // one outline through the checks: grandstands, then the road (kept, on a tunnel roof, clipped back or dropped)
  const place = (pts, height, minHeight, extra) => {
    const area0 = polyArea(pts);
    let bb = bbox(pts);
    // grandstands: drop (a landmark is cut back off the stand instead)
    const onStand = (q) => densify(q, 2).some(([x, z]) => standHit(x, z)) || standCorners.some((cs) => cs.some(([x, z]) => inPoly(q, x, z)));
    if (extra.lm) {
      stands.forEach((f, n) => {
        if (pts.length >= 3 && (densify(pts, 2).some(([x, z]) => inStand(f, x, z)) || standCorners[n].some(([x, z]) => inPoly(pts, x, z)))) pts = clipOffStand(pts, f);
      });
      if (pts.length < 3 || polyArea(pts) < area0 * 0.3) {
        stats.stand++;
        return;
      }
      bb = bbox(pts);
    } else if (onStand(pts)) {
      stats.stand++;
      return;
    }
    // the road: over a tunnel it is fine (the building stands on the roof), else clip back
    const cross = corridor.crossing(pts, bb);
    const probes = densify(pts, 1.5).map(([x, z]) => corridor.probe(x, z)).filter(Boolean);
    if (!cross.length && !probes.length) {
      list.push({ pts, height, minHeight, tunnel: false, ...extra });
      stats.kept++;
      return;
    }
    const tunnelOnly = cross.every((id) => id >= 0 && inTunnel[id]) && probes.every((p) => p.i >= 0 && inTunnel[p.i]);
    if (tunnelOnly) {
      list.push({ pts, height, minHeight, tunnel: true, ...extra });
      stats.tunnel++;
      return;
    }
    if (cross.length) {
      stats.dropped++;
      return;
    }
    let ok = false;
    for (let it = 0; it < 12 && pts.length >= 3; it++) {
      let worst = null;
      for (const [x, z] of densify(pts, 1.0)) {
        const p = corridor.probe(x, z);
        if (p && (!worst || p.pen > worst.pen)) worst = p;
      }
      if (!worst) {
        ok = true;
        break;
      }
      pts = clipHalf(pts, worst.ox, worst.oz, worst.nx, worst.nz, worst.lim + 0.15);
    }
    bb = pts.length >= 3 ? bbox(pts) : bb;
    if (!ok || pts.length < 3 || polyArea(pts) < Math.max(25, area0 * 0.3) || corridor.crossing(pts, bb).length) {
      stats.dropped++;
      return;
    }
    list.push({ pts, height, minHeight, tunnel: false, ...extra });
    stats.clipped++;
  };
  for (const b of def.city?.buildings ?? []) {
    stats.total++;
    const [height, minHeight] = b;
    let pts = [];
    for (let k = 2; k + 1 < b.length; k += 2) pts.push([b[k], -b[k + 1]]);
    if (pts.length < 3) continue;
    if (polyArea(pts) < 0) pts.reverse(); // CCW in (x, z) maths terms
    if (polyArea(pts) < 4) continue;
    if (matchers.any) {
      // the circuit's landmark file: hidden, reshaped or lifted onto a rock
      if (matchers.hidden(pts)) {
        stats.hidden++;
        continue;
      }
      const lm = matchers.footprint(pts), rock = matchers.rock(pts);
      if (lm) {
        stats.landmark++;
        // its own outline, simplified (the mansard and parapet follow it), maybe in terrace steps
        pts = simplify(pts, 1.2);
        const t = lm.terraces;
        const parts = t ? bands(pts, t.toward[0], -t.toward[1], t.steps) : [{ pts, k: 0 }];
        for (const { pts: q, k } of parts) place(q, lm.h - k * (t?.drop ?? 0), 0, { lm, band: k, rock });
        continue;
      }
      if (rock) {
        place(pts, height, minHeight, { rock });
        continue;
      }
    }
    place(pts, height, minHeight, {});
  }
  return { list, stats, corridor, matchers };
}

// ---------------------------------------------------------------- mesh building

/** Growable vertex arrays: position, normal, uv, color, facade (kind, seed, wall height). */
export class Builder {
  constructor() {
    this.pos = []; this.nor = []; this.uv = []; this.col = []; this.fac = []; this.idx = [];
  }

  get count() {
    return this.pos.length / 3;
  }

  v(p, n, u, c, f) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u[0], u[1]);
    if (c) this.col.push(c[0], c[1], c[2]);
    if (f) this.fac.push(f[0], f[1], f[2]);
    return this.count - 1;
  }

  /** Triangle a, b, c (indices), flipped if needed so it faces along n. */
  tri(a, b, c, n) {
    const P = this.pos;
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const d = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    if (d >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  /** Quad a-b-c-d (in order around it) facing n. Each corner: [pos, uv]. */
  quad(corners, n, c, f) {
    const [a, b, cc, d] = corners.map(([p, u]) => this.v(p, n, u, c, f));
    this.tri(a, b, cc, n);
    this.tri(a, cc, d, n);
  }

  /** Quad a-b-c-d facing n. Each corner: [pos, uv, facade]. */
  quad4(corners, n) {
    const [a, b, cc, d] = corners.map(([p, u, f]) => this.v(p, n, u, null, f));
    this.tri(a, b, cc, n);
    this.tri(a, cc, d, n);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.fac.length) g.setAttribute('facade', new THREE.Float32BufferAttribute(this.fac, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

export const hex = (h) => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};
// facades (linear colours via THREE.Color), and roofs
const PALETTES = {
  monaco: {
    walls: [0xf1e6cc, 0xead7a8, 0xe3b98a, 0xe9a98c, 0xf2dd96, 0xf5f2ea, 0xe8c6a6, 0xdcc08f, 0xf0cfb8, 0xd99a72],
    glass: [0x8ea8b6, 0x6f8b99, 0x9db3b4, 0x7d93a3],
    roofs: [0xa9553a, 0xb8644a, 0x9a8f84, 0xa49d92],
    glassFrom: 42, // buildings this tall may be modern glass towers
  },
  baku: {
    walls: [0xd9c49a, 0xe2d4b6, 0xcdb68a, 0xd4bf98, 0xe6dcc6, 0xc7ad80, 0xddcba8],
    glass: [0x86a2b4, 0x6c8797, 0x93aab8, 0x7a8e9c],
    roofs: [0x9d968a, 0xb0a48c, 0x8d877d],
    glassFrom: 34,
  },
};

/**
 * Facade material. uv.x = bay coordinate along the wall (integer bays per wall segment),
 * uv.y = metres above the building's foot; facade = (kind: 0 masonry / 1 glass / 2 a bare
 * concrete frame still being built, seed, wall top in the same metres). Roofs (normal up) take
 * the plain vertex colour. At night some windows light up, never a bare frame's (#148: only
 * real light sources glow).
 */
export function cityFacadeMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const f = attribute('facade', 'vec3');
  const kind = f.x, seed = f.y, top = f.z;
  const base = attribute('color', 'vec3');
  const u = uv().x, v = uv().y;
  const wall = step(abs(normalWorld.y), 0.5);
  const bronze = step(2.5, kind); // 3 = tinted glass (a landmark's `style: 'bronze'`): panes less mirror-like, lighter
  const frame = step(1.5, kind).mul(float(1).sub(bronze));
  const glassy = step(0.5, kind).mul(float(1).sub(frame));
  const storey = mix(mix(float(3.25), float(3.7), glassy), float(3.6), frame);
  const fy = fract(v.div(storey)), level = floor(v.div(storey));
  const bx = abs(fract(u).sub(0.5)); // 0 at the middle of a bay, 0.5 at its edges
  const below = step(v, top.sub(0.9)); // no windows in the cornice / parapet band
  // masonry: tall shuttered windows, shop fronts on the ground floor, a string course per storey
  const ground = step(level, 0.5);
  const winW = mix(float(0.19), float(0.25), fract(seed.mul(7.3)));
  const winM = step(bx, winW).mul(step(0.28, fy)).mul(step(fy, 0.86));
  const shop = step(bx, 0.4).mul(step(0.08, fy)).mul(step(fy, 0.8));
  const masonryWin = mix(winM, shop, ground).mul(below).mul(step(1.0, top.sub(2.5)));
  const shutters = step(0.45, fract(seed.mul(3.1))).mul(step(winW, bx)).mul(step(bx, winW.add(0.1))).mul(step(0.28, fy)).mul(step(fy, 0.86)).mul(float(1).sub(ground)).mul(below);
  const course = step(fy, 0.05).mul(float(1).sub(ground)).add(step(top.sub(0.9), v).mul(0.6)).clamp(0, 1);
  // glass: full-height panes between thin mullions, a dark spandrel at each floor slab
  const glassWin = step(bx, 0.46).mul(step(0.16, fy)).mul(below);
  // a frame: open floors between the slab edges and the columns
  const frameWin = step(bx, 0.43).mul(step(0.13, fy)).mul(below);
  const win = mix(mix(masonryWin, glassWin, glassy), frameWin, frame).mul(wall);
  const grime = mx_noise_float(positionWorld.mul(0.25)).mul(0.06).add(mx_noise_float(positionWorld.mul(1.7)).mul(0.03));
  const shutterCol = mix(color(0x55684a), color(0x7a5a3c), step(0.7, fract(seed.mul(5.7))));
  // masonry wall, courses a little lighter, shutters, then the panes
  let wallCol = base.mul(float(1).add(grime).add(course.mul(0.08)));
  wallCol = mix(wallCol, shutterCol, shutters);
  const spandrel = base.mul(0.45);
  const glassCol = mix(mix(vec3(0.11, 0.13, 0.15), base.mul(mix(float(0.55), float(0.8), bronze)), glassy), vec3(0.035, 0.035, 0.04), frame);
  const facade = mix(mix(wallCol, spandrel, glassy), glassCol, win);
  const roof = base.mul(float(0.92).add(mx_noise_float(positionWorld.xz.mul(0.4)).mul(0.08)));
  m.colorNode = mix(roof, facade, wall);
  m.roughnessNode = mix(float(0.88), mix(mix(float(0.25), mix(float(0.08), float(0.3), bronze), glassy), float(0.95), frame), win);
  m.metalnessNode = mix(float(0.0), mix(float(0.3), mix(float(0.75), float(0.15), bronze), glassy), win.mul(float(1).sub(frame)));
  // at night about a third of the windows are lit
  const cell = vec3(floor(u), level, seed.mul(173.0)).mul(0.731);
  const on = smoothstep(0.1, 0.18, mx_noise_float(cell));
  const tint = mix(color(0xffc98a), color(0xdce8ff), smoothstep(-0.2, 0.2, mx_noise_float(cell.mul(1.9).add(5.3))));
  m.emissiveNode = tint.mul(win.mul(on).mul(nightU).mul(float(1).sub(frame)).mul(1.15));
  return m;
}

/**
 * Real buildings around the circuit: see the module header. Returns { occupied(x, z) }
 * (is there a building here?) for other scenery to keep out of, and roofAt(x, z, pad):
 * the highest roof of the buildings within pad metres of (x, z), or null.
 */
export function buildCityscape(P, field, stands, group, def, material = null) {
  const { list, stats } = planBuildings(P, def, stands);
  const pal = PALETTES[def.id] ?? PALETTES.monaco;
  const tunnelCorr = def.tunnels ? new Corridor(P, 0) : null;
  const tFlags = tunnelFlags(P, def, 0);
  // under the tunnel's roof: inside the tunnel structure's footprint, within the tunnel range
  const roofLim = (i, side) => (tFlags[i] ? wallAt(P, i, side) + 0.3 + TUNNEL_OUT + 0.2 : -1);
  const tiles = new Map();
  // occupancy grid (4 m cells) so trees keep out of buildings
  const occ = new Set(); // (cells of OCC metres, key okey)
  const okey = (cx, cz) => cx * 100003 + cz;
  const built = []; // { pts, bb, top } of each building raised
  const marks = []; // the landmark footprints as built: { it, pts, foot, base, top, roofTop, band, tunnel }
  for (const b of list) {
    const pts = b.pts;
    const ys = pts.map(([x, z]) => field.sample(x, z).y);
    const gMin = Math.min(...ys), gAvg = ys.reduce((a, y) => a + y, 0) / ys.length;
    let foot = gMin - 1.2;
    let top = gAvg + Math.max(3.5, b.height);
    // each building's own random stream, from its outline: hiding or reshaping one doesn't
    // change the look of the others
    const rand = rng(Math.round(pts[0][0] * 10) * 73856093 ^ Math.round(pts[0][1] * 10) * 19349663 ^ pts.length * 83492791);
    const r = rand(), r2 = rand();
    let glass = b.height >= pal.glassFrom && r < (b.height > 70 ? 0.75 : 0.45);
    let wallCol = hex(glass ? pal.glass[Math.floor(r2 * pal.glass.length)] : pal.walls[Math.floor(r2 * pal.walls.length)]);
    const shade = 0.94 + rand() * 0.1;
    for (let k = 0; k < 3; k++) wallCol[k] *= shade;
    const lowRoof = def.id === 'monaco' && b.height < 24 && rand() < 0.7;
    let roofCol = hex(lowRoof ? pal.roofs[Math.floor(rand() * 2)] : pal.roofs[2 + Math.floor(rand() * (pal.roofs.length - 2))]);
    let seed = rand();
    let bay = glass ? 1.6 : 2.7 + seed * 0.9;
    let kind = glass ? 1 : 0;
    const it = b.lm;
    // on a landmark rock (src/landmarks.js): from its top
    let base = b.rock ? b.rock.top : gAvg;
    if (b.rock) {
      foot = base - 0.6;
      top = base + Math.max(3.5, b.height);
    }
    if (it) {
      // a landmark footprint: its own colours, height and roof, from its base: a fixed height, the
      // road beside it (a building fronting the track on a slope), or the ground
      glass = it.style === 'glass';
      kind = it.style === 'frame' ? 2 : glass ? 1 : 0;
      wallCol = hex(it.color ?? 0xeee4cf);
      roofCol = hex(it.roof?.color ?? 0x8f8a82);
      seed = nameSeed(it.name);
      bay = it.bay ?? (glass ? 1.6 : 3.2);
      if (typeof it.base === 'number') base = it.base;
      else if (it.base === 'road') {
        let best = null;
        for (const [x, z] of pts) {
          const q = P.query(x, z);
          if (!best || Math.abs(q.lateral) < Math.abs(best.lateral)) best = q;
        }
        base = P.py[best.i];
      }
      foot = Math.min(foot, base - 1.2);
      top = base + Math.max(3.5, b.height);
    }
    // each outline piece: [x0, z0, x1, z1, foot] (a tunnel building's walls over the tunnel start on its roof)
    let pieces = [];
    let roofMax = -Infinity;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k], c = pts[(k + 1) % pts.length];
      if (!b.tunnel) {
        pieces.push([a[0], a[1], c[0], c[1], null]);
        continue;
      }
      const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 1.5));
      for (let m = 0; m < n; m++) {
        const t0 = m / n, t1 = (m + 1) / n, tm = (t0 + t1) / 2;
        const pr = tunnelCorr.probe(a[0] + (c[0] - a[0]) * tm, a[1] + (c[1] - a[1]) * tm, roofLim, false);
        const y = pr ? P.py[pr.i] + ROOF : null;
        if (y !== null) roofMax = Math.max(roofMax, y);
        const p0 = [a[0] + (c[0] - a[0]) * t0, a[1] + (c[1] - a[1]) * t0];
        const p1 = [a[0] + (c[0] - a[0]) * t1, a[1] + (c[1] - a[1]) * t1];
        const last = pieces[pieces.length - 1];
        // merge consecutive pieces with the same foot
        if (last && m > 0 && (last[4] === null) === (y === null) && (y === null || Math.abs(last[4] - y) < 0.3)) {
          last[2] = p1[0]; last[3] = p1[1];
        } else pieces.push([p0[0], p0[1], p1[0], p1[1], y]);
      }
    }
    if (b.tunnel && roofMax > -Infinity) top = Math.max(top, roofMax + 6.5);
    const under = b.minHeight > 0 ? gAvg + b.minHeight : null;
    if (under !== null) foot = under;
    if (top < foot + 2.5) continue;
    built.push({ pts, bb: bbox(pts), top, h: top - (b.rock ? base : gAvg) });
    const wallTop = top - foot;
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const tk = `${Math.floor(cx / TILE)},${Math.floor(cz / TILE)}`;
    if (!tiles.has(tk)) tiles.set(tk, new Builder());
    const B = tiles.get(tk);
    // a landmark standing on the road's level above a slope: a plain plinth (no windows) down to the ground
    const plinth = it && it.base !== undefined && base - foot > 2 ? base : null;
    const fac = plinth === null ? [kind, seed, wallTop] : [kind, seed, top - plinth];
    const plinthFac = [0, seed, 0], plinthCol = wallCol.map((c) => c * 0.86);
    // walls: one quad per outline piece, bays fitted to its length, continuing around the building
    let uAcc = 0;
    for (const [x0, z0, x1, z1, pf] of pieces) {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const nb = len < 1.6 ? 0 : Math.max(1, Math.round(len / bay));
      const f0 = pf ?? foot;
      // outward normal of a CCW (x, z) outline: (dz, -dx)
      const n = [(z1 - z0) / len, 0, -(x1 - x0) / len];
      const u0 = nb ? uAcc : uAcc + 0.5, u1 = nb ? uAcc + nb : uAcc + 0.5; // no bays on short walls
      if (plinth !== null) {
        B.quad([
          [[x0, f0, z0], [u0, 0]], [[x1, f0, z1], [u1, 0]], [[x1, plinth, z1], [u1, plinth - f0]], [[x0, plinth, z0], [u0, plinth - f0]],
        ], n, plinthCol, plinthFac);
        B.quad([
          [[x0, plinth, z0], [u0, 0]], [[x1, plinth, z1], [u1, 0]], [[x1, top, z1], [u1, top - plinth]], [[x0, top, z0], [u0, top - plinth]],
        ], n, wallCol, fac);
      } else {
        const v0 = f0 - foot;
        B.quad([
          [[x0, f0, z0], [u0, v0]], [[x1, f0, z1], [u1, v0]], [[x1, top, z1], [u1, wallTop]], [[x0, top, z0], [u0, wallTop]],
        ], n, wallCol, fac);
      }
      uAcc += nb;
    }
    // a landmark's mansard: a steep slate slope (its dormers from the facade's windows) up to a
    // flat top set in from the walls
    let roofPts = pts, roofTop = top;
    if (it?.roof?.shape === 'mansard') {
      const rh = it.roof.h ?? 4;
      const inner = insetOutline(pts, rh * 0.6);
      if (inner) {
        const rfac = [0, seed, rh];
        let u = 0;
        for (let k = 0; k < pts.length; k++) {
          const a = pts[k], c = pts[(k + 1) % pts.length], ai = inner[k], ci = inner[(k + 1) % pts.length];
          const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
          if (len < 0.05) continue;
          const nb = len < 2 ? 0 : Math.max(1, Math.round(len / bay));
          const ox = (c[1] - a[1]) / len, oz = -(c[0] - a[0]) / len, ny = 0.38; // outward, tilted up (~68 degree slope)
          const n = [ox * 0.925, ny, oz * 0.925];
          B.quad([
            [[a[0], top, a[1]], [u, 0]], [[c[0], top, c[1]], [u + nb, 0]], [[ci[0], top + rh, ci[1]], [u + nb, rh]], [[ai[0], top + rh, ai[1]], [u, rh]],
          ], n, roofCol, rfac);
          u += nb;
        }
        roofPts = inner;
        roofTop = top + rh;
      }
    }
    // flat roof (and an underside for raised buildings)
    const contour = roofPts.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const under0 = under !== null ? [[foot, [0, -1, 0], wallCol, pts, THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), [])]] : [];
    for (const [y, n, cl, ring, tr] of [[roofTop, [0, 1, 0], roofCol, roofPts, tris], ...under0]) {
      const base = B.count;
      for (const [x, z] of ring) B.v([x, y, z], n, [0, wallTop], cl, fac);
      for (const [a, c, d] of tr) B.tri(base + a, base + c, base + d, n);
    }
    if (it) marks.push({ it, pts, foot, base, top, roofTop, band: b.band, tunnel: b.tunnel });
    // occupancy
    const bb = bbox(pts);
    for (let gx = Math.floor(bb[0] / OCC); gx <= Math.floor(bb[2] / OCC); gx++) {
      for (let gz = Math.floor(bb[1] / OCC); gz <= Math.floor(bb[3] / OCC); gz++) {
        if (inPoly(pts, (gx + 0.5) * OCC, (gz + 0.5) * OCC)) occ.add(okey(gx, gz));
      }
    }
  }
  const mat = material ?? cityFacadeMaterial(); // (the track's own, when it has one: the pit building's upper floors share it)
  let verts = 0;
  for (const B of tiles.values()) {
    if (!B.count) continue;
    verts += B.count;
    const mesh = new THREE.Mesh(B.geometry(), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (import.meta.env?.DEV) console.info(`cityscape ${def.id}:`, stats, `${tiles.size} tiles, ${verts} vertices`);
  return {
    material: mat, // the facade material (landmarks with windows share it, and so its draw calls)
    landmarks: marks, // the landmark footprints as built (src/landmarks.js puts their parapets on them)
    stats,
    built, // { pts (world x, z), top, h (above the ground) } of each building raised
    occupied: makeOccupied(occ),
    occCells: occ, // the same cells, to send to a worker (src/terrainJobs.js)
    roofAt: (x, z, pad = 0) => {
      let roof = null;
      for (const { pts, bb, top } of built) {
        if (x < bb[0] - pad || x > bb[2] + pad || z < bb[1] - pad || z > bb[3] + pad) continue;
        if (roof !== null && top <= roof) continue;
        if (inPoly(pts, x, z) || pts.some((a, k) => segDist(x, z, a, pts[(k + 1) % pts.length]) < pad)) roof = top;
      }
      return roof;
    },
  };
}

/** A steady 0..1 seed from a name. */
export function nameSeed(name = '') {
  let h = 2166136261;
  for (let k = 0; k < name.length; k++) h = Math.imul(h ^ name.charCodeAt(k), 16777619);
  return ((h >>> 0) % 10007) / 10007;
}

/**
 * A CCW (x, z) outline moved in by d (each corner along its bisector, less at a short edge so
 * neighbouring corners don't cross), or null if the result folds over itself.
 */
export function insetOutline(pts, d) {
  const n = pts.length, out = [];
  for (let k = 0; k < n; k++) {
    const p = pts[(k + n - 1) % n], a = pts[k], q = pts[(k + 1) % n];
    const l0 = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1, l1 = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1;
    // inward normals of the two edges (CCW: (-dz, dx))
    const n0 = [-(a[1] - p[1]) / l0, (a[0] - p[0]) / l0], n1 = [-(q[1] - a[1]) / l1, (q[0] - a[0]) / l1];
    let bx = n0[0] + n1[0], bz = n0[1] + n1[1];
    const bl = Math.hypot(bx, bz);
    if (bl < 1e-6) return null;
    bx /= bl; bz /= bl;
    const cos = Math.max(0.35, bx * n0[0] + bz * n0[1]);
    const dist = Math.min(d / cos, 0.45 * Math.min(l0, l1) / Math.max(0.35, Math.sqrt(1 - cos * cos)), d * 2.5);
    out.push([a[0] + bx * dist, a[1] + bz * dist]);
  }
  if (polyArea(out) <= 0) return null;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segsCross(out[i], out[(i + 1) % n], out[j], out[(j + 1) % n])) return null;
    }
  }
  return out;
}

function segsCross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

/** Distance from (x, z) to the segment a-b. */
export function segDist(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

// ---------------------------------------------------------------- tunnels

/** Tunnel lining: grimy dark band low down, pale tiles above. uv = (metres along, metres up). */
function tunnelWallMaterial(mirror) {
  const m = new THREE.MeshStandardNodeMaterial();
  const u = uv().x, v = uv().y;
  const joint = step(fract(u.div(0.6)), 0.04).add(step(fract(v.div(0.3)), 0.06)).clamp(0, 1);
  const grime = mx_noise_float(positionWorld.mul(0.6)).mul(0.05);
  const tiles = mix(color(0xd6d0bf), color(0x8d887a), joint).mul(float(1).add(grime));
  // advertising banners hung on the tiles (red and navy in turn, 16 m long every 40 m)
  const cell = floor(u.div(40)), at = fract(u.div(40)).mul(40);
  const onBanner = step(4, at).mul(step(at, 20)).mul(step(1.7, v)).mul(step(v, 4.1));
  const navy = mod(cell, 2);
  const banner = mix(color(0xc4262e), color(0x2a4a9e), navy);
  let bannerCol = banner;
  if (typeof document !== 'undefined') {
    // the banner's lettering (invented brands): one canvas, red banner on top, navy below
    const cv = document.createElement('canvas');
    cv.width = 1024; cv.height = 308; // two banners (154 px each) of 16 x 2.4 m, stacked
    const g = cv.getContext('2d');
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const word = (txt, col, y) => {
      let px = 120;
      g.font = `800 ${px}px Arial, Helvetica, sans-serif`;
      const w = g.measureText(txt).width;
      if (w > 880) { px = Math.floor(px * 880 / w); g.font = `800 ${px}px Arial, Helvetica, sans-serif`; }
      g.fillStyle = col; g.fillText(txt, 512, y);
    };
    word('GRIDLINE', '#ffffff', 77);
    word('KOMETA', '#f2c230', 231);
    const ct = new THREE.CanvasTexture(cv);
    ct.colorSpace = THREE.SRGBColorSpace;
    ct.anisotropy = 8;
    const tuv = vec2(mirror ? float(1).sub(at.sub(4).div(16)) : at.sub(4).div(16), v.sub(1.7).div(2.4).mul(0.5).add(mix(float(0.5), float(0), navy)).clamp(0, 1));
    const ink = texture(ct, tuv);
    bannerCol = mix(banner, ink.rgb, ink.a.mul(onBanner));
  }
  const wallCol = mix(tiles, bannerCol, onBanner);
  const band = color(0x4a4e55).mul(float(1).add(grime));
  m.colorNode = mix(band, wallCol, step(1.4, v));
  // the fittings along the wall top wash the tiles: lit whatever the sun does
  m.emissiveNode = wallCol.mul(smoothstep(1.4, CEIL, v).mul(0.4).add(0.08)).mul(step(1.4, v));
  m.roughnessNode = mix(float(0.9), float(0.55), step(1.4, v));
  m.metalnessNode = float(0);
  return m;
}

/**
 * Covered sections of the lap (def.tunnels): from each barrier's face a wall up to the
 * ceiling, the ceiling slab, the roof and its outer walls down to the ground, a portal
 * headwall at each end and two rows of ceiling lights. Everything under a ceiling is
 * darkened through a shade mask on every material in `group` (call this after the rest
 * of the circuit is built), since the sun's shadow map only reaches a few tens of metres.
 * field (the TerrainField): the structure is buried in a hill (terrainCore.js tunnelHillMesh); at each portal a
 * wing wall either side holds the hill's sloping side back, the parapet carried down along its slope.
 */
export function buildTunnels(P, group, def, field = null) {
  const ranges = P.tunnels;
  if (!ranges.length) return;
  const wallL = new Builder(), wallR = new Builder(), ceilB = new Builder(), outB = new Builder(), lightB = new Builder(), hotelB = new Builder();
  const pt = (i, lat, y) => [P.px[i] + P.leftX(i) * lat, P.py[i] + y, P.pz[i] + P.leftZ(i) * lat];
  const inner = (i, side) => side * (wallAt(P, i, side) + 0.3);
  const outer = (i, side) => side * (wallAt(P, i, side) + 0.3 + TUNNEL_OUT);
  const strip = (B, i0, n, fa, fb, nrm, uvb) => {
    for (let k = 0; k < n - 1; k++) {
      const a = P.wrap(i0 + k), b = P.wrap(i0 + k + 1);
      const sA = k * P.ds, sB = (k + 1) * P.ds;
      const nn = nrm(a);
      B.quad([[fa(a), [sA, uvb[0]]], [fa(b), [sB, uvb[0]]], [fb(b), [sB, uvb[1]]], [fb(a), [sA, uvb[1]]]], nn);
    }
  };
  for (const [s0, s1] of ranges) {
    const i0 = Math.ceil(s0 / P.ds), n = Math.floor(s1 / P.ds) - i0 + 1;
    for (const side of [1, -1]) {
      const inward = (i) => [-P.leftX(i) * side, 0, -P.leftZ(i) * side];
      const outward = (i) => [P.leftX(i) * side, 0, P.leftZ(i) * side];
      // lining from just below the road to the ceiling
      strip(side > 0 ? wallL : wallR, i0, n, (i) => pt(i, inner(i, side), -0.4), (i) => pt(i, inner(i, side), CEIL), inward, [-0.4, CEIL]);
      // outer wall from below the ground to the roof
      strip(outB, i0, n, (i) => pt(i, outer(i, side), -4), (i) => pt(i, outer(i, side), ROOF), outward, [0, ROOF + 4]);
    }
    // ceiling (facing down) and roof (facing up), wall to wall
    strip(ceilB, i0, n, (i) => pt(i, inner(i, -1), CEIL), (i) => pt(i, inner(i, 1), CEIL), () => [0, -1, 0], [0, 1]);
    strip(outB, i0, n, (i) => pt(i, outer(i, -1), ROOF), (i) => pt(i, outer(i, 1), ROOF), () => [0, 1, 0], [0, 1]);
    // portals: a headwall over each mouth, the ends of the side structure, and a parapet
    for (const [i, dir] of [[P.wrap(i0), -1], [P.wrap(i0 + n - 1), 1]]) {
      const nn = [P.tx[i] * dir, 0, P.tz[i] * dir];
      const L = outer(i, 1), R = outer(i, -1);
      outB.quad([[pt(i, R, CEIL), [0, 0]], [pt(i, L, CEIL), [1, 0]], [pt(i, L, ROOF + 1.1), [1, 1]], [pt(i, R, ROOF + 1.1), [0, 1]]], nn);
      for (const side of [1, -1]) {
        outB.quad([[pt(i, inner(i, side), -4), [0, 0]], [pt(i, outer(i, side), -4), [1, 0]], [pt(i, outer(i, side), ROOF), [1, 1]], [pt(i, inner(i, side), ROOF), [0, 1]]], nn);
      }
      // parapet back face and top, 0.6 m thick
      const back = (lat, y) => { const p = pt(i, lat, y); return [p[0] - nn[0] * 0.6, p[1], p[2] - nn[2] * 0.6]; };
      outB.quad([[back(R, ROOF), [0, 0]], [back(L, ROOF), [1, 0]], [back(L, ROOF + 1.1), [1, 1]], [back(R, ROOF + 1.1), [0, 1]]], [-nn[0], 0, -nn[2]]);
      outB.quad([[pt(i, R, ROOF + 1.1), [0, 0]], [pt(i, L, ROOF + 1.1), [1, 0]], [back(L, ROOF + 1.1), [1, 1]], [back(R, ROOF + 1.1), [0, 1]]], [0, 1, 0]);
      // wing walls: from the structure's side out until the hill's side is under the ground, their top the
      // parapet's (1.1 m over the roof) falling with the hill; front, back and top faces (the far end is buried)
      if (!field?.tunnel) continue;
      for (const side of [1, -1]) {
        const half = side * outer(i, side), E = outer(i, side);
        const d = tunnelFlank(field, P.px[i], P.pz[i], P.py[i], P.leftX(i), P.leftZ(i), half, side);
        const O = E + side * d, yFoot = TUNNEL_TOP - TUNNEL_SLOPE * d, yTopO = ROOF + 1.1 - TUNNEL_SLOPE * d;
        const out = [P.leftX(i) * side, 0, P.leftZ(i) * side];
        outB.quad([[pt(i, E, yFoot), [0, 0]], [pt(i, O, yFoot), [d, 0]], [pt(i, O, yTopO), [d, 1]], [pt(i, E, ROOF + 1.1), [0, 1]]], nn);
        outB.quad([[back(E, yFoot), [0, 0]], [back(O, yFoot), [d, 0]], [back(O, yTopO), [d, 1]], [back(E, ROOF + 1.1), [0, 1]]], [-nn[0], 0, -nn[2]]);
        const up = [out[0] * TUNNEL_SLOPE, 1, out[2] * TUNNEL_SLOPE].map((c) => c / Math.hypot(TUNNEL_SLOPE, 1));
        outB.quad([[pt(i, E, ROOF + 1.1), [0, 0]], [pt(i, O, yTopO), [d, 0]], [back(O, yTopO), [d, 1]], [back(E, ROOF + 1.1), [0, 1]]], up);
      }
    }
    // a hotel block over the first half (Monaco's tunnel runs under the Fairmont), unless the
    // circuit's landmark file builds the real one (tunnelHotel: false)
    const h0 = Math.round(n * 0.04), h1 = def.landmarks?.tunnelHotel === false ? h0 : Math.round(n * 0.58), HOTEL = 24;
    const top = (i) => P.py[i] + ROOF + HOTEL;
    const fac = [0, 0.37, HOTEL];
    const cream = hex(0xf0e8d6);
    let along = 0;
    for (let k = h0; k < h1; k++) {
      const a = P.wrap(i0 + k), b = P.wrap(i0 + k + 1);
      const ua = along / 3, ub = (along + P.ds) / 3;
      for (const side of [1, -1]) {
        const out = [P.leftX(a) * side, 0, P.leftZ(a) * side];
        hotelB.quad([
          [pt(a, outer(a, side), ROOF), [ua, 0]], [pt(b, outer(b, side), ROOF), [ub, 0]],
          [pt(b, outer(b, side), ROOF + HOTEL), [ub, HOTEL]], [pt(a, outer(a, side), ROOF + HOTEL), [ua, HOTEL]],
        ], out, cream, fac);
      }
      const roofCol = hex(0x9a948a);
      hotelB.quad([
        [[...pt(a, outer(a, -1), 0)].map((v, c) => (c === 1 ? top(a) : v)), [0, HOTEL]],
        [[...pt(b, outer(b, -1), 0)].map((v, c) => (c === 1 ? top(b) : v)), [0, HOTEL]],
        [[...pt(b, outer(b, 1), 0)].map((v, c) => (c === 1 ? top(b) : v)), [0, HOTEL]],
        [[...pt(a, outer(a, 1), 0)].map((v, c) => (c === 1 ? top(a) : v)), [0, HOTEL]],
      ], [0, 1, 0], roofCol, fac);
      along += P.ds;
    }
    for (const [k, dir] of h1 > h0 ? [[h0, -1], [h1, 1]] : []) {
      const i = P.wrap(i0 + k), nn = [P.tx[i] * dir, 0, P.tz[i] * dir];
      const L = outer(i, 1), R = outer(i, -1), w = (L - R) / 3;
      hotelB.quad([
        [pt(i, R, ROOF), [0, 0]], [pt(i, L, ROOF), [w, 0]], [pt(i, L, ROOF + HOTEL), [w, HOTEL]], [pt(i, R, ROOF + HOTEL), [0, HOTEL]],
      ], nn, cream, fac);
    }

    // light fittings: a string of boxes along the top of each wall, 1.1 m long every 1.6 m
    const step2 = Math.max(1, Math.round(1.6 / P.ds));
    for (let k = 1; k < n - 1; k += step2) {
      const i = P.wrap(i0 + k);
      for (const side of [1, -1]) {
        const a = (lat, ds) => {
          const p = pt(i, inner(i, side) - side * lat, CEIL - 0.1);
          return [p[0] + P.tx[i] * ds, p[1], p[2] + P.tz[i] * ds];
        };
        lightB.quad([[a(0.6, -0.55), [0, 0]], [a(0.1, -0.55), [1, 0]], [a(0.1, 0.55), [1, 1]], [a(0.6, 0.55), [0, 1]]], [0, -1, 0]);
        // and the side of the box facing the road, so it shows from low down
        const q = (lat, y, ds) => {
          const p = pt(i, inner(i, side) - side * lat, y);
          return [p[0] + P.tx[i] * ds, p[1], p[2] + P.tz[i] * ds];
        };
        lightB.quad([[q(0.6, CEIL - 0.1, -0.55), [0, 0]], [q(0.6, CEIL - 0.1, 0.55), [1, 0]], [q(0.6, CEIL - 0.3, 0.55), [1, 1]], [q(0.6, CEIL - 0.3, -0.55), [0, 1]]], [-P.leftX(i) * side, 0, -P.leftZ(i) * side]);
      }
    }
    // big flood panels on the fence posts on the outside of each bend, every ~28 m
    const every = Math.max(1, Math.round(28 / P.ds));
    for (let k = 3; k < n - 3; k += every) {
      const i = P.wrap(i0 + k), kk = P.curvature[i];
      if (Math.abs(kk) < 1 / 400) continue;
      const side = kk > 0 ? -1 : 1; // the outside of the bend
      const q = (lat, y, ds) => {
        const p = pt(i, inner(i, side) - side * lat, y);
        return [p[0] + P.tx[i] * ds, p[1], p[2] + P.tz[i] * ds];
      };
      lightB.quad([[q(1.1, 4.3, -0.5), [0, 0]], [q(1.1, 4.3, 0.5), [1, 0]], [q(1.1, 5.3, 0.5), [1, 1]], [q(1.1, 5.3, -0.5), [0, 1]]], [-P.leftX(i) * side, 0, -P.leftZ(i) * side]);
    }
  }
  const concrete = simpleMaterial(0xa39d92, 0.9);
  const ceiling = simpleMaterial(0x8a8884, 0.95);
  {
    // mid-grey concrete: grime, shuttering joints and a cable tray along each side, lit mostly
    // near the walls where the fittings are
    const u = uv().x, v = uv().y;
    const grime = mx_noise_float(positionWorld.mul(0.35)).mul(0.14).add(mx_noise_float(positionWorld.mul(3)).mul(0.05));
    const joint = step(fract(u.div(3)), 0.012).add(step(fract(v.mul(7)), 0.008)).clamp(0, 1).mul(0.25);
    const tray = step(abs(v.sub(0.12)), 0.012).add(step(abs(v.sub(0.88)), 0.012)).clamp(0, 1);
    const base = color(0x8a8884).mul(float(1).add(grime).sub(joint)).mul(float(1).sub(tray.mul(0.45)));
    ceiling.colorNode = base;
    ceiling.emissiveNode = base.mul(pow(abs(v.mul(2).sub(1)), 2.5).mul(0.7).add(0.1));
  }
  const lamp = new THREE.MeshBasicNodeMaterial();
  const warm = step(0.62, fract(sin(floor(positionWorld.x.mul(0.6)).mul(12.9).add(floor(positionWorld.z.mul(0.6)).mul(78.2))).mul(437.5)));
  lamp.colorNode = mix(vec3(3.6, 3.9, 4.2), vec3(4.2, 3.4, 2.2), warm);
  lamp.userData.noFlood = lamp.userData.noTunnelShade = true;
  lamp.fog = true;
  const meshes = [[wallL, tunnelWallMaterial(false)], [wallR, tunnelWallMaterial(true)], [ceilB, ceiling], [outB, concrete], [lightB, lamp], [hotelB, cityFacadeMaterial()]];
  for (const [B, m] of meshes) {
    if (!B.count) continue;
    const mesh = new THREE.Mesh(B.geometry(), m);
    // no sun shadows from the structure: the shade mask follows the track and does that job (a shadow box
    // around the car showed its edge on the road)
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  // the hill each structure is buried in (terrainCore.js tunnelHillMesh), surfaced as what really covers the tunnel
  if (field?.tunnel) buildTunnelHills(group, def, field);
  applyTunnelShade(P, group, ranges);
  group.userData.tunnelFill = tunnelFill(P, group, ranges);
}

/**
 * The hills over the tunnels (terrainCore.js tunnelHillMesh: the same shape TerrainSampler.tunnelHill gives what stands
 * on them), each tunnel's top and sides with a surface for what really covers it: def.landmarks.tunnelRoofs[t] =
 * { top, flank } (src/landmarks.js), else by the circuit: a paved plaza with dressed-stone sides in a city, grass elsewhere.
 *  - top: 'promenade' (red brick paving, pale stone bands and planted beds: the terraces over Monaco's tunnel),
 *    'plaza' (pale granite slabs, a dark border and planters: a pedestrian deck), 'courts' (a concrete roof deck with
 *    blue sports courts), 'banking' (a concrete road straight across the top, 15.5 m wide: Monza's old oval on its
 *    bridge, lawn either side) or 'grass';
 *  - flank: 'masonry' (a dressed-stone retaining slope), 'planted' (a landscaped bank, lawn and shrubs) or 'grass'.
 * They cast no sun shadow (as the terrain they were part of), and take the ground's.
 */
function buildTunnelHills(group, def, field) {
  const city = !!(def.city || def.scenery?.city || def.scenery?.paved);
  const mats = new Map();
  const mat = (key, make) => {
    if (!mats.has(key)) mats.set(key, make());
    return mats.get(key);
  };
  tunnelHillMesh(field).forEach((h, t) => {
    const style = { top: city ? 'plaza' : 'grass', flank: city ? 'masonry' : 'grass', ...def.landmarks?.tunnelRoofs?.[t] };
    for (const [part, key, make] of [[h.top, `top:${style.top}`, () => tunnelRoofMaterial(style.top)], [h.flank, `flank:${style.flank}`, () => tunnelBankMaterial(style.flank)]]) {
      if (!part.index.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(part.pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(part.uv, 2));
      if (part.roof) geo.setAttribute('roof', new THREE.BufferAttribute(part.roof, 4));
      geo.setIndex(part.index);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat(key, make));
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  });
}

/** A per-cell hash in [0, 1) of a vec2 cell index. */
const cellHash = (c) => fract(sin(c.x.mul(12.9898).add(c.y.mul(78.233))).mul(43758.5453));

/**
 * 1 within w of every multiple of `period` along x, antialiased, settling to its average cover where it gets thinner
 * than a pixel (so paving joints don't shimmer far off).
 */
function gridLine(x, period, w) {
  const f = fract(x.div(period)), d = min(f, float(1).sub(f)).mul(period);
  const fw = max(fwidth(x), 1e-4);
  const sharp = smoothstep(fw.mul(0.5).add(w), float(w).sub(fw.mul(0.5)), d);
  return mix(sharp, float((2 * w) / period), fw.div(w * 2).clamp(0, 1));
}

/** Mown lawn (the terrain's run-off green, without the land map), tufts and blades up close. Returns { col, h }. */
function lawn(p, dist) {
  const macro = tnoise(p, 0.0025 / 4).r, mid = tnoise(p, 0.018 / 4).g, clump = tnoise(p, 0.9 / 16).b;
  let col = mix(color(0x4a7a32), color(0x538238), macro.mul(0.6).add(mid.mul(0.4)));
  col = col.mul(clump.sub(0.5).mul(0.1).mul(smoothstep(220.0, 30.0, dist)).add(1.0));
  const nb = smoothstep(32.0, 3.0, dist), b1 = tnoise(p, 3.3).a, b3 = tnoise(p, 6.1).b;
  if (!MOBILE) col = col.mul(b1.sub(0.5).mul(0.8).add(b3.sub(0.5).mul(0.5)).mul(nb).add(1.0));
  return { col, h: tnoise(p, 6.0 / 16).b.mul(smoothstep(220.0, 30.0, dist)) };
}

/** Clipped shrubs on a bed or bank: dark gaps, paler crowns. shrub = 0..1 cover. Returns { col, h }. */
function shrubs(p) {
  // (~1 m bushes and ~20 cm leaf clumps; a slow drift of tone between plantings)
  const blob = tnoise(p, 0.6 / 4).a.mul(0.6).add(tnoise(p, 1.3 / 4).b.mul(0.4));
  const leaf = tnoise(p, 5.0 / 4).g;
  const crown = smoothstep(0.3, 0.75, blob);
  const col = mix(color(0x213d1b), mix(color(0x3f6a2a), color(0x587e35), tnoise(p, 0.02).r), crown.mul(0.75).add(leaf.mul(0.25)));
  return { col, h: blob.mul(0.8).add(leaf.mul(0.2)) };
}

/** The top of a tunnel's hill (buildTunnelHills): uv = (metres along, metres left), attribute roof as tunnelHillMesh's. */
function tunnelRoofMaterial(kind) {
  const m = new THREE.MeshStandardNodeMaterial();
  const a = uv().x, l = uv().y, R = attribute('roof', 'vec4');
  const toEdge = min(R.z, R.w), toEnd = min(R.x, R.y);
  const p = positionWorld.xz, dist = length(cameraPosition.sub(positionWorld));
  const near = smoothstep(120.0, 10.0, dist);
  const stain = tnoise(p, 0.08 / 4).g.sub(0.5).mul(0.14).add(tnoise(p, 0.6 / 4).r.sub(0.5).mul(0.08)).add(1.0);
  const grain = fineGrain(p);
  let col, rough, h;
  if (kind === 'promenade') {
    // red clay pavers in running bond (24 x 12 cm), sand joints; a pale limestone kerb band along each edge and at the
    // portals, a band across every 9 m, and planted beds down the middle with a stone rim (Monaco's seafront terraces)
    const row = floor(l.div(0.12)), off = fract(row.mul(0.5)).mul(0.24);
    const brick = vec2(floor(a.add(off).div(0.24)), row);
    const joint = max(gridLine(l, 0.12, 0.006), gridLine(a.add(off), 0.24, 0.006));
    const clay = mix(color(0x94503a), color(0xb06449), cellHash(brick)).mul(grain.sub(0.5).mul(0.12).mul(near).add(1.0));
    let c = mix(clay, color(0x9a8b78), joint.mul(0.8));
    const f9 = fract(a.div(9.0)), d9 = min(f9, float(1).sub(f9)).mul(9.0); // metres to the nearest cross band
    const band = max(smoothstep(0.75, 0.65, toEdge), max(smoothstep(0.75, 0.65, toEnd), smoothstep(0.2, 0.16, d9).mul(0.7)));
    const stone = mix(color(0xc4b69c), color(0xd0c3aa), tnoise(p, 0.5).g).mul(float(1).sub(gridLine(a, 0.9, 0.004).mul(0.35)));
    c = mix(c, stone, band);
    // beds: 6 m of every 12 along the middle, 4.4 m across, kept 3 m off the portals
    const bedA = abs(fract(a.sub(3.0).div(12.0)).sub(0.5)).mul(12.0), bedL = abs(l);
    const bedIn = smoothstep(3.05, 2.95, bedA).mul(smoothstep(2.25, 2.15, bedL)).mul(smoothstep(3.0, 3.2, toEnd)).mul(smoothstep(2.0, 2.2, toEdge));
    const soil = smoothstep(2.8, 2.7, bedA).mul(smoothstep(1.95, 1.85, bedL));
    const sh = shrubs(p);
    c = mix(c, mix(stone, sh.col, soil), bedIn);
    col = c.mul(stain);
    rough = mix(mix(float(0.86), float(0.72), band), float(0.95), bedIn.mul(soil));
    h = joint.oneMinus().mul(0.4).mul(near).add(bedIn.mul(soil).mul(sh.h.mul(1.2).add(0.6)));
  } else if (kind === 'courts') {
    // a concrete roof deck (3 m panels) with blue sports courts (18 x 9 m, white lines) in two rows down it, 2.5 m off the
    // edges and the portals
    const deck = mix(color(0xa7a59f), color(0xb6b4ad), grain).mul(float(1).sub(max(gridLine(a, 3.0, 0.01), gridLine(l, 3.0, 0.01)).mul(0.3)));
    const ca = fract(a.sub(2.5).div(19.0)).mul(19.0), cl = abs(l).sub(1.0);
    const inCourt = step(ca, 18.0).mul(step(0.0, cl)).mul(step(cl, 9.0)).mul(step(2.5, toEdge)).mul(step(2.5, toEnd));
    const lineW = 0.06, lineN = max(max(smoothstep(lineW + 0.02, lineW, min(ca, float(18).sub(ca))), smoothstep(lineW + 0.02, lineW, min(cl, float(9).sub(cl)))), smoothstep(lineW + 0.02, lineW, abs(ca.sub(9.0))));
    const court = mix(mix(color(0x27468e), color(0x2f539f), tnoise(p, 0.3).g.mul(0.5).add(0.25)), color(0xe8e8e4), lineN);
    col = mix(deck, court, inCourt).mul(stain);
    rough = mix(float(0.88), float(0.7), inCourt);
    h = grain.mul(near);
  } else if (kind === 'banking') {
    // the oval's concrete straight across the top (15.5 m wide, centred on the tunnel), its slabs jointed every 6 m along
    // it and in four lanes, a yellow line 2.5 m in from its inner edge, worn by tyres; lawn either side
    const mid = R.x.add(R.y).mul(0.5), da = R.x.sub(mid);
    const onRoad = smoothstep(7.85, 7.65, abs(da));
    const joint = max(gridLine(l, 6.0, 0.012), gridLine(da.add(7.75), 3.875, 0.01));
    const streak = tnoise(vec2(l.mul(0.02), da.mul(0.7)), 1).g;
    let conc = mix(color(0xa9a69f), color(0xbcb9b1), grain.mul(0.5).add(tnoise(p, 0.15).r.mul(0.5)));
    conc = conc.mul(float(1).sub(joint.mul(0.35))).mul(float(1).sub(smoothstep(0.55, 0.8, streak).mul(0.18)));
    const yellow = smoothstep(0.1, 0.07, abs(da.add(7.75 - 2.5))).mul(smoothstep(0.2, 0.5, tnoise(p, 0.7).b));
    conc = mix(conc, color(0xc9a436), yellow.mul(0.85));
    const g = lawn(p, dist);
    col = mix(g.col, conc.mul(stain), onRoad);
    rough = mix(float(0.92), float(0.82), onRoad);
    h = mix(g.h, grain.mul(near).mul(0.5), onRoad);
  } else if (kind === 'grass') {
    const g = lawn(p, dist);
    col = g.col;
    rough = float(0.92);
    h = g.h;
  } else {
    // 'plaza': pale granite slabs (60 cm) with fine dark joints, a charcoal border along the edges and the portals, and
    // planters (4 m of every 10) in a row 1.6 m in from each edge
    const slab = vec2(floor(a.div(0.6)), floor(l.div(0.6)));
    const joint = max(gridLine(a, 0.6, 0.004), gridLine(l, 0.6, 0.004));
    let c = mix(color(0xaba9a3), color(0xb5b3ac), cellHash(slab)).mul(grain.sub(0.5).mul(0.1).mul(near).add(1.0));
    c = c.mul(float(1).sub(joint.mul(0.4)));
    const border = max(smoothstep(1.25, 1.15, toEdge), smoothstep(1.25, 1.15, toEnd));
    c = mix(c, mix(color(0x55575a), color(0x626467), cellHash(slab.add(7.0))), border);
    const pa = abs(fract(a.sub(5.0).div(10.0)).sub(0.5)).mul(10.0);
    const pIn = smoothstep(2.05, 1.95, pa).mul(smoothstep(1.55, 1.65, toEdge)).mul(smoothstep(3.05, 2.95, toEdge)).mul(smoothstep(2.5, 2.7, toEnd));
    const pSoil = smoothstep(1.85, 1.75, pa).mul(smoothstep(1.75, 1.85, toEdge)).mul(smoothstep(2.85, 2.75, toEdge));
    const sh = shrubs(p);
    c = mix(c, mix(color(0x8f8d86), sh.col, pSoil), pIn);
    col = c.mul(stain);
    rough = mix(float(0.78), float(0.95), pIn.mul(pSoil));
    h = joint.oneMinus().mul(0.3).mul(near).add(pIn.mul(pSoil).mul(sh.h.mul(1.2).add(0.6))).add(pIn.mul(0.5));
  }
  m.colorNode = col;
  m.roughnessNode = rough;
  m.metalnessNode = float(0);
  if (!MOBILE) m.normalNode = bumpMap(h, 0.2);
  return wetten(m, 0.72, 0.5, 0.2);
}

/** The sides of a tunnel's hill (buildTunnelHills): uv = (metres along, metres out from the top's edge). */
function tunnelBankMaterial(kind) {
  const m = new THREE.MeshStandardNodeMaterial();
  const u = uv().x, p = positionWorld.xz, y = positionWorld.y, dist = length(cameraPosition.sub(positionWorld));
  let col, rough, h;
  if (kind === 'masonry') {
    // dressed limestone in 45 cm courses (level, whatever the slope), blocks ~1.1 m staggered, darker joints, rain
    // streaks and grime lower down (the retaining walls of Monaco's terraces)
    const row = floor(y.div(0.45)), off = fract(row.mul(0.5)).mul(0.55);
    const block = vec2(floor(u.add(off).div(1.1)), row);
    const joint = max(gridLine(y, 0.45, 0.012), gridLine(u.add(off), 1.1, 0.01));
    const streak = tnoise(vec2(u.mul(0.35), y.mul(0.02)), 1).g;
    let c = mix(color(0xb4a386), color(0xc8b899), cellHash(block)).mul(fineGrain(p).sub(0.5).mul(0.1).add(1.0));
    c = c.mul(float(1).sub(smoothstep(0.5, 0.8, streak).mul(0.16))).mul(tnoise(p, 0.05).r.sub(0.5).mul(0.12).add(1.0));
    col = mix(c, c.mul(0.7), joint);
    rough = float(0.9);
    h = joint.oneMinus().mul(smoothstep(80.0, 8.0, dist));
  } else if (kind === 'planted') {
    // a landscaped bank: lawn with drifts of clipped shrubs, a few in flower
    const g = lawn(p, dist), sh = shrubs(p);
    const drift = smoothstep(0.5, 0.62, tnoise(p, 0.035).r.mul(0.7).add(tnoise(p, 0.12).g.mul(0.3)));
    const bloom = smoothstep(0.7, 0.8, tnoise(p, 0.4).a).mul(drift).mul(smoothstep(0.5, 0.7, tnoise(p, 0.02).b));
    col = mix(mix(g.col, sh.col, drift), color(0xb8407a), bloom.mul(0.7));
    rough = float(0.93);
    h = mix(g.h, sh.h.add(0.5), drift);
  } else {
    // 'grass': a grass bank, a shade longer than mown lawn
    const g = lawn(p, dist);
    col = mix(g.col, mix(color(0x48652c), color(0x5a7438), tnoise(p, 0.13).r), smoothstep(0.3, 0.7, tnoise(p, 0.05).g).mul(0.7));
    rough = float(0.94);
    h = g.h;
  }
  m.colorNode = col;
  m.roughnessNode = rough;
  m.metalnessNode = float(0);
  if (!MOBILE) m.normalNode = bumpMap(h, 0.25);
  return wetten(m, 0.75, 0.7, 0.35);
}

/**
 * A soft neutral light from above that fades in under the ceilings (the fittings along the
 * wall tops light the road and the cars): one un-shadowed directional light, its strength
 * set each frame from the camera's cover. Returns update(position).
 */
function tunnelFill(P, group, ranges) {
  const light = new THREE.DirectionalLight(0xe8f0ff, 0);
  light.position.set(0, 30, 0);
  light.target.position.set(0, 0, 0);
  light.castShadow = false;
  group.add(light, light.target);
  const samples = [];
  for (const [s0, s1] of ranges) {
    const i0 = Math.ceil(s0 / P.ds), n = Math.floor(s1 / P.ds) - i0 + 1;
    for (let k = 0; k < n; k++) samples.push({ i: P.wrap(i0 + k), into: Math.min(k, n - 1 - k) * P.ds });
  }
  return (pos, sun) => {
    let best = null, bd = Infinity;
    for (const s of samples) {
      const d = (P.px[s.i] - pos.x) ** 2 + (P.pz[s.i] - pos.z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    let u = 0;
    if (best && bd < 400) {
      const c = Math.min(1, Math.max(0, (best.into + 2) / 27));
      u = c * c * (3 - 2 * c);
    }
    light.intensity = FILL * u;
    // the sun barely reaches the road under a ceiling: dim it there (the shade mask does the world's surfaces, this the cars)
    if (sun) {
      const ud = sun.userData;
      if (ud.tunnelBase === undefined || sun.intensity !== ud.tunnelScaled) ud.tunnelBase = sun.intensity;
      ud.tunnelScaled = ud.tunnelBase * (1 - 0.7 * u);
      sun.intensity = ud.tunnelScaled;
      // and the cars' own shadow fades with it (the sun doesn't reach them either)
      sun.shadow.intensity = 1 - u;
    }
  };
}

/**
 * Shade mask over the tunnels: a texture (1 m texels) holding how far under cover a spot
 * is (fading in over the first ~25 m from each portal) and the ceiling height there. Every
 * material in `group` has its colour multiplied down beneath a ceiling.
 */
function applyTunnelShade(P, group, ranges) {
  const CELL = 1, PAD = 30;
  const samples = [];
  for (const [s0, s1] of ranges) {
    const i0 = Math.ceil(s0 / P.ds), n = Math.floor(s1 / P.ds) - i0 + 1;
    for (let k = 0; k < n; k++) samples.push({ i: P.wrap(i0 + k), into: Math.min(k, n - 1 - k) * P.ds });
  }
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const { i } of samples) {
    x0 = Math.min(x0, P.px[i]); x1 = Math.max(x1, P.px[i]); z0 = Math.min(z0, P.pz[i]); z1 = Math.max(z1, P.pz[i]);
  }
  x0 -= PAD; z0 -= PAD; x1 += PAD; z1 += PAD;
  const nx = Math.ceil((x1 - x0) / CELL), nz = Math.ceil((z1 - z0) / CELL);
  const data = new Uint16Array(nx * nz * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;
  for (let jz = 0; jz < nz; jz++) {
    for (let jx = 0; jx < nx; jx++) {
      const x = x0 + (jx + 0.5) * CELL, z = z0 + (jz + 0.5) * CELL;
      let best = null, bd = Infinity;
      for (const s of samples) {
        const d = (P.px[s.i] - x) ** 2 + (P.pz[s.i] - z) ** 2;
        if (d < bd) { bd = d; best = s; }
      }
      const i = best.i, dx = x - P.px[i], dz = z - P.pz[i];
      const lat = dx * P.leftX(i) + dz * P.leftZ(i), along = dx * P.tx[i] + dz * P.tz[i];
      const lim = wallAt(P, i, lat >= 0 ? 1 : -1) + 0.3 + TUNNEL_OUT - 0.8; // the lining sits well inside
      const into = best.into + (best.into < 1 ? -Math.abs(along) : 0); // beyond the mouth: negative
      const cover = Math.abs(lat) <= lim ? Math.min(1, Math.max(0, (into + 2) / 27)) : 0;
      const k = (jz * nx + jx) * 4;
      data[k] = toHalf(cover * cover * (3 - 2 * cover));
      data[k + 1] = toHalf(P.py[i] + CEIL);
      data[k + 3] = toHalf(1);
    }
  }
  const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  const m = texture(tex, positionWorld.xz.sub(vec2(x0, z0)).div(vec2(nx * CELL, nz * CELL)));
  const under = m.r.mul(smoothstep(0.15, -0.15, positionWorld.y.sub(m.g)));
  // albedo down (direct light: the shadow map only covers the car's surroundings) and the
  // sky's diffuse and reflected light occluded
  const shadeCol = mix(vec3(1), vec3(0.8, 0.82, 0.85), under);
  const occl = mix(float(1), float(0.55), under);
  const done = new Set();
  group.traverse((o) => {
    if (!o.isMesh) return;
    for (const mt of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!mt?.isNodeMaterial || done.has(mt) || mt.userData.noTunnelShade) continue;
      done.add(mt);
      const base = vec4(mt.colorNode ?? materialColor);
      mt.colorNode = vec4(base.rgb.mul(shadeCol), base.a);
      if (mt.isMeshStandardNodeMaterial) mt.aoNode = mt.aoNode ? mt.aoNode.mul(occl) : occl;
    }
  });
  group.userData.tunnelShadeTexture = tex;
}

// ---------------------------------------------------------------- painted islands

/**
 * Painted kerb islands beside the road (surfaces.islands: [{ from, to, side: 'L'|'R', gap, width }], lap metres):
 * a raised red/white slab with rounded ends, `gap` m outside the asphalt edge and `width` m across, a white
 * kerb rim on the road side and a row of low red/white plastic marker blocks along it. Visual only: cars
 * drive over the slab as over a flat kerb, and the blocks have no collision.
 */
export function buildIslands(P, group, def) {
  const list = (def.surfaces ?? {}).islands;
  if (!list?.length) return;
  const slab = new Builder(), rim = new Builder();
  const blocks = [];
  for (const { from, to, side: sd, gap = 1.6, width = 4.5 } of list) {
    const side = sd === 'L' ? 1 : -1;
    const i0 = Math.round(P.trueAt(from) / P.ds), i1 = Math.round(P.trueAt(to) / P.ds);
    const n = i1 - i0;
    if (n < 3) continue;
    const Y = 0.14;
    const edge = (k) => {
      const i = P.wrap(i0 + k), t = k / n;
      const w = width * Math.pow(Math.sin(Math.PI * t), 0.5); // rounded ends
      const a = side * (P.hwI[i] + gap), b = side * (P.hwI[i] + gap + Math.max(w, 0.05));
      const at = (lat, y) => [P.px[i] + P.leftX(i) * lat, P.py[i] + y, P.pz[i] + P.leftZ(i) * lat];
      return { i, a: at(a, Y), b: at(b, Y), ra: at(a, Y + 0.01), rb: at(a + side * 0.35, Y + 0.01), g0: at(a, 0), g1: at(b, 0), gr: at(a, 0) };
    };
    let prev = edge(0);
    for (let k = 1; k <= n; k++) {
      const cur = edge(k);
      slab.quad([[prev.a, [0, 0]], [cur.a, [1, 0]], [cur.b, [1, 1]], [prev.b, [0, 1]]], [0, 1, 0]);
      rim.quad([[prev.ra, [0, 0]], [cur.ra, [1, 0]], [cur.rb, [1, 1]], [prev.rb, [0, 1]]], [0, 1, 0]);
      // the island's sides, down to the road
      slab.quad([[prev.g0, [0, 0]], [cur.g0, [1, 0]], [cur.a, [1, 1]], [prev.a, [0, 1]]], [-P.leftX(cur.i) * side, 0, -P.leftZ(cur.i) * side]);
      prev = cur;
    }
    // marker blocks: every 1.5 m along the road-side edge, and across the ends
    for (let k = 0; k <= n; k++) {
      const i = P.wrap(i0 + k);
      if (k % Math.max(1, Math.round(1.5 / P.ds)) && k !== n) continue;
      const lat = side * (P.hwI[i] + gap + 0.2);
      blocks.push([P.px[i] + P.leftX(i) * lat, P.py[i] + 0.14, P.pz[i] + P.leftZ(i) * lat, Math.atan2(P.tx[i], P.tz[i]), blocks.length]);
    }
  }
  const mat = new THREE.MeshStandardNodeMaterial();
  const stripe = step(0.5, fract(positionWorld.x.add(positionWorld.z).div(2.4)));
  mat.colorNode = mix(color(0xc8202a), color(0xf2f2f2), stripe);
  mat.roughnessNode = float(0.85);
  const slabMesh = new THREE.Mesh(slab.geometry(), mat);
  slabMesh.receiveShadow = true;
  group.add(slabMesh);
  const rimMat = new THREE.MeshStandardNodeMaterial();
  rimMat.colorNode = color(0xf2f2f2);
  rimMat.roughnessNode = float(0.8);
  const rimMesh = new THREE.Mesh(rim.geometry(), rimMat);
  rimMesh.receiveShadow = true;
  group.add(rimMesh);
  if (blocks.length) {
    const geo = new THREE.BoxGeometry(0.45, 0.7, 1.2);
    geo.translate(0, 0.35, 0);
    const bm = new THREE.MeshStandardNodeMaterial();
    bm.roughnessNode = float(0.6);
    const inst = new THREE.InstancedMesh(geo, bm, blocks.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    blocks.forEach(([x, y, z, yaw, k], j) => {
      m4.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw), one);
      inst.setMatrixAt(j, m4);
      inst.setColorAt(j, new THREE.Color(k % 2 ? 0xf2f2f2 : 0xd0201c));
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    group.add(inst);
  }
}

// ---------------------------------------------------------------- old city walls

/** Dressed sandstone in courses (uv = metres along, metres up), lighter on top faces. */
function sandstoneMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const u = uv().x, v = uv().y;
  const row = floor(v.div(0.55));
  const off = fract(row.mul(0.5)).mul(0.9);
  const joint = max(step(fract(v.div(0.55)), 0.07), step(fract(u.add(off).div(1.1)), 0.04));
  const blockVar = mx_noise_float(vec3(floor(u.add(off).div(1.1)), row, 0).mul(0.77)).mul(0.07);
  const weather = mx_noise_float(positionWorld.mul(0.12)).mul(0.1).add(mx_noise_float(positionWorld.mul(2.1)).mul(0.04));
  const top = step(0.5, normalWorld.y);
  const stone = mix(color(0xc2a274), color(0xd3b98e), top).mul(float(1).add(blockVar).add(weather));
  m.colorNode = mix(stone, stone.mul(0.72), joint.mul(float(1).sub(top)));
  m.roughnessNode = float(0.92);
  m.metalnessNode = float(0);
  return m;
}

/**
 * The old fortress walls (def.city.walls polylines): ~3 m thick, ~9 m tall, crenellated,
 * with round towers every ~50 m, following the ground; any stretch that would come inside
 * the circuit's corridor (walls + verge) is left out.
 */
export function buildCityWalls(P, field, group, def) {
  const lines = def.city?.walls ?? [];
  if (!lines.length) return;
  const H = 9, T = 3.0, TOWER_R = 4.6, TOWER_H = 11.5;
  const corridor = new Corridor(P, VERGE + T / 2 + 0.6);
  const B = new Builder();
  const rand = rng(97);
  for (const line of lines) {
    const raw = [];
    for (let k = 0; k + 1 < line.length; k += 2) raw.push([line[k], -line[k + 1]]);
    const closed = raw.length > 2 && Math.hypot(raw[0][0] - raw[raw.length - 1][0], raw[0][1] - raw[raw.length - 1][1]) < 0.5;
    if (closed) raw.pop();
    // centroid: the outside (towers, merlons) faces away from it on a ring
    const cx = raw.reduce((s, p) => s + p[0], 0) / raw.length, cz = raw.reduce((s, p) => s + p[1], 0) / raw.length;
    // resample every ~1.5 m, keeping the corners
    const pts = [];
    const segs = closed ? raw.length : raw.length - 1;
    for (let k = 0; k < segs; k++) {
      const a = raw[k], b = raw[(k + 1) % raw.length];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5));
      for (let m = 0; m < n; m++) pts.push({ x: a[0] + ((b[0] - a[0]) * m) / n, z: a[1] + ((b[1] - a[1]) * m) / n, corner: m === 0 });
    }
    if (!closed) pts.push({ x: raw[raw.length - 1][0], z: raw[raw.length - 1][1], corner: true });
    for (const p of pts) {
      p.ok = !corridor.probe(p.x, p.z);
      p.y = field.sample(p.x, p.z).y;
    }
    // runs of consecutive clear points (a ring starts at a gap, if any)
    const N = pts.length;
    let start = 0;
    if (closed) {
      const g = pts.findIndex((p) => !p.ok);
      start = g < 0 ? 0 : g;
    }
    const runs = [];
    let cur = [];
    const total = closed ? N + (pts.every((p) => p.ok) ? 1 : 0) : N;
    for (let k = 0; k < total; k++) {
      const p = pts[(start + k) % N];
      if (p.ok) cur.push(p);
      else if (cur.length) { runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);
    for (const run of runs) {
      if (run.length < 4) continue;
      wallRun(B, run, cx, cz, H, T);
      // towers at corners and every ~50 m, clear of the corridor and of the run's cut ends
      let dist = 0, last = -Infinity;
      const ends = run.length * 1.5;
      for (let k = 0; k < run.length; k++) {
        if (k > 0) dist += Math.hypot(run[k].x - run[k - 1].x, run[k].z - run[k - 1].z);
        const p = run[k];
        if (dist < 4 || ends - dist < 4 || dist - last < 22) continue;
        if (!(p.corner || dist - last > 46 + rand() * 12)) continue;
        // centre pushed half out of the wall, away from the enclosed side
        const q = run[Math.min(run.length - 1, k + 1)], o = run[Math.max(0, k - 1)];
        let nx = q.z - o.z, nz = -(q.x - o.x);
        const l = Math.hypot(nx, nz) || 1;
        nx /= l; nz /= l;
        if ((p.x - cx) * nx + (p.z - cz) * nz < 0) { nx = -nx; nz = -nz; }
        const tx = p.x + nx * 1.6, tz = p.z + nz * 1.6;
        let clear = true;
        for (let a = 0; a < 8 && clear; a++) {
          const ang = (a / 8) * Math.PI * 2;
          if (corridor.probe(tx + Math.cos(ang) * TOWER_R, tz + Math.sin(ang) * TOWER_R)) clear = false;
        }
        if (!clear) continue;
        tower(B, tx, tz, field.sample(tx, tz).y, TOWER_R, TOWER_H);
        last = dist;
      }
    }
  }
  if (!B.count) return;
  const mesh = new THREE.Mesh(B.geometry(), sandstoneMaterial());
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
}

/** One continuous stretch of wall along points {x, z, y}: sides, walkway, merlons, end caps. */
function wallRun(B, run, cx, cz, H, T) {
  const n = run.length;
  // per point: unit normal (towards the outside), along distance
  const nor = [], dist = [0];
  for (let k = 0; k < n; k++) {
    const q = run[Math.min(n - 1, k + 1)], o = run[Math.max(0, k - 1)];
    let nx = q.z - o.z, nz = -(q.x - o.x);
    const l = Math.hypot(nx, nz) || 1;
    nor.push([nx / l, nz / l]);
    if (k) dist.push(dist[k - 1] + Math.hypot(run[k].x - run[k - 1].x, run[k].z - run[k - 1].z));
  }
  // flip all normals to face away from the centroid (on average)
  let s = 0;
  for (let k = 0; k < n; k++) s += (run[k].x - cx) * nor[k][0] + (run[k].z - cz) * nor[k][1];
  if (s < 0) for (const v of nor) { v[0] = -v[0]; v[1] = -v[1]; }
  const at = (k, off, y) => [run[k].x + nor[k][0] * off, y, run[k].z + nor[k][1] * off];
  const foot = (k) => run[k].y - 1.5;
  for (let k = 0; k < n - 1; k++) {
    const yk = run[k].y, yk1 = run[k + 1].y;
    for (const sgn of [1, -1]) {
      // a slight batter: the foot is 0.4 m wider each side
      const n0 = [nor[k][0] * sgn, 0.05, nor[k][1] * sgn];
      B.quad([
        [at(k, sgn * (T / 2 + 0.4), foot(k)), [dist[k], foot(k) - yk]],
        [at(k + 1, sgn * (T / 2 + 0.4), foot(k + 1)), [dist[k + 1], foot(k + 1) - yk1]],
        [at(k + 1, sgn * (T / 2), yk1 + H), [dist[k + 1], H]],
        [at(k, sgn * (T / 2), yk + H), [dist[k], H]],
      ], n0);
    }
    // walkway
    B.quad([
      [at(k, -T / 2, yk + H), [dist[k], 0]], [at(k + 1, -T / 2, yk1 + H), [dist[k + 1], 0]],
      [at(k + 1, T / 2, yk1 + H), [dist[k + 1], T]], [at(k, T / 2, yk + H), [dist[k], T]],
    ], [0, 1, 0]);
  }
  // end caps
  for (const [k, dir] of [[0, -1], [n - 1, 1]]) {
    const o = run[Math.max(0, Math.min(n - 1, k - dir))];
    let tx = run[k].x - o.x, tz = run[k].z - o.z;
    const l = Math.hypot(tx, tz) || 1;
    const y = run[k].y;
    B.quad([
      [at(k, -T / 2 - 0.4, foot(k)), [0, -1.5]], [at(k, T / 2 + 0.4, foot(k)), [T, -1.5]],
      [at(k, T / 2, y + H), [T, H]], [at(k, -T / 2, y + H), [0, H]],
    ], [tx / l, 0, tz / l]);
  }
  // merlons along the outer edge (and a low parapet on the inner edge), every 2.2 m
  const pitch = 2.2, mw = 1.2, mh = 1.2, md = 0.7;
  const total = dist[n - 1];
  let k = 0;
  for (let d = 1; d + mw < total; d += pitch) {
    while (k < n - 2 && dist[k + 1] < d) k++;
    const t = (d - dist[k]) / Math.max(1e-6, dist[k + 1] - dist[k]);
    const px = run[k].x + (run[k + 1].x - run[k].x) * t, pz = run[k].z + (run[k + 1].z - run[k].z) * t;
    const py = run[k].y + (run[k + 1].y - run[k].y) * t + H;
    let tx = run[k + 1].x - run[k].x, tz = run[k + 1].z - run[k].z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const nx = nor[k][0], nz = nor[k][1];
    const c = [px + nx * (T / 2 - md / 2) + tx * (mw / 2), pz + nz * (T / 2 - md / 2) + tz * (mw / 2)];
    box(B, c[0], py, c[1], tx, tz, mw, mh, md, d);
    if (Math.round(d / pitch) % 2 === 0) {
      const ci = [px - nx * (T / 2 - 0.25) + tx * (pitch / 2), pz - nz * (T / 2 - 0.25) + tz * (pitch / 2)];
      box(B, ci[0], py, ci[1], tx, tz, pitch * 2, 0.6, 0.5, d);
    }
  }
}

/** Box standing on y, centred on (x, z), length along (tx, tz). */
export function box(B, x, y, z, tx, tz, len, h, depth, u0 = 0) {
  const nx = -tz, nz = tx; // across
  const c = (a, b, yy) => [x + tx * a + nx * b, yy, z + tz * a + nz * b];
  const L = len / 2, D = depth / 2;
  const faces = [
    [[c(-L, D, y), c(L, D, y), c(L, D, y + h), c(-L, D, y + h)], [nx, 0, nz], len],
    [[c(L, -D, y), c(-L, -D, y), c(-L, -D, y + h), c(L, -D, y + h)], [-nx, 0, -nz], len],
    [[c(L, D, y), c(L, -D, y), c(L, -D, y + h), c(L, D, y + h)], [tx, 0, tz], depth],
    [[c(-L, -D, y), c(-L, D, y), c(-L, D, y + h), c(-L, -D, y + h)], [-tx, 0, -tz], depth],
  ];
  for (const [q, n, w] of faces) {
    B.quad([[q[0], [u0, 0]], [q[1], [u0 + w, 0]], [q[2], [u0 + w, h]], [q[3], [u0, h]]], n);
  }
  B.quad([[c(-L, -D, y + h), [0, 0]], [c(L, -D, y + h), [len, 0]], [c(L, D, y + h), [len, depth]], [c(-L, D, y + h), [0, depth]]], [0, 1, 0]);
}

/** Round tower: a 16-sided drum from below the ground, a flat top and a ring of merlons. */
function tower(B, x, z, ground, r, h) {
  const S = 16, y0 = ground - 1.5, y1 = ground + h;
  for (let k = 0; k < S; k++) {
    const a0 = (k / S) * Math.PI * 2, a1 = ((k + 1) / S) * Math.PI * 2, am = (a0 + a1) / 2;
    const p = (a, rr, y) => [x + Math.cos(a) * rr, y, z + Math.sin(a) * rr];
    const rb = r + 0.5; // battered foot
    B.quad([[p(a0, rb, y0), [a0 * r, y0 - ground]], [p(a1, rb, y0), [a1 * r, y0 - ground]], [p(a1, r, y1), [a1 * r, h]], [p(a0, r, y1), [a0 * r, h]]], [Math.cos(am), 0.05, Math.sin(am)]);
    if (k % 2 === 0) box(B, x + Math.cos(am) * (r - 0.35), y1, z + Math.sin(am) * (r - 0.35), -Math.sin(am), Math.cos(am), (2 * Math.PI * r) / S - 0.05, 1.2, 0.7, a0 * r);
  }
  const base = B.count;
  B.v([x, y1, z], [0, 1, 0], [0, 0]);
  for (let k = 0; k <= S; k++) {
    const a = (k / S) * Math.PI * 2;
    B.v([x + Math.cos(a) * r, y1, z + Math.sin(a) * r], [0, 1, 0], [Math.cos(a) * r, Math.sin(a) * r]);
  }
  for (let k = 0; k < S; k++) B.tri(base, base + 1 + k, base + 2 + k, [0, 1, 0]);
}

// ---------------------------------------------------------------- retaining walls

/** Formwork concrete (uv = metres along, metres up): panels 2.4 m by 1.2 m, a little weathering. */
function concreteWallMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const u = uv().x, v = uv().y;
  const joint = max(step(fract(v.div(1.2)), 0.035), step(fract(u.div(2.4)), 0.018));
  const panel = mx_noise_float(vec3(floor(u.div(2.4)), floor(v.div(1.2)), 0).mul(0.91)).mul(0.05);
  const weather = mx_noise_float(positionWorld.mul(0.15)).mul(0.08).add(mx_noise_float(positionWorld.mul(1.7)).mul(0.04));
  const top = step(0.5, normalWorld.y);
  const grey = mix(color(0x9a9b96), color(0xb4b4ae), top).mul(float(1).add(panel).add(weather));
  m.colorNode = mix(grey, grey.mul(0.74), joint.mul(float(1).sub(top)));
  m.roughnessNode = float(0.95);
  m.metalnessNode = float(0);
  return m;
}

/**
 * What breaks up a big plain face: an expansion joint every ~8 m, rows of weep holes, and rain streaks of stain
 * under the coping (attribute facade.x = metres under it).
 */
function wallDetail(m) {
  const u = uv().x, v = uv().y, depth = attribute('facade', 'vec3').x;
  const joint = step(fract(u.div(8)), 0.012).mul(step(0.0, depth));
  const cell = vec2(fract(u.div(2.6)).sub(0.5), fract(v.div(3.2)).sub(0.3));
  const weep = float(1).sub(step(0.05, cell.length())).mul(step(0.0, depth)).mul(step(0.5, mx_noise_float(vec3(floor(u.div(2.6)), floor(v.div(3.2)), 1).mul(1.7)).mul(0.5).add(0.5).add(0.25)));
  const streak = mx_noise_float(vec3(u.mul(2.3), 0, 0)).mul(0.5).add(0.5);
  const stain = float(1).sub(pow(streak, float(1.5)).mul(0.32).mul(float(1).sub(smoothstep(0.0, 3.5, depth))));
  m.colorNode = m.colorNode.mul(stain).mul(float(1).sub(joint.mul(0.28))).mul(float(1).sub(weep.mul(0.55)));
  return m;
}

/**
 * Retaining walls (src/retainingPlan.js): a vertical face down from the edge of the verge beside a road that runs
 * well above another, to the lower road's ground, with a coping on top. Dressed sandstone on a street circuit (the
 * old city walls' stone), formwork concrete elsewhere. Visual only (the terrain drops to meet it: TerrainSampler.wallLow).
 */
export function buildRetainingWalls(P, group, def) {
  const plan = planRetainingWalls(P);
  if (!plan.runs.length) return;
  const B = new Builder();
  const COPING = 0.35, OVER = 0.12, WIDTH = 0.6;
  for (const r of plan.runs) {
    const first = r.ext, end = r.idx.length - r.ext; // (the run-on either side is the terrain's only)
    const at = (k) => {
      const i = r.idx[k], lx = P.leftX(i), lz = P.leftZ(i), l = r.lat[k];
      return { x: P.px[i] + lx * l, z: P.pz[i] + lz * l, nx: r.side * lx, nz: r.side * lz, top: r.top[k], bot: r.low[k] - 1.5 };
    };
    let along = 0, prev = at(first);
    for (let k = first + 1; k < end; k++) {
      const c = at(k), l = Math.hypot(c.x - prev.x, c.z - prev.z);
      const n = [(prev.nx + c.nx) / 2, 0, (prev.nz + c.nz) / 2];
      const nl = Math.hypot(n[0], n[2]) || 1; n[0] /= nl; n[2] /= nl;
      const p = (q, out, y) => [q.x + q.nx * out, y, q.z + q.nz * out];
      // the face (uv.y = the height above the lowest foot, so the courses run level across the wall; fac.x = how far under the coping)
      const v0 = Math.min(prev.bot, c.bot), u0 = along, u1 = along + l;
      const d = (q, y) => [q.top - COPING - y, 0, 0];
      const f = (q, u, y) => [p(q, 0, y), [u, y - v0], d(q, y)];
      B.quad4([f(prev, u0, prev.top - COPING), f(c, u1, c.top - COPING), f(c, u1, c.bot), f(prev, u0, prev.bot)], n);
      // the coping: its lip, then its top
      const g = (q, out, u, y, v) => [p(q, out, y), [u, v], [0, 0, 0]];
      B.quad4([g(prev, OVER, u0, prev.top - COPING, 0), g(c, OVER, u1, c.top - COPING, 0), g(c, OVER, u1, c.top, COPING), g(prev, OVER, u0, prev.top, COPING)], n);
      B.quad4([g(prev, OVER, u0, prev.top, 0), g(c, OVER, u1, c.top, 0), g(c, OVER - WIDTH, u1, c.top, WIDTH), g(prev, OVER - WIDTH, u0, prev.top, WIDTH)], [0, 1, 0]);
      along += l; prev = c;
    }
  }
  if (!B.count) return;
  const mesh = new THREE.Mesh(B.geometry(), wallDetail(def.city ? sandstoneMaterial() : concreteWallMaterial()));
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
}
