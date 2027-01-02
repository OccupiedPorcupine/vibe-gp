// The pure computation behind the terrain and the trees (no three.js, no DOM): the ground's
// height field, the terrain mesh's buffers, where the trees stand. It runs on the main thread
// or in terrainWorker.js, from the same code, so the results are identical (issue #149).

export const TERRAIN_DROP = 0.6; // ground sits this far below the verges around the track
export const VERGE = 1.5; // flat grass beyond the wall (m)
export const SKIRT = 6; // then a grass skirt slopes down under the terrain over this width (m)
const CELL = 50, BLEND = 150;
const SKIRT_DEPTH = 1.0; // where the verge skirt ends: TERRAIN_DROP + 0.4 below the road (track.js vergeGeometries)
const WALL_BEHIND = 10.5; // m behind a retaining wall's face the ground is lowered too (CLEAR_BEHIND, retainingPlan.js)
export const TUNNEL_SLOPE = 1.3; // metres the hill over a tunnel falls per metre beyond the structure's side
export const TUNNEL_TOP = 8.0; // the hill's flat top above the road: 0.3 m of soil on the roof (cityscape.js ROOF = 7.7)
const TUNNEL_FOOT = 4; // the hill's sides run down to at least this far below the road (the structure's walls do)
const TS = 10; // TerrainSampler.tunnel stride: x, z, road y, left x, left z, tangent x, tangent z, reach left, reach right, tunnel
const GROUND_RISE = 0.3, GROUND_FALL = 0.5; // steepest the ground may climb / fall away beside the track (m per m)

// Per-circuit scenery: tree cover (0..1 share of the land near the track) and how many of the
// trees are conifers. Imported circuits carry their own `scenery` in the track definition,
// which can also set palms (palm trees instead of most broadleaves), desert / dunes (ground
// colour, see grassMaterial), paved (painted asphalt run-off and paved ground instead of
// any grass or sand, see pavedMaterial; `paint` = its two colours), illuminated (a brightly
// lit night circuit, see ILLUMINATED in track.js), city (blocks of buildings beyond the circuit, see buildCity)
// and tall (building height scale, e.g. the Las Vegas casinos). Trees by climate: palms (true = 0.8, or the share of
// the non-conifers), lowTrees (height scale of the other broadleaves, which also get wide crowns: acacia, mesquite) and
// dryTrees (a dry olive palette, see plantTrees).
export const SCENERY = {
  spa: { trees: 0.62, conifer: 0.7 }, // in the Ardennes forest: spruce and beech
  silverstone: { trees: 0.16, conifer: 0.1 }, // open farmland with tree lines
  montreal: { trees: 0.42, conifer: 0.08 }, // park island: maples, ash, poplars
};
export const DEFAULT_SCENERY = { trees: 0.25, conifer: 0.3 };

export function smoothstep(a, b, x) {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic hash → [0, 1). */
export function hash2(x, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in [-1, 1]. */
export function noise2(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

export function fbm(x, z, octaves) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let k = 0; k < octaves; k++) {
    s += amp * noise2(x * f + k * 17.3, z * f - k * 9.1);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm;
}

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}


// ---- land lookups (the part of LandMap, src/land.js, that terrain and trees read) ----
export const LAND_KINDS = ['urban', 'farmland', 'meadow', 'grass', 'scrub', 'forest', 'sand', 'gravel', 'concrete', 'asphalt', 'water'];
export const KIND = Object.fromEntries(LAND_KINDS.map((k, i) => [k, i]));
export const LAND_NONE = 255;
export const LAND_CELL = 4; // m per raster cell

export class LandLookup {
  /** Rebuild from LandMap.toWire() (in a worker). */
  static fromWire(w) {
    const l = new LandLookup();
    Object.assign(l, w);
    return l;
  }

  toWire() {
    const { x0, z0, nx, nz, cls, treeless, body, levels, osm } = this;
    return { x0, z0, nx, nz, cls, treeless, body, levels, osm: { treeRows: osm.treeRows, trees: osm.trees } };
  }

  idx(x, z) {
    const i = Math.floor((x - this.x0) / LAND_CELL), j = Math.floor((z - this.z0) / LAND_CELL);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }

  /** True where a hand area says no trees grow. */
  noTrees(x, z) {
    const k = this.idx(x, z);
    return k >= 0 && this.treeless[k] === 1;
  }

  /** Land kind index at a world point, or -1 (unmapped / outside the raster / the track). */
  kindAt(x, z) {
    const k = this.idx(x, z);
    return k < 0 || this.cls[k] === LAND_NONE ? -1 : this.cls[k];
  }

  /** The water at a world point ({ w: share of the cell, level }), or null. */
  waterAt(x, z) {
    const fx = (x - this.x0) / LAND_CELL - 0.5, fz = (z - this.z0) / LAND_CELL - 0.5;
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    let w = 0, level = null;
    for (const [di, dj, f] of [[0, 0, (1 - tx) * (1 - tz)], [1, 0, tx * (1 - tz)], [0, 1, (1 - tx) * tz], [1, 1, tx * tz]]) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= this.nx || jj >= this.nz) continue;
      const b = this.body[jj * this.nx + ii];
      if (b >= 0) {
        w += f;
        level = level === null ? this.levels[b] : Math.min(level, this.levels[b]);
      }
    }
    return w > 0 ? { w, level } : null;
  }
}

// ---- the height field ----
/** The sampling half of TerrainField (src/terrain.js, which builds it from a TrackPath). */
export class TerrainSampler {
  /** refs: flat [x, z, h, r] per reference point, in order (see TerrainField). */
  setRefs(refs) {
    this.refs = refs;
    this.grid = new Map();
    let rMax = 0;
    for (let k = 0; k < refs.length; k += 4) {
      const p = { x: refs[k], z: refs[k + 1], h: refs[k + 2], r: refs[k + 3] };
      rMax = Math.max(rMax, p.r);
      p.rb2 = (p.r + BLEND) ** 2; // beyond this squared distance a point adds nothing
      const key = this.key(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
      if (!this.grid.has(key)) this.grid.set(key, []);
      this.grid.get(key).push(p);
    }
    this.reach = Math.ceil((rMax + BLEND) / CELL);
  }

  /** What a worker needs to rebuild this sampler (plain typed arrays). */
  toWire() {
    return { refs: this.refs, far: this.far, hillAmp: this.hillAmp, tunnel: this.tunnel ?? null, walls: this.walls ?? null, land: this.land?.toWire() ?? null };
  }

  static fromWire(w) {
    const f = new TerrainSampler();
    f.setRefs(w.refs);
    f.far = w.far;
    f.hillAmp = w.hillAmp;
    if (w.tunnel) f.setTunnel(w.tunnel);
    if (w.walls) f.setWalls(w.walls);
    f.land = w.land ? LandLookup.fromWire(w.land) : null;
    return f;
  }

  key(cx, cz) {
    return cx * 100003 + cz;
  }

  /**
   * Ground at (x, z), with the land map's water (this.land, src/land.js) cut in: the
   * ground dips well under each lake, river and the sea, outside the track's corridor.
   */
  sample(x, z, hill = true) {
    const s = this.sampleBase(x, z, hill);
    const wat = this.land?.waterAt(x, z);
    if (wat && s.clear > 0) {
      const t = Math.min(1, wat.w * 1.6) * Math.min(1, s.clear / 8);
      s.y = Math.min(s.y, s.y + (wat.level - 2.5 - s.y) * t);
    }
    return s;
  }

  /**
   * Ground at (x, z) without water: { y, clear, mown }. clear = metres beyond the nearest corridor
   * (< 0 inside one, Infinity far away); mown = 1 on the cut grass by the track, fading
   * to 0 in the meadow. hill = false: without the hills over the tunnels (the terrain mesh's grid, which
   * can't follow a hill that ends square at a portal: tunnelHillMesh builds those).
   */
  sampleBase(x, z, hill = true) {
    const r = this.sampleGround(x, z);
    const t = hill ? this.tunnelHill(x, z) : -Infinity;
    if (t > r.y) { r.y = t; r.mown = 1; }
    if (this.walls) this.wallLow(r, x, z);
    return r;
  }

  /**
   * Retaining walls (src/retainingPlan.js): beyond a wall's face the ground drops straight to the lower road's level
   * (and the same a cell's width behind it, so the mesh's cells don't slope across the face). this.walls = flat
   * [x, z, nx, nz, low, reach, fade, half length] per sample along the face (x, z on the face, n pointing out).
   */
  wallLow(r, x, z) {
    const W = this.walls, cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let gx = cx - 2; gx <= cx + 2; gx++) {
      for (let gz = cz - 2; gz <= cz + 2; gz++) {
        const list = this.wGrid.get(this.key(gx, gz));
        if (!list) continue;
        for (const k of list) {
          const dx = x - W[k], dz = z - W[k + 1];
          const out = dx * W[k + 2] + dz * W[k + 3], along = dz * W[k + 2] - dx * W[k + 3];
          if (out < -WALL_BEHIND || out > W[k + 5] || along < -W[k + 7] || along > W[k + 7]) continue;
          if (r.y > W[k + 4]) r.y += (W[k + 4] - r.y) * W[k + 6];
        }
      }
    }
  }

  setWalls(W) {
    this.walls = W;
    this.wGrid = new Map();
    for (let k = 0; k < W.length; k += 8) {
      const key = this.key(Math.floor(W[k] / CELL), Math.floor(W[k + 1] / CELL));
      if (!this.wGrid.has(key)) this.wGrid.set(key, []);
      this.wGrid.get(key).push(k);
    }
  }

  /**
   * The hill a tunnel's structure is buried in: flat at TUNNEL_TOP over the structure, falling away at 1 : 1.3 beyond
   * its sides, and ending square at each portal (nothing over the road outside). this.tunnel = flat rows of TS values
   * [x, z, road y, left x, left z, tangent x, tangent z, reach left, reach right, tunnel], one per lap sample from
   * portal to portal (see TerrainField). -Infinity away from every tunnel. tunnelHillMesh draws it (the same
   * surfaces); this is for what stands on the ground.
   */
  tunnelHill(x, z) {
    const T = this.tunnel;
    if (!T?.length) return -Infinity;
    let best = -Infinity;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        const list = this.tGrid.get(this.key(gx, gz));
        if (!list) continue;
        for (const k of list) {
          // the slab from row k to the next row (a little overlap between rows, none past a portal)
          const n = k + TS;
          if (n >= T.length || T[n + 9] !== T[k + 9]) continue;
          const dx = x - T[k], dz = z - T[k + 1];
          const along = dx * T[k + 5] + dz * T[k + 6];
          const len = (T[n] - T[k]) * T[k + 5] + (T[n + 1] - T[k + 1]) * T[k + 6];
          const first = k === 0 || T[k - TS + 9] !== T[k + 9], last = n + TS >= T.length || T[n + TS + 9] !== T[k + 9];
          if (along < (first ? 0 : -0.3) || along > len + (last ? 0 : 0.3)) continue;
          const lat = dx * T[k + 3] + dz * T[k + 4];
          const h = T[k + 2] + TUNNEL_TOP - TUNNEL_SLOPE * Math.max(0, Math.abs(lat) - (lat > 0 ? T[k + 7] : T[k + 8]));
          if (h > best) best = h;
        }
      }
    }
    return best;
  }

  setTunnel(T) {
    this.tunnel = T;
    this.tGrid = new Map();
    for (let k = 0; k < T.length; k += TS) {
      const key = this.key(Math.floor(T[k] / CELL), Math.floor(T[k + 1] / CELL));
      if (!this.tGrid.has(key)) this.tGrid.set(key, []);
      this.tGrid.get(key).push(k);
    }
  }

  sampleGround(x, z) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), R = this.reach;
    let inside = Infinity, eMin = Infinity, ws = 0, hs = 0, hNear = 0, eNear = Infinity;
    for (let gx = cx - R; gx <= cx + R; gx++) {
      for (let gz = cz - R; gz <= cz + R; gz++) {
        const list = this.grid.get(this.key(gx, gz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const p = list[k];
          const dx = p.x - x, dz = p.z - z, d2 = dx * dx + dz * dz;
          if (d2 >= p.rb2) continue; // e >= BLEND: too far to count
          const e = Math.sqrt(d2) - p.r;
          if (e < 0) {
            inside = Math.min(inside, p.h);
            eMin = Math.min(eMin, e);
          } else if (e < BLEND) {
            const w = Math.exp(-e / 25);
            if (e < eNear) { eNear = e; hNear = p.h; }
            ws += w;
            hs += w * p.h;
            eMin = Math.min(eMin, e);
          }
        }
      }
    }
    if (inside < Infinity) return { y: inside - TERRAIN_DROP, clear: eMin, mown: 1 };

    let fw = 0, fh = 0, d2min = Infinity;
    const far = this.far;
    for (let k = 0; k < far.length; k += 3) {
      const dx = far[k] - x, dz = far[k + 1] - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < d2min) d2min = d2;
      const w = 1 / (d2 + 120 * 120);
      fw += w;
      fh += w * far[k + 2];
    }
    const dist = Math.sqrt(d2min);
    const amp = this.hillAmp * (1 + 2.5 * smoothstep(700, 3500, dist));
    const hills = amp * (fbm(x / 520, z / 520, 4) + 0.35 * fbm(x / 140, z / 140, 2) * smoothstep(1500, 300, dist));
    const t = ws > 0 ? smoothstep(0, BLEND, eMin) : 1;
    const hFar = fh / fw + hills * t;
    let y = ws > 0 ? (hs / ws - TERRAIN_DROP) * (1 - t) + hFar * t : hFar;
    if (ws > 0) {
      // Near the track the ground starts at the verge skirt's foot and may climb or fall away only so steeply, so
      // no mound rises above the barriers beside the road and no ledge is left where the skirt meets falling ground
      const base = hNear - SKIRT_DEPTH;
      y = base + Math.min(Math.max(y - base, -GROUND_FALL * eNear), GROUND_RISE * eNear);
    }
    return { y, clear: ws > 0 ? eMin : Infinity, mown: ws > 0 ? 1 - smoothstep(0, 30, eMin) : 0 };
  }
}

/**
 * How far out (m, beyond the structure's side) a tunnel hill's side runs before it's buried: down to TUNNEL_FOOT
 * below the road, or further where the ground (without the hill) falls away lower, so no edge shows in the air.
 * (x, z) the road's centre, y its height, (lx, lz) the way `side` (+1 left, -1 right) points, half the structure's reach.
 * cityscape.js buildTunnels shapes the portals' wing walls with it, tunnelHillMesh the hill: the same numbers.
 */
export function tunnelFlank(field, x, z, y, lx, lz, half, side) {
  const top = y + TUNNEL_TOP, foot = y - TUNNEL_FOOT;
  let d = (top - foot) / TUNNEL_SLOPE;
  for (let it = 0; it < 4; it++) {
    const lat = side * (half + d);
    const g = field.sample(x + lx * lat, z + lz * lat, false).y;
    const need = Math.min(40, (top - Math.min(foot, g - 1)) / TUNNEL_SLOPE);
    if (need <= d + 0.05) break;
    d = need;
  }
  return d;
}

/**
 * The hills over the tunnels as their own meshes (not the terrain's: they get surfaces of their own, cityscape.js
 * buildTunnels): per row of field.tunnel a flat top across the structure at TUNNEL_TOP and a side falling at
 * 1 : TUNNEL_SLOPE each way until it's under the ground. It ends square at each portal, where the headwall's parapet
 * and wing walls (buildTunnels) close it off, so the road outside stays clear and no ground slopes into the tunnel
 * mouth (a 10 m grid cell can't end a hill there). The top and the sides don't share vertices (a crisp edge, and each
 * its own material). Per tunnel (index as in field.tunnel) { top, flank }, or [] without tunnels:
 *  - top: { pos, uv, roof, index }: uv = (metres along from the first portal, metres left of the centre line),
 *    roof = (metres along, metres to the far portal, metres in from the right edge, metres in from the left edge);
 *  - flank: { pos, uv, index }: uv = (metres along, metres out from the top's edge).
 * Triangles face up; index from 0 in each.
 */
export function tunnelHillMesh(field) {
  const T = field.tunnel;
  if (!T?.length) return [];
  const rows = T.length / TS, out = [];
  let r0 = 0;
  while (r0 < rows) {
    let r1 = r0;
    while (r1 + 1 < rows && T[(r1 + 1) * TS + 9] === T[r0 * TS + 9]) r1++;
    const n = r1 - r0 + 1;
    const along = new Float64Array(n);
    for (let k = 1; k < n; k++) {
      const a = (r0 + k - 1) * TS, b = (r0 + k) * TS;
      along[k] = along[k - 1] + Math.hypot(T[b] - T[a], T[b + 1] - T[a + 1]);
    }
    const len = along[n - 1];
    const tp = new Float32Array(n * 2 * 3), tuv = new Float32Array(n * 2 * 2), troof = new Float32Array(n * 2 * 4);
    const fp = new Float32Array(n * 4 * 3), fuv = new Float32Array(n * 4 * 2);
    for (let k = 0; k < n; k++) {
      const o = (r0 + k) * TS, x = T[o], z = T[o + 1], y = T[o + 2], lx = T[o + 3], lz = T[o + 4], L = T[o + 7], R = T[o + 8];
      const top = y + TUNNEL_TOP, at = (lat, h) => [x + lx * lat, h, z + lz * lat];
      const dR = tunnelFlank(field, x, z, y, lx, lz, R, -1), dL = tunnelFlank(field, x, z, y, lx, lz, L, 1);
      // top: right edge, left edge
      tp.set([...at(-R, top), ...at(L, top)], k * 6);
      tuv.set([along[k], -R, along[k], L], k * 4);
      troof.set([along[k], len - along[k], 0, L + R, along[k], len - along[k], L + R, 0], k * 8);
      // sides: right foot, right edge, left edge, left foot
      fp.set([...at(-(R + dR), top - TUNNEL_SLOPE * dR), ...at(-R, top), ...at(L, top), ...at(L + dL, top - TUNNEL_SLOPE * dL)], k * 12);
      fuv.set([along[k], dR, along[k], 0, along[k], 0, along[k], dL], k * 8);
    }
    // two triangles per cell, both facing up
    const quads = (pos, cols, skip) => {
      const idx = [];
      for (let k = 1; k < n; k++) {
        for (let c = 0; c < cols - 1; c++) {
          if (skip?.(c)) continue;
          const a = (k - 1) * cols + c, b = a + 1, cc = k * cols + c, d = cc + 1;
          for (const [p, q, s] of [[a, cc, b], [b, cc, d]]) {
            const ux = pos[q * 3] - pos[p * 3], uz = pos[q * 3 + 2] - pos[p * 3 + 2];
            const wx = pos[s * 3] - pos[p * 3], wz = pos[s * 3 + 2] - pos[p * 3 + 2];
            if (uz * wx - ux * wz >= 0) idx.push(p, q, s);
            else idx.push(p, s, q);
          }
        }
      }
      return idx;
    };
    out.push({
      top: { pos: tp, uv: tuv, roof: troof, index: quads(tp, 2) },
      flank: { pos: fp, uv: fuv, index: quads(fp, 4, (c) => c === 1) }, // (the middle column is the top's)
    });
    r0 = r1 + 1;
  }
  return out;
}

/**
 * Terrain mesh data on a rectilinear grid: 10 m cells over the circuit and 600 m around it,
 * then cells growing outwards to ~4 km so the ground reaches the hazy horizon.
 * `grass` = (mowX, mowZ, stripes, mown) as grassMaterial expects (only mown is set here).
 * b: the circuit's bounds { minX, maxX, minZ, maxZ }.
 */
export function terrainData(field, b) {
  const axis = (lo, hi) => {
    const xs = [];
    for (let x = lo; x < hi; x += 10) xs.push(x);
    xs.push(hi);
    for (const dir of [-1, 1]) {
      let d = 10, x = dir < 0 ? xs[0] : xs[xs.length - 1];
      while (Math.abs(x - (dir < 0 ? lo : hi)) < 3800) {
        d *= 1.18;
        x += dir * d;
        if (dir < 0) xs.unshift(x);
        else xs.push(x);
      }
    }
    return xs;
  };
  const pad = 600;
  const xs = axis(b.minX - pad, b.maxX + pad), zs = axis(b.minZ - pad, b.maxZ + pad);
  const nx = xs.length, nz = zs.length, nv = nx * nz;
  // (the hills over the tunnels are meshes of their own, tunnelHillMesh: the grid's ground goes on under them)
  const pos = new Float32Array(nv * 3), grass = new Float32Array(nv * 4);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const k = iz * nx + ix;
      const s = field.sample(xs[ix], zs[iz], false);
      pos.set([xs[ix], s.y, zs[iz]], k * 3);
      grass[k * 4 + 3] = s.mown;
    }
  }
  const index = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let n = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix, c = a + nx;
      index.set([a, c, a + 1, a + 1, c, c + 1], n); // counter-clockwise seen from above
      n += 6;
    }
  }
  return { pos, grass, index, nx, nz };
}

// ---- trees ----
export function farDist(field, x, z) {
  let d2 = Infinity;
  const far = field.far;
  for (let k = 0; k < far.length; k += 3) {
    const dx = far[k] - x, dz = far[k + 1] - z;
    const d = dx * dx + dz * dz;
    if (d < d2) d2 = d;
  }
  return Math.sqrt(d2);
}

export function nearTrack(field, x, z, reach) {
  return farDist(field, x, z) < reach;
}

export function cityBlock(x, z, s) {
  if (s.clear !== Infinity && s.clear < 30) return false;
  const street = Math.abs(Math.sin(x / 41 + 0.7 * Math.sin(z / 230))) < 0.12 || Math.abs(Math.sin(z / 47 + 0.7 * Math.sin(x / 260))) < 0.12;
  return !street && fbm(x / 320, z / 320, 2) > -0.25;
}


/**
 * Where the trees stand (the placement half of buildTrees in src/terrain.js): the lists
 * { conifer, broadleaf, palm } of { x, y, z, height, width, yaw, tint }, or null for none.
 * info: { length, bounds } of the track; stands: [{ ox, oz, ax, az, dx, dz, L, depth }]
 */
export function placeTrees(info, field, stands, trackId, scenery, occupied = null, land = null) {
  const sc = { ...DEFAULT_SCENERY, ...SCENERY[trackId], ...scenery };
  // with a land map: trees where the map has woods (and some in parks, gardens and towns),
  // none in fields, car parks or water; the noise forest only on unmapped land
  const LAND_TREES = { forest: 1, scrub: 0.3, grass: 0.07, urban: 0.06, meadow: 0.04, farmland: 0.004 };
  // (scenery.landTrees overrides per kind, e.g. { scrub: 0.02 } for open dunes)
  const landTrees = land ? LAND_KINDS.map((k) => sc.landTrees?.[k] ?? LAND_TREES[k] ?? 0) : null;
  if (sc.trees <= 0 && !land) return null;
  const rand = rng(Math.round(info.length * 7) + 11);
  const b = info.bounds;
  const REACH = 380; // trees within this distance of the circuit
  const spacing = 9;
  const items = { conifer: [], broadleaf: [], palm: [] };
  const palmShare = sc.palms === true ? 0.8 : sc.palms || 0; // the share of the non-conifers that are palms
  const onStand = (x, z) => stands.some((f) => {
    const a = (x - f.ox) * f.ax + (z - f.oz) * f.az, d = (x - f.ox) * f.dx + (z - f.oz) * f.dz;
    return Math.abs(a) < f.L / 2 + 12 && d > -12 && d < f.depth + 12;
  });
  // the threshold that leaves roughly sc.trees of the land wooded
  const thresh = 0.55 - sc.trees * 1.1;
  for (let x = b.minX - REACH; x < b.maxX + REACH; x += spacing) {
    for (let z = b.minZ - REACH; z < b.maxZ + REACH; z += spacing) {
      const jx = x + (rand() - 0.5) * spacing * 0.9, jz = z + (rand() - 0.5) * spacing * 0.9;
      if (land?.noTrees(jx, jz)) continue;
      const kind = land ? land.kindAt(jx, jz) : -1;
      if (kind >= 0) {
        if (rand() >= landTrees[kind]) continue;
      } else {
        if (sc.trees <= 0) continue;
        const forest = fbm(jx / 260, jz / 260, 3) + 0.25 * noise2(jx / 45, jz / 45);
        const r = rand();
        if (forest < thresh + (r - 0.5) * 0.25) continue;
      }
      const s = field.sample(jx, jz);
      if (s.clear < 14 || s.clear === Infinity && !nearTrack(field, jx, jz, REACH)) continue;
      if (s.clear !== Infinity && s.clear > REACH) continue;
      if (onStand(jx, jz)) continue;
      if (occupied ? occupied(jx, jz) : sc.city && cityBlock(jx, jz, s)) continue;
      // fewer trees near the edge of the reach, so the woods fade rather than stop
      const dist = s.clear === Infinity ? farDist(field, jx, jz) : s.clear;
      if (rand() > smoothstep(REACH, REACH * 0.6, dist)) continue;
      const conifer = rand() < sc.conifer;
      const palm = !conifer && palmShare > 0 && rand() < palmShare;
      let height = conifer ? 15 + rand() * 13 : palm ? 9 + rand() * 7 : 9 + rand() * 9;
      let width = height * (conifer ? 0.75 + rand() * 0.3 : palm ? 0.55 + rand() * 0.2 : 0.8 + rand() * 0.35);
      if (!conifer && !palm && sc.lowTrees) { height *= sc.lowTrees; width = height * (1.2 + rand() * 0.4); } // low, wide-crowned (acacia, mesquite, ghaf)
      (conifer ? items.conifer : palm ? items.palm : items.broadleaf).push({ x: jx, y: s.y - 0.3, z: jz, height, width, yaw: rand() * Math.PI * 2, tint: rand() });
    }
  }

  // mapped tree rows (every ~7 m) and single trees
  if (land) {
    const one = (x, y) => {
      const jz = -y, s = field.sample(x, jz);
      if (s.clear < 6 || onStand(x, jz) || occupied?.(x, jz) || land.waterAt(x, jz) || land.noTrees(x, jz)) return;
      const conifer = rand() < sc.conifer * 0.6, palm = !conifer && palmShare > 0 && rand() < palmShare;
      let height = conifer ? 14 + rand() * 10 : palm ? 9 + rand() * 6 : 9 + rand() * 8;
      let width = height * (conifer ? 0.75 : palm ? 0.6 : 0.9);
      if (!conifer && !palm && sc.lowTrees) { height *= sc.lowTrees; width = height * (1.2 + rand() * 0.4); }
      (conifer ? items.conifer : palm ? items.palm : items.broadleaf).push({ x, y: s.y - 0.3, z: jz, height, width, yaw: rand() * Math.PI * 2, tint: rand() });
    };
    for (const row of land.osm.treeRows ?? []) {
      for (let k = 2; k < row.length; k += 2) {
        const ax = row[k - 2], ay = row[k - 1], bx = row[k], by = row[k + 1];
        const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 7));
        for (let t = 0; t < n; t++) one(ax + ((bx - ax) * t) / n, ay + ((by - ay) * t) / n);
      }
    }
    const t1 = land.osm.trees ?? [];
    for (let k = 0; k + 1 < t1.length; k += 2) one(t1[k], t1[k + 1]);
  }
  return items;
}

/** A real building's footprint cells (cityscape.js): occupied(x, z) as that module's closure says. */
export const OCC = 4;
export function makeOccupied(cells) {
  const okey = (cx, cz) => cx * 100003 + cz;
  return (x, z) => {
    const gx = Math.floor(x / OCC), gz = Math.floor(z / OCC);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (cells.has(okey(gx + dx, gz + dz))) return true;
    return false;
  };
}
