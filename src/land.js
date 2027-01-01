// Real land cover around a circuit: OpenStreetMap areas, roads and coastline
// (def.landOsm, from scripts/fetch-land.mjs) plus hand-traced areas (def.land.areas, from
// src/tracks/land/<id>.js), rasterised on a CELL grid around the circuit.
//
//  - The ground shader (materials.js landBlend) samples one texture of the land's colours,
//    baked per cell on the CPU (bakeColours), so fields, car parks, roads and
//    woods show on the terrain. Nothing is drawn inside the track's corridor (its walls,
//    verges and the pit area), whose run-off comes from src/tracks/land/<id>.js `surfaces`.
//  - Water: lakes, rivers and basins, and the sea (flooded from the coastline). Each body
//    gets one level from its shore heights; the terrain dips under it (TerrainField) and a
//    flat surface is drawn at that level (buildWater).
//  - Trees: woods are wooded, parks and gardens lightly, fields not at all (terrain.js).
//
// Map coordinates: +x east, +y north; world.x = x, world.z = -y.
import * as THREE from 'three/webgpu';
import { texture, uniform, positionWorld, vec2, float, min, clamp, mix, smoothstep, length } from 'three/tsl';
import { VERGE, SKIRT } from './terrain.js';
import { LandLookup, LAND_KINDS, KIND, LAND_NONE, LAND_CELL } from './terrainCore.js';
import { PIT } from './trackPath.js';
import { ANISOTROPY, MOBILE } from './quality.js';

/** Land kinds, lowest priority first (a later kind is drawn over an earlier one). */
export { LAND_KINDS, KIND };
const NONE = LAND_NONE;
const CELL = LAND_CELL; // m per raster cell
const PAD = 900; // raster covers the circuit's bounds plus this much (m)
// the far raster: woods and scrub only, out to FAR_PAD from the circuit's bounds on coarser cells.
// It colours the ground past the near raster (blended in over BAND m at its edge).
const FAR_CELL = 16, FAR_PAD = 2600, BAND = 80, FAR_SEAM = 120; // FAR_SEAM: how far a river or lake carries on past the near raster's edge (m)
/** The sun (main.js lights the day with it): the baked shadows fall away from it. */
export const SUN_DIR = [0.45, 0.8, 0.35];
// baked shadows: how lit (0-255) the ground is in a tree's shadow, in a building's, and at a tree's foot
const LIT = { tree: 125, building: 105, foot: 175 };

// ---- shader side: one colour texture, swapped per track (1x1 transparent = no land) ----
// The land's look is baked per cell on the CPU (bakeColours), so the ground shader only
// samples it: rgb = the land's colour there, a = how much land covers the ground.
const clear = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
clear.needsUpdate = true;
const landOrigin = uniform(new THREE.Vector2(0, 0));
const landSize = uniform(new THREE.Vector2(1, 1));
const landTex = texture(clear, vec2(0.5));
const farTex = texture(clear, vec2(0.5));
const farOrigin = uniform(new THREE.Vector2(0, 0));
const farSize = uniform(new THREE.Vector2(1, 1));
const farOn = uniform(0); // 1 when the track has a far raster
// metres inside a raster's edge (negative outside it) at the shaded point, from its uv
const inside = (uv, size) => min(min(uv.x, uv.x.oneMinus()).mul(size.x), min(uv.y, uv.y.oneMinus()).mul(size.y));
const nearUv = positionWorld.xz.sub(landOrigin).div(landSize);
const farUv = positionWorld.xz.sub(farOrigin).div(farSize);
// the near raster in full inside; over its outer BAND m it gives way to the far one. (Without
// a far raster the near one's clamped edge texels carry on past it: the sea, mostly, but
// also streaks of whatever lies at its edge. The far raster takes the water on itself.)
const nearW = clamp(inside(nearUv, landSize).div(BAND), 0, 1).mul(farOn).add(farOn.oneMinus());
const farW = nearW.oneMinus().mul(farOn);
// the static shadows of trees, stands and buildings baked into the near raster's cells (bakeShade):
// the ground's colour is multiplied by them, in the day (shadeDay), beyond the shadow map's reach
// of the viewed car (shadeAt, set by main.js): near it the shadow map does the job
const white = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
white.needsUpdate = true;
const shadeTex = texture(white, vec2(0.5));
const shadeAt = uniform(new THREE.Vector2(0, 0));
export const shadeDay = uniform(1); // 1 by day, 0 at night
export const SHADOW_HALF = 25; // m: half the sun's shadow box (main.js); the baked shade fades in over 0.7 to 1.15 of it
const shadeAmt = smoothstep(float(SHADOW_HALF * 0.7), float(SHADOW_HALF * 1.15), length(positionWorld.xz.sub(shadeAt))).mul(shadeDay);
/** The factor the ground's colour is multiplied by: 1 where lit (or the shadow map covers). */
export const landShade = mix(float(1), shadeTex.sample(nearUv).r, shadeAmt);
/** Where the shadow map is centred (the viewed car). */
export function setShadeCentre(x, z) {
  shadeAt.value.set(x, z);
}

// where the land is wood (the forest kind): 0..1 per cell, filtered. The ground shader (landBlend) shows
// a forest floor, not just the painted canopy, over it close to the camera (#357). Not built on Low.
const black = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
black.needsUpdate = true;
const woodTex = texture(black, vec2(0.5));
/** How wooded the ground is at the shaded point (0..1; the near raster only). */
export const woodSample = woodTex.sample(nearUv).r;

/** The baked land colour (rgb) and coverage (a) at the shaded point. */
export const landSample = landTex.sample(nearUv).mul(nearW).add(farTex.sample(farUv).mul(farW));

/** Install (or clear, with null) a track's land texture. */
export function setLandMaps(land) {
  landTex.value = land ? land.texture : clear;
  landOrigin.value.set(land ? land.x0 : 0, land ? land.z0 : 0);
  landSize.value.set(land ? land.nx * CELL : 1, land ? land.nz * CELL : 1);
  const far = land?.far;
  farTex.value = far ? far.texture : clear;
  farOrigin.value.set(far ? far.x0 : 0, far ? far.z0 : 0);
  farSize.value.set(far ? far.nx * FAR_CELL : 1, far ? far.nz * FAR_CELL : 1);
  farOn.value = far ? 1 : 0;
  shadeTex.value = land?.shade ?? white;
  woodTex.value = land?.wood ?? black;
}

// ---- CPU side ----

const pairs = (flat, from = 0) => {
  const out = [];
  for (let k = from; k + 1 < flat.length; k += 2) out.push([flat[k], flat[k + 1]]);
  return out;
};
/** An OSM area's rings: outer first, then holes, separated by nulls in the flat list. */
const ringsOf = (a) => {
  const rings = [[]];
  for (let k = 1; k < a.length; ) {
    if (a[k] == null) { rings.push([]); k++; continue; } // null (or an empty slot)
    rings[rings.length - 1].push([a[k], a[k + 1]]);
    k += 2;
  }
  return rings.filter((r) => r.length >= 3);
};

export class LandMap extends LandLookup {
  /**
   * P: TrackPath; def: the track definition; field: TerrainField (for shore heights; its
   * own water dip is switched on once the levels are known).
   */
  constructor(P, def, field) {
    super();
    const osm = def.landOsm ?? {};
    const b = P.bounds();
    this.x0 = b.minX - PAD;
    this.z0 = b.minZ - PAD;
    this.nx = Math.ceil((b.maxX - b.minX + 2 * PAD) / CELL);
    this.nz = Math.ceil((b.maxZ - b.minZ + 2 * PAD) / CELL);
    this.cls = new Uint8Array(this.nx * this.nz).fill(NONE);
    this.osm = osm;

    // areas by kind priority: OpenStreetMap first, then the hand-traced ones over them
    const byKind = (list) => [...list].sort((a, c) => KIND[a.kind] - KIND[c.kind]);
    const osmAreas = (osm.areas ?? []).map((a) => ({ kind: a[0], pts: ringsOf(a) })).filter((a) => a.kind in KIND);
    const hand = (def.land?.areas ?? []).filter((a) => a.kind in KIND);
    // hand areas with noTrees: no trees inside at all (also mapped single trees and rows);
    // such an area may leave out `kind` to only clear trees
    this.treeless = new Uint8Array(this.nx * this.nz);
    for (const a of def.land?.areas ?? []) if (a.noTrees) this.fillPoly(a.pts, 1, this.treeless);
    for (const a of byKind(osmAreas)) {
      if (a.kind === 'water') continue; // after the roads, so bridges don't cut rivers
      this.fillPoly(a.pts, KIND[a.kind]);
    }
    for (const r of osm.roads ?? []) this.stampLine(pairs(r, 1), r[0] / 2, KIND.asphalt);
    for (const a of osmAreas) if (a.kind === 'water') this.fillPoly(a.pts, KIND.water);
    this.sea = this.floodSea(osm.coast ?? []);
    for (const a of byKind(hand.filter((a) => !a.over))) this.fillPoly(a.pts, KIND[a.kind]);
    this.clearCorridor(P);
    // hand areas marked `over` are drawn into the corridor too (an infield car park or link
    // road between two parts of the circuit): looks only, the run-off still drives as set
    for (const a of byKind(hand.filter((a) => a.over))) this.fillPoly(a.pts, KIND[a.kind]);
    this.waterBodies(field);
    this.texture = this.bakeColours(def.surfaces?.gravel, def.scenery?.landColors);
    this.wood = MOBILE ? null : this.bakeWood();
    // the woods and scrub past it: the near file's own (forest and scrub areas stand in the far
    // raster too, for those reaching out) and osm/<id>-far.js's (osm.far)
    this.far = osm.far ? new FarMap(P, this, [...osmAreas, ...(osm.far.areas ?? []).map((a) => ({ kind: a[0], pts: ringsOf(a) }))], hand, def.scenery?.landColors) : null;
  }

  /** The kind for trees at a world point: kindAt, or past the near raster the far one's woods (or -1). */
  treeKindAt(x, z) {
    const k = this.idx(x, z);
    if (k >= 0) return this.cls[k] === NONE ? -1 : this.cls[k];
    return this.far ? this.far.kindAt(x, z) : -1;
  }

  /**
   * Even-odd scanline fill of a map-coordinate polygon (into `cls`, or another grid): one
   * ring [[x, y], ...], or several [[[x, y], ...], ...] (an outer ring and its holes).
   */
  fillPoly(pts, v, cls = this.cls) {
    fillRings(this, CELL, pts, v, cls);
  }

  /** Thick polyline (map coordinates), half-width r. */
  stampLine(pts, r, v) {
    const { nx, nz, x0, z0, cls } = this;
    for (let k = 1; k < pts.length; k++) {
      const ax = pts[k - 1][0], az = -pts[k - 1][1], bx = pts[k][0], bz = -pts[k][1];
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + r - x0) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - r - z0) / CELL)), j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz) + r - z0) / CELL));
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = x0 + (i + 0.5) * CELL, z = z0 + (j + 0.5) * CELL;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
          if (Math.hypot(x - ax - dx * t, z - az - dz * t) <= r) cls[j * nx + i] = v;
        }
      }
    }
  }

  /**
   * The sea: coastlines (land on the left, water on the right) wall off the raster; flood
   * from just right of each coastline. If the flood also reaches a cell just left of one
   * (a gap in the coastline), the result is unreliable and the sea is left out.
   */
  floodSea(coast) {
    if (!coast.length) return null;
    const { nx, nz, x0, z0 } = this;
    const wall = new Uint8Array(nx * nz), seeds = [], lands = [];
    for (const flat of coast) {
      const pts = pairs(flat);
      for (let k = 1; k < pts.length; k++) {
        const [ax, ay] = pts[k - 1], [bx, by] = pts[k];
        const len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(len / (CELL * 0.5)));
        for (let s = 0; s <= n; s++) {
          const k2 = this.idx(ax + ((bx - ax) * s) / n, -(ay + ((by - ay) * s) / n));
          if (k2 >= 0) wall[k2] = 1;
        }
        // right of the direction of travel (map coords): (dy, -dx)
        const mx = (ax + bx) / 2, my = (ay + by) / 2, ux = (by - ay) / (len || 1), uy = -(bx - ax) / (len || 1);
        for (const [list, sgn] of [[seeds, 1], [lands, -1]]) {
          const k2 = this.idx(mx + ux * sgn * CELL * 1.6, -(my + uy * sgn * CELL * 1.6));
          if (k2 >= 0) list.push(k2);
        }
      }
    }
    const sea = new Uint8Array(nx * nz), stack = [];
    for (const s of seeds) if (!wall[s] && !sea[s]) { sea[s] = 1; stack.push(s); }
    while (stack.length) {
      const k = stack.pop(), i = k % nx, j = (k / nx) | 0;
      for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < nz - 1 ? k + nx : -1]) {
        if (n >= 0 && !wall[n] && !sea[n]) { sea[n] = 1; stack.push(n); }
      }
    }
    let leaks = 0;
    for (const l of lands) if (sea[l] && !wall[l]) leaks++;
    if (leaks > lands.length * 0.05) {
      console.warn(`land: coastline doesn't close (${leaks} leaks); sea left out`);
      return null;
    }
    for (let k = 0; k < sea.length; k++) if (sea[k] || (wall[k] && this.neighbourSea(sea, k))) this.cls[k] = KIND.water;
    return sea;
  }

  neighbourSea(sea, k) {
    const nx = this.nx;
    return sea[k - 1] || sea[k + 1] || sea[k - nx] || sea[k + nx];
  }

  /** Nothing inside the track's barriers and verges, the pit lane and garages. */
  clearCorridor(P) {
    const stamp = (x, z, r) => {
      const { nx, nz, x0, z0, cls } = this;
      const i0 = Math.max(0, Math.floor((x - r - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((x + r - x0) / CELL));
      const j0 = Math.max(0, Math.floor((z - r - z0) / CELL)), j1 = Math.min(nz - 1, Math.floor((z + r - z0) / CELL));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          if (Math.hypot(x0 + (i + 0.5) * CELL - x, z0 + (j + 0.5) * CELL - z) <= r) cls[j * nx + i] = NONE;
        }
      }
    };
    for (let i = 0; i < P.N; i += 2) {
      // each side out to its own barrier
      for (const s of [1, -1]) {
        const w = s > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i];
        for (let d = 0; d <= w + VERGE + 1; d += CELL) stamp(P.px[i] + P.leftX(i) * s * d, P.pz[i] + P.leftZ(i) * s * d, CELL * 0.8);
      }
    }
    const pit = P.pit;
    if (pit) for (let j = 0; j < pit.N; j += 2) stamp(pit.px[j], pit.pz[j], pit.outerHw(j) + PIT.wallClear + 22);
  }

  /** Connected bodies of water, each with a level from its shore heights. */
  waterBodies(field) {
    const { nx, nz, x0, z0, cls } = this;
    this.body = new Int32Array(nx * nz).fill(-1);
    this.levels = [];
    this.bodies = [];
    const W = KIND.water;
    for (let s = 0; s < cls.length; s++) {
      if (cls[s] !== W || this.body[s] >= 0) continue;
      const id = this.levels.length, cells = [s], shore = [];
      this.body[s] = id;
      for (let q = 0; q < cells.length; q++) {
        const k = cells[q], i = k % nx, j = (k / nx) | 0;
        for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < nz - 1 ? k + nx : -1]) {
          if (n < 0) continue;
          if (cls[n] === W) {
            if (this.body[n] < 0) { this.body[n] = id; cells.push(n); }
          } else shore.push(n);
        }
      }
      // level: low on the shore (ground slopes down to the water), sampled sparsely
      const step = Math.max(1, Math.floor(shore.length / 300));
      const ys = [];
      for (let q = 0; q < shore.length; q += step) {
        const k = shore[q];
        ys.push(field.sample(x0 + ((k % nx) + 0.5) * CELL, z0 + (((k / nx) | 0) + 0.5) * CELL).y);
      }
      ys.sort((a, c) => a - c);
      const level = (ys.length ? ys[Math.floor(ys.length * 0.15)] : 0) - 0.5;
      this.levels.push(level);
      this.bodies.push(cells);
    }
    this.keepUnderRoad(field.P);
  }

  /**
   * Keep each body's level QUAY below the lowest road it borders (track or pit lane). The
   * shore heights can sit well above a road that dips down to the water (Monaco's harbour
   * front: the shore is level with the start straight, the pool section 7 m lower), and
   * water above the road shows over the barriers as a floating sheet.
   */
  keepUnderRoad(P) {
    const QUAY = 1;
    const cap = new Float64Array(this.levels.length).fill(Infinity);
    const near = (x, z, r, y) => {
      for (let d = -r; d <= r; d += CELL / 2) {
        for (let e = -r; e <= r; e += CELL / 2) {
          const k = this.idx(x + d, z + e);
          const b = k < 0 ? -1 : this.body[k];
          if (b >= 0 && y < cap[b]) cap[b] = y;
        }
      }
    };
    for (let i = 0; i < P.N; i += 2) {
      const low = P.py[i] - Math.abs(P.bank[i]) * P.bankEdgeI[i];
      // each side out past its barrier, verge and skirt: where the ground meets the water
      for (const s of [1, -1]) {
        const w = (s > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i]) + VERGE + SKIRT + CELL * 2;
        for (let d = 0; d <= w; d += CELL / 2) near(P.px[i] + P.leftX(i) * s * d, P.pz[i] + P.leftZ(i) * s * d, 0, low);
      }
    }
    const pit = P.pit;
    if (pit) for (let j = 0; j < pit.N; j += 2) near(pit.px[j], pit.pz[j], pit.outerHw(j) + PIT.wallClear + 22 + CELL * 2, pit.py[j]);
    this.levels = this.levels.map((l, b) => Math.min(l, cap[b] - QUAY));
  }

  /**
   * Bake each cell's look into an sRGB texture: woods as a canopy of crowns, fields as a
   * patchwork of ~70 m crops, towns as a mottle of roofs, paving and gardens, car parks and
   * roads as tarmac (fine grain is added in the shader).
   */
  bakeColours(gravelHex, overrides = {}) {
    const { nx, nz, cls, x0, z0 } = this;
    const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
    const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const scale = (a, f) => [a[0] * f, a[1] * f, a[2] * f];
    const C = Object.fromEntries(Object.entries({
      urban: 0x86827a, urbanGreen: 0x5f6f45, meadow: 0x617c37, meadow2: 0x7b8545, grass: 0x4c7e30, grass2: 0x5b8d39,
      scrub: 0x5a693a, scrubDark: 0x34452a, canopy: 0x3d5e2c, canopy2: 0x4c6d33, canopyGap: 0x22331b,
      gravel: gravelHex ?? 0xa39b8b, // the circuit's own gravel colour
      sand: 0xd6c29a, sand2: 0xe4d4ae, concrete: 0x9b9891, asphalt: 0x3b3c40, asphalt2: 0x46474b, water: 0x22363a,
      ...overrides, // scenery.landColors: a circuit's own shades (e.g. pale dune scrub)
    }).map(([k, v]) => [k, hex(v)]));
    const CROPS = [0x6f8a38, 0x86913f, 0x9b9a52, 0xb9a46c, 0xa8945c, 0x7d6243, 0x5f7d33].map(hex);
    const data = new Uint8Array(nx * nz * 4);
    for (let j = 0; j < nz; j++) {
      const z = z0 + (j + 0.5) * CELL;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i, c = cls[k];
        if (c === NONE) continue;
        const x = x0 + (i + 0.5) * CELL;
        const n1 = vnoise(x / 60, z / 60), n2 = vnoise(x / 9 + 17, z / 9 - 3), n3 = vnoise(x / 4.5 - 7, z / 4.5 + 5);
        let col;
        switch (LAND_KINDS[c]) {
          // (a calmer mottle: the 9 m and 4.5 m noise at full strength read as clouds from above, and the paving detail in the ground shader, materials.js landBlend, adds the fine structure)
          case 'urban': col = mixc(mixc(C.urban, C.urbanGreen, Math.min(1, Math.max(0, (n2 - 0.58) * 4)) * 0.6), scale(C.urban, 1.06), n3 * 0.5); break;
          case 'farmland': {
            // warped ~70 m fields, one crop each, with faint rows
            const wx = x + (vnoise(x / 250, z / 250) - 0.5) * 80, wz = z + (vnoise(x / 250 + 9, z / 250 + 4) - 0.5) * 80;
            const fid = hashc(Math.floor(wx / 70), Math.floor(wz / 70));
            col = CROPS[Math.floor(fid * CROPS.length)];
            col = mixc(col, scale(col, 0.88), (Math.sin((fid > 0.5 ? wx : wz) * 2.4) * 0.5 + 0.5) * 0.6);
            break;
          }
          case 'meadow': col = mixc(C.meadow, C.meadow2, n1); break;
          case 'grass': col = mixc(C.grass, C.grass2, n1); break;
          case 'scrub': col = mixc(C.scrub, C.scrubDark, Math.min(1, Math.max(0, (n2 - 0.35) * 2.5)) * 0.8); break;
          case 'forest': col = n3 < 0.3 ? C.canopyGap : mixc(C.canopy, C.canopy2, n1 * 0.6 + n3 * 0.4); break;
          case 'sand': col = mixc(C.sand, C.sand2, n1); break;
          case 'gravel': col = mixc(C.gravel, scale(C.gravel, 1.1), n2); break;
          case 'concrete': col = mixc(C.concrete, scale(C.concrete, 1.08), n2); break;
          case 'asphalt': col = mixc(C.asphalt, C.asphalt2, n1 * 0.6 + n2 * 0.4); break;
          default: col = C.water;
        }
        data[k * 4] = Math.min(255, col[0]);
        data[k * 4 + 1] = Math.min(255, col[1]);
        data[k * 4 + 2] = Math.min(255, col[2]);
        data[k * 4 + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.SRGBColorSpace;
    // mipmapped and anisotropic: from the cockpit the land is seen at a grazing angle,
    // where an unfiltered 4 m raster shimmers (field edges, roads) as the car moves
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = ANISOTROPY;
    tex.needsUpdate = true;
    return tex;
  }

  /** The wood mask: 255 on the forest kind's cells (filtered and mipmapped, so its edges are soft). */
  bakeWood() {
    const { nx, nz, cls } = this;
    const data = new Uint8Array(nx * nz);
    let any = false;
    for (let k = 0; k < data.length; k++) if (cls[k] !== NONE && LAND_KINDS[cls[k]] === 'forest') { data[k] = 255; any = true; }
    if (!any) return null;
    const tex = new THREE.DataTexture(data, nx, nz, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Bake the static shadows of the trees, stands and buildings into a texture on the near raster's
   * cells (R: 255 lit .. darker in shadow), which the ground shader multiplies its colour by
   * (landShade): the shadow map only reaches 40 m round the car, so out of it the trees
   * and stands would stand in unshadowed sunlight. By the sun (SUN_DIR): a tree casts a
   * cone or a crown-sized blob away from it, a building or stand its footprint swept along it.
   * trees: { conifer, broadleaf, palm } lists of { x, z, height, width }; buildings:
   * [{ pts: [[x, z]...], h }]; stands: [{ ox, oz, ax, az, dx, dz, L, depth }]. Coarse (4 m cells,
   * filtered), but free at run time.
   */
  bakeShade({ trees = {}, buildings = [], stands = [], sun = SUN_DIR }) {
    const { nx, nz, x0, z0 } = this;
    const lit = new Uint8Array(nx * nz).fill(255);
    const lowest = Math.max(sun[1], 0.4 * Math.hypot(sun[0], sun[2])); // a low sun's shadows are capped at 2.5 m per m of height
    const sx = -sun[0] / lowest, sz = -sun[2] / lowest; // shadow offset per m of height (world x, z)
    // a capsule from a to b (world), radius r0 to r1, at most `val` lit: soft over a cell
    const capsule = (ax, az, bx, bz, r0, r1, val) => {
      const r = Math.max(r0, r1) + CELL;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + r - x0) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - r - z0) / CELL)), j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz) + r - z0) / CELL));
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = x0 + (i + 0.5) * CELL, z = z0 + (j + 0.5) * CELL;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
          const rad = r0 + (r1 - r0) * t;
          const cov = Math.min(1, Math.max(0, (rad - Math.hypot(x - ax - dx * t, z - az - dz * t)) / CELL + 0.5));
          if (cov > 0) lit[j * nx + i] = Math.min(lit[j * nx + i], Math.round(255 - cov * (255 - val)));
        }
      }
    };
    for (const kind of ['conifer', 'broadleaf', 'palm']) {
      for (const t of trees[kind] ?? []) {
        if (this.idx(t.x, t.z) < 0) continue;
        capsule(t.x, t.z, t.x, t.z, t.width * 0.3, t.width * 0.3, LIT.foot);
        const L = Math.min(t.height * 0.9, 40);
        if (kind === 'conifer') capsule(t.x, t.z, t.x + sx * L, t.z + sz * L, t.width * 0.42, t.width * 0.05, LIT.tree);
        else capsule(t.x + sx * L * 0.4, t.z + sz * L * 0.4, t.x + sx * L * 0.95, t.z + sz * L * 0.95, t.width * 0.45, t.width * 0.45, LIT.tree);
      }
    }
    // a polygon (world [x, z] points) swept along the sun's shadow by h metres of height
    const sweep = (pts, h) => {
      const L = Math.min(h, 120), ox = sx * L, oy = -sz * L; // (map y = -z)
      const map = pts.map(([x, z]) => [x, -z]);
      fillRings(this, CELL, map, LIT.building, lit);
      for (let k = 0; k < map.length; k++) {
        const a = map[k], b = map[(k + 1) % map.length];
        fillRings(this, CELL, [a, b, [b[0] + ox, b[1] + oy], [a[0] + ox, a[1] + oy]], LIT.building, lit);
      }
    };
    for (const b of buildings) if (b.h > 2.5) sweep(b.pts, b.h);
    for (const f of stands) {
      const H = f.depth * 0.5 + 4.4, hl = f.L / 2;
      sweep([[f.ox - f.ax * hl, f.oz - f.az * hl], [f.ox + f.ax * hl, f.oz + f.az * hl], [f.ox + f.ax * hl + f.dx * f.depth, f.oz + f.az * hl + f.dz * f.depth], [f.ox - f.ax * hl + f.dx * f.depth, f.oz - f.az * hl + f.dz * f.depth]], H);
    }
    const tex = new THREE.DataTexture(lit, nx, nz, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = ANISOTROPY;
    tex.needsUpdate = true;
    this.shade?.dispose();
    this.shade = tex;
  }

  dispose() {
    this.texture.dispose();
    this.wood?.dispose();
    this.shade?.dispose();
    this.far?.dispose();
  }
}

/**
 * Even-odd scanline fill of a map-coordinate polygon into `arr`, a grid { nx, nz, x0, z0 } of
 * `cell` m: one ring [[x, y], ...], or several [[[x, y], ...], ...] (an outer ring and its holes).
 */
function fillRings({ nx, nz, x0, z0 }, cell, pts, v, arr) {
  const rings = Array.isArray(pts[0]?.[0]) ? pts : [pts];
  if (rings[0].length < 3) return;
  let zmin = Infinity, zmax = -Infinity;
  for (const r of rings) for (const [, y] of r) { zmin = Math.min(zmin, -y); zmax = Math.max(zmax, -y); }
  const j0 = Math.max(0, Math.floor((zmin - z0) / cell)), j1 = Math.min(nz - 1, Math.ceil((zmax - z0) / cell));
  const xs = [];
  for (let j = j0; j <= j1; j++) {
    const z = z0 + (j + 0.5) * cell;
    xs.length = 0;
    for (const r of rings) {
      for (let k = 0, m = r.length - 1; k < r.length; m = k++) {
        const za = -r[k][1], zb = -r[m][1];
        if ((za > z) !== (zb > z)) xs.push(r[k][0] + ((z - za) / (zb - za)) * (r[m][0] - r[k][0]));
      }
    }
    xs.sort((a, c) => a - c);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.round((xs[k] - x0) / cell)), i1 = Math.min(nx - 1, Math.round((xs[k + 1] - x0) / cell) - 1);
      for (let i = i0; i <= i1; i++) arr[j * nx + i] = v;
    }
  }
}

/**
 * The woods and scrub far out (out to FAR_PAD m past the circuit's bounds) on a coarse raster:
 * their canopy colour for the ground shader (the near raster takes over inside its own edge),
 * and where the stand-in trees go (terrain.js buildStandIns). Everything else is plain ground.
 */
class FarMap {
  constructor(P, near, areas, hand, overrides = {}) {
    const b = P.bounds();
    this.x0 = b.minX - FAR_PAD;
    this.z0 = b.minZ - FAR_PAD;
    this.nx = Math.ceil((b.maxX - b.minX + 2 * FAR_PAD) / FAR_CELL);
    this.nz = Math.ceil((b.maxZ - b.minZ + 2 * FAR_PAD) / FAR_CELL);
    this.cls = new Uint8Array(this.nx * this.nz).fill(NONE);
    // the sea running off the edge of the near raster carries on: a far cell beyond that edge takes the water of the edge cell it lines up
    // with (as the near raster's clamped texels did). A river or lake does so only for SEAM m past the edge (it runs on in a ribbon, not
    // as a block out to FAR_PAD: its real course is the water areas painted below, #345)
    const nearX1 = near.x0 + near.nx * CELL, nearZ1 = near.z0 + near.nz * CELL;
    for (let j = 0; j < this.nz; j++) {
      const z = this.z0 + (j + 0.5) * FAR_CELL;
      for (let i = 0; i < this.nx; i++) {
        const x = this.x0 + (i + 0.5) * FAR_CELL;
        const ni = Math.min(near.nx - 1, Math.max(0, Math.floor((x - near.x0) / CELL))), nj = Math.min(near.nz - 1, Math.max(0, Math.floor((z - near.z0) / CELL)));
        const k = nj * near.nx + ni;
        if (near.cls[k] !== KIND.water) continue;
        const out = Math.hypot(Math.max(0, near.x0 - x, x - nearX1), Math.max(0, near.z0 - z, z - nearZ1));
        if (near.sea?.[k] || out <= FAR_SEAM) this.cls[j * this.nx + i] = KIND.water;
      }
    }
    const woods = [...areas, ...hand.map((a) => ({ kind: a.kind, pts: a.pts }))].filter((a) => a.kind === 'forest' || a.kind === 'scrub');
    // scrub first, so a wood over it wins
    for (const kind of ['scrub', 'forest']) for (const a of woods) if (a.kind === kind) fillRings(this, FAR_CELL, a.pts, KIND[kind], this.cls);
    // the real water out there (the near file's rivers and lakes that reach past its raster, whole, and the far file's own), over the woods
    for (const a of areas) if (a.kind === 'water') fillRings(this, FAR_CELL, a.pts, KIND.water, this.cls);
    this.texture = this.bake(overrides);
  }

  kindAt(x, z) {
    const i = Math.floor((x - this.x0) / FAR_CELL), j = Math.floor((z - this.z0) / FAR_CELL);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    const c = this.cls[j * this.nx + i];
    return c === NONE ? -1 : c;
  }

  /** Canopy colour per cell (as LandMap.bakeColours', a little darker for the distance). */
  bake(overrides) {
    const { nx, nz, cls, x0, z0 } = this;
    const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
    const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const C = Object.fromEntries(Object.entries({ scrub: 0x5a693a, scrubDark: 0x34452a, canopy: 0x3d5e2c, canopy2: 0x4c6d33, canopyGap: 0x22331b, water: 0x22363a, ...overrides })
      .filter(([k]) => ['scrub', 'scrubDark', 'canopy', 'canopy2', 'canopyGap', 'water'].includes(k)).map(([k, v]) => [k, hex(v)]));
    const data = new Uint8Array(nx * nz * 4);
    for (let j = 0; j < nz; j++) {
      const z = z0 + (j + 0.5) * FAR_CELL;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i, c = cls[k];
        if (c === NONE) continue;
        const x = x0 + (i + 0.5) * FAR_CELL;
        const n1 = vnoise(x / 120, z / 120), n2 = vnoise(x / 28 + 17, z / 28 - 3);
        // (the outer rim keeps only the water: a wood there would be clamped out as stripes)
        if (c !== KIND.water && (i < 2 || j < 2 || i >= nx - 2 || j >= nz - 2)) continue;
        const col = c === KIND.water ? C.water : c === KIND.forest
          ? mixc(mixc(C.canopy, C.canopy2, n1 * 0.6 + n2 * 0.4), C.canopyGap, Math.max(0, 0.45 - n2) * 0.9)
          : mixc(C.scrub, C.scrubDark, Math.min(1, Math.max(0, (n2 - 0.35) * 2.5)) * 0.8);
        for (let q = 0; q < 3; q++) data[k * 4 + q] = Math.min(255, col[q] * (c === KIND.water ? 1 : 0.94));
        data[k * 4 + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = ANISOTROPY;
    tex.needsUpdate = true;
    return tex;
  }

  dispose() {
    this.texture.dispose();
  }
}

function hashc(x, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in [0, 1]. */
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hashc(xi, zi), b = hashc(xi + 1, zi), c = hashc(xi, zi + 1), d = hashc(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * Flat water surfaces, one mesh per body at its level: the body's cells merged into
 * runs along each raster row, reaching a little past the shore (the terrain, sloping
 * up out of the water, hides the stepped edge).
 */
export function buildWater(land, material, group) {
  const { nx, x0, z0 } = land;
  land.bodies.forEach((cells, id) => {
    const y = land.levels[id];
    const rows = new Map();
    for (const k of cells) {
      const j = (k / nx) | 0;
      if (!rows.has(j)) rows.set(j, []);
      rows.get(j).push(k % nx);
    }
    const pos = [], idx = [];
    for (const [j, list] of rows) {
      list.sort((a, c) => a - c);
      for (let s = 0; s < list.length; ) {
        let e = s;
        while (e + 1 < list.length && list[e + 1] === list[e] + 1) e++;
        const xa = x0 + list[s] * CELL - CELL, xb = x0 + (list[e] + 1) * CELL + CELL;
        const za = z0 + j * CELL - CELL * 0.5, zb = z0 + (j + 1) * CELL + CELL * 0.5;
        const v = pos.length / 3;
        pos.push(xa, y, za, xb, y, za, xb, y, zb, xa, y, zb);
        idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
        s = e + 1;
      }
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  });
}
