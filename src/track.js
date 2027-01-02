// Builds the 3D circuit (terrain, road, kerbs, walls, start gantry, grid) for any track
// definition, using the centreline maths in trackPath.js. Everything follows the
// track's height profile (TrackPath.py); the road is level across its width.
import { sunFor } from './sun.js';
import * as THREE from 'three/webgpu';
import { VOL, airGlow } from './beams.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxGeometry, ribbonGeometry, drapedPlane, poseFrame, ribbonQuadHeight } from './geometry.js';
import { mergeStatic, freezeStatic } from './staticScene.js';
import {
  asphaltMaterial, kerbMaterial, grassMaterial, checkerMaterial, simpleMaterial, wallMaterial, layered,
  gravelMaterial, sausageMaterial, pavedMaterial, runoffMaterial, waterMaterial, fineGrain,
} from './materials.js';
import { buildGarageFronts, buildLimitNumerals } from './pitBoxes.js';
import { buildBarriers, slopeNormal } from './barriers.js';
import { buildGrandstands } from './grandstands.js';
import { color, float, uv, mix, step, abs, fract, positionWorld, mx_noise_float, mx_fractal_noise_float } from 'three/tsl';
import { TrackPath, KERB_WIDTH, PIT, SAUSAGE, GRID_SLOTS, angleDiff } from './trackPath.js';
import { buildFloodMask, applyFloodMask, buildFloodlights, buildLedStrips } from './night.js';
import { planRetainingWalls } from './retainingPlan.js';
import { buildCityscape, buildCityWalls, buildRetainingWalls, buildTunnels, buildIslands, Builder, cityFacadeMaterial, hex } from './cityscape.js';
import { pitBuildingSpec } from './pitBuilding.js';
import { garageOpenings, buildGarageInteriors, buildPitStands, buildExitLight, finishPitLamps, finishPitSolids, DOOR_H } from './pitInterior.js';
import { buildLandmarks } from './landmarks.js';
import { LandMap, buildWater } from './land.js';
import { nextFrame } from './loading.js';
import { TerrainField, terrainGeometry, terrainGeometryFrom, buildTrees, plantTrees, buildStandIns, buildCity, TERRAIN_DROP, VERGE, SKIRT } from './terrain.js';
import { placeTrees, terrainData } from './terrainCore.js';
import { TerrainJobs } from './terrainJobs.js';
import { racingLine } from './ai.js';
import { planFurniture, POST_EVERY } from './furniturePlan.js';
import { wearData } from './trackWear.js';
import { buildFurniture } from './furniture.js';
import { BoardField } from './boards.js';
import { MOBILE } from './quality.js';

// Night look for scenery.illuminated circuits: towers every `spacing` m, the dark beyond
// the floodlights only `floor` deep and reached over `falloff` m, stronger point lights,
// and purple/blue LED strips along the wall tops.
const ILLUMINATED = {
  spacing: 34, floor: 0.12, falloff: 240, strength: 900,
  led: [0x9b3cff, 0x3c64ff],
};

// Heights of the flat layers: the asphalt over the road's own height (roadY), the pit lane
// over the lane's, and the painted markings (start line, grid slots, pit boxes, speed-limit
// lines) over whichever of those they're painted on, following its camber (#126)
const ROAD_TOP = 0.02, LANE_TOP = 0.025, PAINT_LIFT = 0.01;
const MAST_CLEAR = 4; // m trackside furniture keeps from a floodlight mast (not just its 0.55 m: a board just behind one is hidden from the cars)
const VERGE_UNDER = 0.03; // the main verges' grass sits this far under the road's own height, so it never shows through the asphalt it runs under (#146)

/**
 * Pit lane surface. uv.x = metres along the lane, uv.y = metres across from the lane
 * centre towards the garages. Yellow pit-box dividers in front of each garage. (The white
 * line on the track side and the one between the fast and the working lane are decals, Track.laneLines.)
 * Drawn on top where the lane overlaps the track at the merges.
 */
function pitLaneMaterial(garageStart, pitch, garages) {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const grain = fineGrain(p);
  const patches = mx_fractal_noise_float(p.mul(0.08), 3).mul(0.5).add(0.5);
  const tarmac = mix(color(0x2c2d30), color(0x3d3e42), grain.mul(0.6).add(patches.mul(0.4)));
  const across = uv().y, along = uv().x;
  const working = step(PIT.hw + 0.1, across); // working lane in front of the garages
  let c = mix(tarmac, color(0x55565a).add(grain.mul(0.05)), working);
  if (garages > 0) {
    const t = along.sub(garageStart).div(pitch);
    const inBoxes = step(0, t).mul(step(t, garages)).mul(working);
    const divider = step(abs(fract(t.add(0.5)).sub(0.5)), 0.12 / pitch);
    c = mix(c, color(0xf2c200), divider.mul(inBoxes));
  }
  m.colorNode = c;
  m.roughnessNode = float(0.85).sub(grain.mul(0.08));
  m.metalnessNode = float(0.0);
  return layered(m, 2);
}

export class Track {
  /** Build the whole circuit at once (Track.create builds it in steps, for a loading bar). */
  constructor(def, { deferred = false } = {}) {
    this.def = def;
    if (!deferred) for (const _ of this.steps()); // eslint-disable-line no-unused-vars
  }

  /**
   * Build a circuit without freezing the page: between steps it waits for the browser to
   * paint, and reports onProgress(fraction 0..1, what it is doing).
   */
  static async create(def, onProgress = () => {}) {
    onProgress(0, 'Loading map data');
    // the circuit's surroundings, (street circuits) its city and its landmarks, fetched together
    const [osm, city, landmarks] = await Promise.all([def.loadLandOsm?.(), def.loadCity?.(), def.loadLandmarks?.()]);
    if (osm) def = { ...def, landOsm: osm.default };
    if (city) def = { ...def, city: city.default };
    if (landmarks) def = { ...def, landmarks: landmarks.default };
    const t = new Track(def, { deferred: true });
    t.jobs = TerrainJobs.create(); // (null: everything on the main thread, as in the sync constructor)
    t.timings = []; // ms spent in each step (handy when a circuit loads slowly)
    let prev = null, t0 = performance.now();
    try {
      for (const [f, label, wait] of t.steps()) {
        const now = performance.now();
        if (prev) t.timings.push([prev, Math.round(now - t0)]);
        prev = label;
        onProgress(f, label);
        await nextFrame();
        t0 = performance.now();
        // a step that has work running in the workers waits for it here (the loading bar still moves)
        if (wait) await wait();
      }
    } catch (e) {
      t.jobs?.dispose();
      throw e;
    }
    t.jobs?.dispose();
    t.jobs = null;
    t.timings.push([prev, Math.round(performance.now() - t0)]);
    onProgress(1, 'Done');
    return t;
  }

  /** The build, as a generator of [progress, label] between its stages. */
  *steps() {
    yield [0, 'Laying out the circuit'];
    this.path = new TrackPath(this.def);
    this.group = new THREE.Group();
    yield* this.build();
    this.tvCams = this.placeTvCams();
  }

  *build() {
    const P = this.path;
    const g = this.group;

    yield [0.12, 'Preparing the ground'];
    // ground: a terrain heightfield following the track's height, and flat grass verges
    // at road level out past the walls (the terrain drops just below them)
    // (scenery.forestFloor: litter, moss and soil on the land raster's wooded cells, #357)
    // (scenery.paved: no sand or grass anywhere, painted asphalt run-off and paved ground)
    const sc = this.def.scenery ?? {};
    const grass = sc.paved
      ? pavedMaterial({ paint: sc.paint })
      : grassMaterial(sc.ground ?? (sc.desert ? 'desert' : sc.dunes ? 'dunes' : sc.cityGround ?? sc.city ? 'city' : 'grass'), !!sc.forestFloor);
    this.field = new TerrainField(P);
    yield [0.18, 'Mapping the land around it'];
    // real land cover (src/land.js): the terrain dips under its water, so before the mesh
    const def = this.def;
    this.land = def.landOsm || def.land?.areas ? new LandMap(P, def, this.field) : null;
    this.field.land = this.land;
    yield [0.32, 'Shaping the terrain'];
    // the terrain's height grid (the biggest step of a big circuit) is computed in a worker,
    // while the rest of the build goes on; it's joined at 'Finishing touches'. Without workers:
    // computed here, the same code.
    const jobs = this.jobs;
    const lost = (job, fallback) => job.catch((e) => {
      if (e.message === 'cancelled') return null;
      console.warn('terrain worker failed, building on the main thread', e);
      return fallback();
    });
    const ground = new THREE.Mesh(jobs ? new THREE.BufferGeometry() : terrainGeometry(this.field), grass);
    const groundDone = jobs ? lost(jobs.ground(this.field), () => terrainData(this.field, P.bounds())).then((d) => {
      if (!d) return;
      ground.geometry.dispose();
      ground.geometry = terrainGeometryFrom(d);
    }) : null;
    ground.receiveShadow = true;
    g.add(ground);
    for (const geo of this.vergeGeometries()) g.add(this.mesh(geo, grass));
    if (this.land?.bodies.length) buildWater(this.land, waterMaterial(), g);

    yield [0.45, 'Laying the asphalt'];
    // asphalt: uv.x = metres along, uv.y = 0 (right edge) .. 1 (left edge)
    // Flat layers sit a few cm apart, ordered grass < road < kerbs / pit lane < paint
    // (layered: polygon offset as well, where the depth buffer isn't reversed-Z).
    // (where a street circuit narrows between buildings, the asphalt stops under the barriers)
    const edgeL = (i) => Math.min(P.hwI[i], P.wallL[i]), edgeR = (i) => -Math.min(P.hwI[i], P.wallR[i]);
    this.roadEdges = [edgeR, edgeL]; // for roadHeight()
    const road = this.strip(edgeR, edgeL, ROAD_TOP, (lat, i) => (lat + P.hwI[i]) / (P.hwI[i] * 2));
    // (the racing line and the braking zones the AI plans: where the rubber lies and the lock-up marks go; src/trackWear.js)
    const wd = wearData(P, racingLine(P));
    const wear = new THREE.DataTexture(wd.data, wd.width, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.wearTexture = wear;
    wear.wrapS = THREE.RepeatWrapping;
    wear.magFilter = wear.minFilter = THREE.LinearFilter;
    wear.needsUpdate = true;
    g.add(this.mesh(road, layered(asphaltMaterial({ street: !!(sc.street ?? sc.city), wear, wearLength: P.N * P.ds }), 1)));

    // kerbs on each side of every corner run (none where the pit wall or pit lane takes their place)
    const kerbMat = layered(kerbMaterial(1 / 4, this.def.kerb?.colors), 2); // one stripe pair every 4 m
    for (const side of [1, -1]) {
      for (const [i0, count] of this.runs(side > 0 ? P.kerbL : P.kerbR)) {
        // a run ends in a taper over ~8 m, not a blunt red and white slab across the edge of the road
        const taperN = Math.max(1, Math.round(8 / P.ds));
        const grow = (i) => {
          const k = (i - i0 + P.N) % P.N;
          return Math.min(1, Math.max(0.06, Math.min(k, count - 1 - k) / taperN));
        };
        const a = (i) => side * P.hwI[i], bEdge = (i) => side * (P.hwI[i] + KERB_WIDTH * grow(i));
        g.add(this.mesh(this.strip(a, bEdge, 0.04, (lat) => Math.abs(lat), i0, count), kerbMat));
      }
    }

    // gravel traps and sausage kerbs where the real circuit has them (src/tracks/runoff.js)
    this.buildRunoff();

    yield [0.52, 'Building the barriers'];
    // barriers: concrete walls with ad boards, tyre stacks on the outside of corners,
    // catch fences (track walls, pit wall, pit lane walls)
    buildBarriers(P, g, this.def.kerb?.colors);

    yield [0.6, 'Building the pit lane'];
    if (P.pit) this.buildPitLane();

    // start/finish line, gantry, grid boxes. Where the grid has a start line of its own up the
    // straight (P.gridAt), the chequered line stays the finish (timing) line and the gantry stands
    // over the grid's line, a plain white one, as on the real circuit
    const start = P.poseAt(0);
    const line = this.mesh(
      this.roadPaint(start, -P.hwAt(0), -0.6, P.hwAt(0), 0.6),
      layered(checkerMaterial(P.hwAt(0) * 2 / 0.6, 2), 3),
    );
    g.add(line);
    const gridLine = P.gridAt ? P.poseAt(P.gridAt) : start;
    if (P.gridAt) g.add(this.mesh(this.roadPaint(gridLine, -P.hwAt(P.gridAt), -0.15, P.hwAt(P.gridAt), 0.15), layered(simpleMaterial(0xf0f0f0, 0.6), 3)));
    g.add(this.gantry(gridLine));
    g.add(this.gridSlots());

    yield [0.64, 'Raising the grandstands'];
    // spectator grandstands wherever there is room beside the circuit
    this.stands = buildGrandstands(P, g, this.land);
    // woods and tree lines beyond the circuit, clear of the stands
    // the real city (OpenStreetMap buildings, old city walls) or procedural blocks; then
    // woods and tree lines beyond the circuit, clear of the stands and buildings
    yield [0.68, 'Raising the buildings'];
    // (other circuits: their real OpenStreetMap buildings, without the street-circuit narrowing)
    const osmBuildings = this.def.landOsm?.buildings ?? [];
    const city = this.def.city ? buildCityscape(P, this.field, this.stands, g, this.def, this.facadeMaterial())
      : osmBuildings.length ? buildCityscape(P, this.field, this.stands, g, { ...this.def, city: { buildings: osmBuildings, walls: [] } }, this.facadeMaterial())
        : null;
    this.city = city;
    if (this.def.city) buildCityWalls(P, this.field, g, this.def);
    buildRetainingWalls(P, g, this.def);
    // its landmarks (src/landmarks.js): before the trees, which keep off them
    if (this.def.landmarks) this.landmarks = buildLandmarks(P, this.field, this.land, g, this.def, city);
    yield [0.78, 'Planting trees'];
    // (with workers: placed in one while the build goes on, planted at 'Finishing touches')
    const treeInfo = { length: P.length, bounds: P.bounds() };
    const treesDone = jobs ? lost(jobs.trees(P, this.field, this.stands, this.def.id, this.def.scenery, city?.occCells),
      () => placeTrees(treeInfo, this.field, this.stands, this.def.id, this.def.scenery, city?.occupied, this.land)) : null;
    const bakeShade = (trees) => this.land?.bakeShade({ sun: sunFor(this.def).dir, trees: trees ?? {}, buildings: city?.built ?? [], stands: this.stands });
    if (!treesDone) {
      const trees = buildTrees(P, this.field, this.stands, g, this.def.id, this.def.scenery, city?.occupied, this.land);
      buildStandIns(P, this.field, g, this.def.id, this.def.scenery, this.land);
      // the shadows of what stands out there, baked into the ground (the shadow map reaches 40 m)
      bakeShade(trees);
    } else buildStandIns(P, this.field, g, this.def.id, this.def.scenery, this.land);
    // procedural blocks where the real buildings are sparse (a big city off the map's edge)
    if (this.def.scenery?.city && osmBuildings.length < 60 && !this.def.city) buildCity(P, this.field, this.stands, g, this.def.scenery);
    // footbridges, road bridges and gantries over the track (src/tracks/land/<id>.js `bridges`)
    if (this.def.land?.bridges?.length) g.add(this.overpasses(this.def.land.bridges));
    // decks under the road where the circuit crosses over itself
    if (P.bridge.some(Boolean)) g.add(this.bridges());
    yield [0.88, 'Finishing touches', jobs && (async () => {
      await groundDone;
      const trees = await treesDone;
      if (trees) plantTrees(trees, g, !!this.def.scenery?.dryTrees);
      bakeShade(trees);
    })];
    // tunnels (after everything else: their shade mask darkens every material beneath them)
    if (this.def.tunnels) {
      buildTunnels(P, g, this.def, this.field);
      this.tunnelFill = g.userData.tunnelFill ?? null;
    }
    buildIslands(P, g, this.def);
    // night races: floodlight towers, and the land beyond their reach falls into darkness
    this.floodHeads = [];
    // (scenery.illuminated: lit like Jeddah, denser towers, far more light spilling beyond
    // the walls, and LED strips along the wall tops)
    const masts = [];
    if (this.def.night) {
      const lit = sc.illuminated ? ILLUMINATED : {};
      this.floodHeads = buildFloodlights(P, this.field, this.stands, g, lit.spacing, masts);
      this.floodMask = buildFloodMask(P, this.stands, lit);
      this.floodStrength = lit.strength;
      if (sc.illuminated) buildLedStrips(P, g, ILLUMINATED.led);
    }
    // braking boards, marshal posts and pit-lane signs (#187), clear of the stands, buildings
    // and floodlight masts (the light profile: half the marshal posts, and no shadows)
    this.furniture = this.buildFurniture(masts);
    if (this.def.night) applyFloodMask(g);

    g.traverse((o) => {
      if (o.isMesh && o !== ground) o.receiveShadow = true;
    });

    // none of it moves: one draw per material per 1 km tile, and no per-frame matrix
    // updates (src/staticScene.js; the start lamps change material, not place)
    this.merged = mergeStatic(g);
    freezeStatic(g);
  }

  /**
   * The trackside furniture (src/furniturePlan.js, src/furniture.js), placed from the AI's speed
   * plan. Returns the plan (items and braking zones), for scripts and the free camera. The
   * braking boards (only their plan, which doesn't depend on the stands, buildings and masts: they
   * all stand beyond the barriers) are the same as the headless races' (scripts/ai-check.mjs).
   */
  buildFurniture(masts = []) {
    const P = this.path, stands = this.stands ?? [];
    const onStand = (x, z, r) => stands.some((f) => {
      const a = (x - f.ox) * f.ax + (z - f.oz) * f.az, d = (x - f.ox) * f.dx + (z - f.oz) * f.dz;
      return Math.abs(a) < f.L / 2 + r + 1 && d > -r - 1 && d < f.depth + r + 1;
    });
    const blocked = (x, z, r) => onStand(x, z, r) || (this.city?.roofAt(x, z, r + 0.3) ?? null) !== null ||
      masts.some((m) => Math.hypot(m.x - x, m.z - z) < r + MAST_CLEAR);
    const plan = planFurniture(P, racingLine(P), { postEvery: MOBILE ? POST_EVERY * 2 : POST_EVERY, blocked });
    this.furnitureMesh = buildFurniture(P, plan, this.group, { groundAt: (x, z) => this.field.sample(x, z).y, shadows: !MOBILE });
    // the braking boards stand beside the track, and break when a car hits one (src/boards.js;
    // main.js steps them and throws the pieces)
    this.boards = new BoardField(P, plan.boards);
    return plan;
  }

  /**
   * Where the circuit passes over itself (P.bridge), a concrete deck under the road and its
   * verges, wall to wall: a soffit 1.4 m down and a fascia down each side. The approaches
   * are the terrain, which follows each road's own height outside the other's corridor.
   */
  bridges() {
    const P = this.path;
    const g = new THREE.Group();
    const mat = simpleMaterial(0x9a9890, 0.9);
    mat.side = THREE.DoubleSide;
    const DEPTH = 1.4;
    const pad = Math.round(25 / P.ds); // carry the deck onto the abutments
    const flags = Array.from(P.bridge, Boolean);
    const ext = flags.map((_, i) => { for (let k = -pad; k <= pad; k++) if (flags[P.wrap(i + k)]) return true; return false; });
    for (const [i0, count] of this.runs(ext)) {
      const at = (k) => P.wrap(i0 + k);
      const edge = (i, side) => side * ((side > 0 ? P.wallL[i] : P.wallR[i]) + VERGE);
      const pt = (i, lat, dy) => [P.px[i] + P.leftX(i) * lat, P.py[i] + dy, P.pz[i] + P.leftZ(i) * lat];
      g.add(new THREE.Mesh(ribbonGeometry(count, (k) => {
        const i = at(k);
        return { a: pt(i, edge(i, -1), -DEPTH), b: pt(i, edge(i, 1), -DEPTH), na: [0, -1, 0], uva: [k * P.ds, 0], uvb: [k * P.ds, 1] };
      }), mat));
      for (const side of [1, -1]) {
        g.add(new THREE.Mesh(ribbonGeometry(count, (k) => {
          const i = at(k), lat = edge(i, side);
          return { a: pt(i, lat, -0.05), b: pt(i, lat, -DEPTH), na: [P.leftX(i) * side, 0, P.leftZ(i) * side], uva: [k * P.ds, 0], uvb: [k * P.ds, 1] };
        }), mat));
      }
    }
    g.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
    });
    return g;
  }

  /**
   * Structures spanning the track at lap metres: [at, kind] with kind 'foot' (a covered
   * footbridge on stair towers), 'road' (a wide concrete road bridge on piers) or 'gantry'
   * (a slim steel advertising gantry). They span barrier to barrier plus a few metres.
   */
  overpasses(list) {
    const P = this.path, g = new THREE.Group();
    const concrete = simpleMaterial(0xa3a19b, 0.9), steel = simpleMaterial(0x8d9298, 0.5);
    const panel = simpleMaterial(0xe9ecef, 0.6), glass = simpleMaterial(0x4d6170, 0.25);
    const KIND = {
      foot: { clear: 6.2, deck: 1.0, width: 3.6, side: 2.2, mat: panel, pier: [3.2, 3.2] },
      road: { clear: 6.0, deck: 1.6, width: 13, side: 1.1, mat: concrete, pier: [1.6, 9] },
      gantry: { clear: 6.5, deck: 1.4, width: 1.2, side: 0, mat: steel, pier: [0.8, 0.8] },
    };
    const box = (w, h, d, mat, x, y, z, yaw) => {
      const m = new THREE.Mesh(boxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.y = yaw;
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    };
    for (const e of list) {
      const [at, kindName = 'foot'] = Array.isArray(e) ? e : [e];
      const k = KIND[kindName] ?? KIND.foot;
      const i = P.anchorIndex(at);
      if (i < 0) continue;
      const lx = P.leftX(i), lz = P.leftZ(i), yaw = Math.atan2(-lz, lx); // local X across the track
      const reachL = P.wallL[i] + P.tyreL[i] + VERGE + k.pier[0] / 2, reachR = P.wallR[i] + P.tyreR[i] + VERGE + k.pier[0] / 2;
      const span = reachL + reachR, mid = (reachL - reachR) / 2;
      const cx = P.px[i] + lx * mid, cz = P.pz[i] + lz * mid, y0 = P.py[i] + k.clear;
      box(span + k.pier[0], k.deck, k.width, kindName === 'road' ? concrete : steel, cx, y0 + k.deck / 2, cz, yaw);
      if (k.side > 0) {
        // side panels (a footbridge's enclosure, a road bridge's parapets), glazed on a footbridge
        for (const s of [-1, 1]) {
          const ox = P.tx[i] * s * (k.width / 2 - 0.1), oz = P.tz[i] * s * (k.width / 2 - 0.1);
          box(span, k.side, 0.2, kindName === 'foot' ? glass : k.mat, cx + ox, y0 + k.deck + k.side / 2, cz + oz, yaw);
        }
        if (kindName === 'foot') box(span + 0.4, 0.25, k.width + 0.4, panel, cx, y0 + k.deck + k.side + 0.12, cz, yaw);
      }
      if (kindName === 'gantry') box(span * 0.8, 2.2, 0.3, panel, cx, y0 + k.deck + 1.1, cz, yaw);
      // supports beyond each barrier, down to the ground
      for (const [s, r] of [[1, reachL], [-1, reachR]]) {
        const x = P.px[i] + lx * s * r, z = P.pz[i] + lz * s * r;
        const ground = Math.min(P.py[i], this.field.sample(x, z).y) - 0.5;
        const h = y0 - ground;
        box(k.pier[0], h, k.pier[1], kindName === 'foot' ? panel : kindName === 'road' ? concrete : steel, x, ground + h / 2, z, yaw);
      }
    }
    return g;
  }

  /** Height of the asphalt as drawn at (x, z): the road strip's triangle there. */
  roadHeight(x, z, hint) {
    const P = this.path, [edgeR, edgeL] = this.roadEdges, q = P.query(x, z, hint);
    const row = (i) => {
      const a = edgeR(i), b = edgeL(i), lx = P.leftX(i), lz = P.leftZ(i);
      return [
        [P.px[i] + lx * a, P.roadY(i, a) + ROAD_TOP, P.pz[i] + lz * a],
        [P.px[i] + lx * b, P.roadY(i, b) + ROAD_TOP, P.pz[i] + lz * b],
      ];
    };
    for (const k of [q.i, q.i - 1, q.i + 1, q.i - 2]) {
      const i = P.wrap(k), [a0, b0] = row(i), [a1, b1] = row(P.wrap(i + 1));
      const y = ribbonQuadHeight(a0, b0, a1, b1, x, z);
      if (y !== null) return y;
    }
    return P.heightAt(q.s, q.lateral) + ROAD_TOP; // on (or past) its very edge
  }

  /** The pit lane surface across sample j: a point per vertex from the track side to the garages (PitPath.row: draped on the track where they overlap, flat once clear). */
  laneRow(j) {
    const pit = this.path.pit, r = pit.row(j);
    const lx = pit.leftX(j) * pit.outer, lz = pit.leftZ(j) * pit.outer;
    return Array.from(r.lat, (lat, m) => [pit.px[j] + lx * lat, r.y[m] + LANE_TOP, pit.pz[j] + lz * lat]);
  }

  /**
   * The pit lane's white lines, as paint on the lane: the one along its track side and the one
   * between the fast lane and the working lane. Each starts where it clears the track's asphalt
   * (the pit entry's line comes off the track's own edge line, the exit's runs back into it)
   * rather than crossing the racing surface where the lane overlaps it at its ends.
   */
  laneLines(group, material) {
    const P = this.path, pit = P.pit;
    const clear = (j, a, w) => {
      const x = pit.px[j] + pit.leftX(j) * pit.outer * a, z = pit.pz[j] + pit.leftZ(j) * pit.outer * a;
      const q = P.query(x, z, pit.mainI[j], 30);
      return Math.abs(q.lateral) >= P.hwI[q.i] + w + 0.15;
    };
    for (const [a, w] of [[-PIT.hw + 0.125, 0.125], [PIT.hw, 0.1]]) {
      let from = -1;
      for (let j = 0; j <= pit.N; j++) {
        const ok = j < pit.N && clear(j, a, w);
        if (ok && from < 0) from = j;
        if (!ok && from >= 0) {
          if (j - from >= 2) group.add(this.mesh(this.laneLine(from, j - 1, a, w), material));
          from = -1;
        }
      }
    }
  }

  /** A line of half-width w at lateral a on the pit lane, from sample j0 to j1, PAINT_LIFT over its surface. */
  laneLine(j0, j1, a, w) {
    const pit = this.path.pit, o = pit.outer;
    const at = (j, lat) => [pit.px[j] + pit.leftX(j) * o * lat, pit.rowY(j, lat) + LANE_TOP + PAINT_LIFT, pit.pz[j] + pit.leftZ(j) * o * lat];
    return ribbonGeometry(j1 - j0 + 1, (k) => {
      const j = j0 + k;
      return { a: at(j, a - w), b: at(j, a + w), na: slopeNormal(pit.grade[j], pit.tx[j], pit.tz[j]), uva: [0, 0], uvb: [1, 0] };
    });
  }

  /** Height of the pit lane as drawn at (x, z). */
  laneHeight(x, z, hint) {
    const pit = this.path.pit, q = pit.query(x, z, hint);
    const r = pit.row(Math.min(pit.N - 1, Math.max(0, q.j))), n = r.lat.length - 1;
    const lat = q.lateral * pit.outer; // along the row's own sign
    const m0 = Math.min(n - 1, Math.max(0, Math.floor(((lat - r.lat[0]) / (r.lat[n] - r.lat[0])) * n)));
    for (const j of [q.j, q.j - 1, q.j + 1, q.j - 2]) {
      if (j < 0 || j + 1 >= pit.N) continue;
      const r0 = this.laneRow(j), r1 = this.laneRow(j + 1);
      for (const m of [m0, m0 - 1, m0 + 1]) {
        if (m < 0 || m >= n) continue;
        const y = ribbonQuadHeight(r0[m], r0[m + 1], r1[m], r1[m + 1], x, z);
        if (y !== null) return y;
      }
    }
    return pit.poseAt(q.s).y + LANE_TOP; // on its very edge
  }

  /**
   * A marking painted on the road: the rectangle minX..maxX (+X = left) by minZ..maxZ
   * (+Z = ahead) about a pose, PAINT_LIFT over the asphalt wherever it is (camber included).
   */
  roadPaint(p, minX, minZ, maxX, maxZ) {
    return drapedPlane(minX, minZ, maxX, maxZ, poseFrame(p), (x, z) => this.roadHeight(x, z, p.i), PAINT_LIFT);
  }

  /** The same on the pit lane (p a pit-lane pose). */
  lanePaint(p, minX, minZ, maxX, maxZ) {
    return drapedPlane(minX, minZ, maxX, maxZ, poseFrame(p), (x, z) => this.laneHeight(x, z, p.j), PAINT_LIFT);
  }

  mesh(geo, mat) {
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    return m;
  }

  /** Contiguous index runs where flags[i] is set: [[start, count], ...] (wraps). */
  runs(flags) {
    const N = flags.length;
    if (flags.every((f) => f)) return [[0, N + 1]];
    let start = flags.findIndex((f) => !f); // begin scanning just after a gap
    const out = [];
    let runStart = -1;
    for (let k = 1; k <= N; k++) {
      const i = (start + k) % N;
      if (flags[i] && runStart < 0) runStart = i;
      if (!flags[i] && runStart >= 0) {
        out.push([runStart, (i - runStart + N) % N + 1]);
        runStart = -1;
      }
    }
    if (runStart >= 0) out.push([runStart, (start - runStart + N) % N + 1]);
    return out;
  }

  /** Strip between two lateral offsets, `y` above the road. uvY(lat) maps offset -> uv.y. */
  /** latA / latB: lateral offsets, or functions of the sample index (a street that narrows). */
  strip(latA0, latB0, y, uvY, i0 = 0, count = this.path.N + 1) {
    const P = this.path;
    return ribbonGeometry(count, (k) => {
      const i = P.wrap(i0 + k);
      const s = (i0 + k) * P.ds;
      const latA = typeof latA0 === 'function' ? latA0(i) : latA0, latB = typeof latB0 === 'function' ? latB0(i) : latB0;
      const lx = P.leftX(i), lz = P.leftZ(i);
      return {
        a: [P.px[i] + lx * latA, P.roadY(i, latA) + y, P.pz[i] + lz * latA],
        b: [P.px[i] + lx * latB, P.roadY(i, latB) + y, P.pz[i] + lz * latB],
        na: P.roadNormal(i),
        uva: [s, uvY(latA, i)],
        uvb: [s, uvY(latB, i)],
      };
    });
  }

  /**
   * Gravel traps: a flat bed of stones over the verge between gravelIn and gravelOut on
   * each side (uv = metres along, lateral offset). Sausage kerbs: a rounded yellow hump
   * behind the painted kerb, ramping up and down at each end of a run.
   */
  buildRunoff() {
    const P = this.path, g = this.group;
    // paved run-off (runoff `paved` entries): from the track edge (under the kerb) out to
    // the barrier, or to where a gravel trap starts
    const asphaltRunoff = layered(runoffMaterial(), 1);
    const paintMats = P.paints.map((p) => layered(runoffMaterial(p, p[2], P.hwMax + KERB_WIDTH), 1));
    for (const side of [1, -1]) {
      const kinds = side > 0 ? P.pavedL : P.pavedR;
      const wall = side > 0 ? P.wallL : P.wallR, tyre = side > 0 ? P.tyreL : P.tyreR;
      const gIn = side > 0 ? P.gravelInL : P.gravelInR, gOut = side > 0 ? P.gravelOutL : P.gravelOutR;
      const paintOut = side > 0 ? P.paintOutL : P.paintOutR;
      const grassOut = side > 0 ? P.grassOutL : P.grassOutR, paintIdx = side > 0 ? P.paintIdxL : P.paintIdxR;
      const outerOf = (i) => Math.max(P.hwI[i] + 0.5, gOut[i] > 0 ? gIn[i] : wall[i] + tyre[i]);
      // kind 1: plain asphalt (also beyond a painted strip), kind 2: painted
      const lats = [
        (i) => (kinds[i] === 1 ? [P.hwI[i], outerOf(i)] : [Math.min(paintOut[i], outerOf(i)), outerOf(i)]),
        (i) => [P.hwI[i], Math.min(paintOut[i], outerOf(i))],
      ];
      // (one mesh per material: plain asphalt, then each paint colour pair)
      const groups = [[1, asphaltRunoff, (i) => kinds[i] === 1 || (kinds[i] === 2 && !grassOut[i] && paintOut[i] < outerOf(i) - 0.3)]];
      P.paints.forEach((_, pi) => groups.push([2, paintMats[pi], (i) => kinds[i] === 2 && paintIdx[i] === pi]));
      for (const [kind, mat, has] of groups) {
        for (const [i0, count] of this.runs(Array.from(kinds, (_, i) => has(i)))) {
          const n = count - 1;
          if (n < 2) continue;
          // over a banked stretch, one ribbon on the tilted part and one on the level beyond
          let banked = false;
          for (let k = 0; k < n; k++) banked ||= P.bank[P.wrap(i0 + k)] !== 0;
          const clips = banked ? [[() => 0, (i) => P.bankEdgeI[i]], [(i) => P.bankEdgeI[i], () => Infinity]] : [[() => 0, () => Infinity]];
          for (const [clip0, clip1] of clips) {
            const geo = ribbonGeometry(n, (k) => {
              const i = P.wrap(i0 + k), lx = P.leftX(i), lz = P.leftZ(i), c0 = clip0(i), c1 = clip1(i);
              const [la, lb] = lats[kind - 1](i);
              const a = side * Math.min(c1, Math.max(c0, la)), b = side * Math.min(c1, Math.max(c0, lb));
              return {
                a: [P.px[i] + lx * a, P.roadY(i, a) + 0.008, P.pz[i] + lz * a],
                b: [P.px[i] + lx * b, P.roadY(i, b) + 0.008, P.pz[i] + lz * b],
                na: c1 === Infinity ? slopeNormal(P.grade[i], P.tx[i], P.tz[i]) : P.roadNormal(i),
                uva: [(i0 + k) * P.ds, a],
                uvb: [(i0 + k) * P.ds, b],
              };
            });
            g.add(this.mesh(geo, mat));
          }
        }
      }
    }

    const gravelMat = layered(gravelMaterial(P.gravelColor), 1);
    for (const side of [1, -1]) {
      const inA = side > 0 ? P.gravelInL : P.gravelInR, outA = side > 0 ? P.gravelOutL : P.gravelOutR;
      for (const [i0, count] of this.runs(Array.from(outA, (v) => v > 0))) {
        const n = count - 1; // the run's last flag is the first sample past it
        if (n < 2) continue;
        const geo = ribbonGeometry(n, (k) => {
          const i = P.wrap(i0 + k), lx = P.leftX(i), lz = P.leftZ(i);
          const a = side * inA[i], b = side * outA[i];
          return {
            a: [P.px[i] + lx * a, P.roadY(i, a) + 0.012, P.pz[i] + lz * a],
            b: [P.px[i] + lx * b, P.roadY(i, b) + 0.012, P.pz[i] + lz * b],
            na: slopeNormal(P.grade[i], P.tx[i], P.tz[i]),
            uva: [(i0 + k) * P.ds, a],
            uvb: [(i0 + k) * P.ds, b],
          };
        });
        g.add(this.mesh(geo, gravelMat));
      }
    }

    // sausage kerbs: profile across the hump (lateral fraction, height fraction)
    const prof = [[0, 0], [0.12, 0.55], [0.3, 0.92], [0.5, 1], [0.7, 0.92], [0.88, 0.55], [1, 0]];
    const sMat = sausageMaterial();
    for (const side of [1, -1]) {
      const flags = side > 0 ? P.sausageL : P.sausageR;
      for (const [i0, count] of this.runs(Array.from(flags, Boolean))) {
        const n = count - 1;
        if (n < 2) continue;
        const pos = [], uvs = [], idx = [];
        for (let k = 0; k < n; k++) {
          const i = P.wrap(i0 + k), lx = P.leftX(i), lz = P.leftZ(i);
          const ramp = Math.min(1, k / 1.5, (n - 1 - k) / 1.5); // ends slope down to the ground
          for (const [f, hf] of prof) {
            const lat = side * (P.sausageLatI[i] + f * SAUSAGE.width);
            pos.push(P.px[i] + lx * lat, P.roadY(i, lat) + 0.02 + hf * SAUSAGE.height * Math.max(0, ramp), P.pz[i] + lz * lat);
            uvs.push((i0 + k) * P.ds, f);
          }
        }
        const M = prof.length;
        for (let k = 0; k < n - 1; k++) {
          for (let j = 0; j < M - 1; j++) {
            const a = k * M + j, b = a + 1, c = a + M, d = c + 1;
            if (side > 0) idx.push(a, c, b, b, c, d);
            else idx.push(a, b, c, b, d, c);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        // make sure the hump faces up whichever way the strip winds
        const nrm = geo.attributes.normal;
        if (nrm.getY(M * Math.floor(n / 2) + 3) < 0) {
          idx.reverse();
          geo.setIndex(idx);
          geo.computeVertexNormals();
        }
        const mesh = this.mesh(geo, sMat);
        mesh.castShadow = true;
        g.add(mesh);
      }
    }
  }

  /**
   * Grass at road level beside the track (centre out to just past each wall) and beside
   * the pit lane, each edged with a skirt sloping down under the terrain. Widths are
   * capped on the inside of bends so the strips never fold over themselves.
   */
  vergeGeometries() {
    const P = this.path, pit = P.pit;
    const geos = [];
    // one side of a path: flat from the centre to edge(k), then down to outer(k).
    // uv = (metres along, lateral offset); attribute grass = (mowing direction, stripes, mown)
    // (kink, on the main track: where a banked road's tilt ends, so the verge follows it there
    // and stays level beyond instead of cutting a straight line through the road)
    // (step: the flat part is cut into strips about this wide (m), so a height limit that
    // at(k).p applies per vertex holds across it, not just at its two edges)
    const side = (count, at, edge, outer, runoff = 1, kink = null, step = 0) => {
      let stages = [[() => 0, edge, 0], [edge, outer, -TERRAIN_DROP - 0.4]];
      if (kink) stages.splice(0, 1, [() => 0, kink, 0], [kink, edge, 0]);
      if (step > 0) {
        stages = stages.flatMap(([from, to, drop]) => {
          if (drop !== 0) return [[from, to, drop]];
          let wide = 0;
          for (let k = 0; k < count; k++) wide = Math.max(wide, Math.abs(to(k) - from(k)));
          const n = Math.max(1, Math.ceil(wide / step));
          const cut = (m) => (k) => from(k) + ((to(k) - from(k)) * m) / n;
          return Array.from({ length: n }, (_, m) => [cut(m), m === n - 1 ? to : cut(m + 1), 0]);
        });
      }
      const parts = [];
      for (const [from, to, drop] of stages) {
        const geo = ribbonGeometry(count, (k) => {
          const c = at(k), a = from(k), b = to(k);
          return { a: c.p(a, 0), b: c.p(b, drop), na: to === kink ? c.nb : c.n, uva: [c.s, a], uvb: [c.s, b] };
        });
        const grass = new Float32Array(count * 8);
        for (let k = 0; k < count; k++) {
          const t = at(k).t;
          grass.set([t[0], t[1], runoff, 1, t[0], t[1], runoff, 1], k * 8);
        }
        geo.setAttribute('grass', new THREE.BufferAttribute(grass, 4));
        parts.push(geo);
      }
      geos.push(parts.length > 1 ? mergeGeometries(parts) : parts[0]);
      for (const geo of parts.length > 1 ? parts : []) geo.dispose();
    };
    const retain = planRetainingWalls(P);
    const insideCap = (k, sgn) => (sgn * k > 0 ? 0.9 / Math.abs(k) : Infinity);

    const mainAt = (k) => {
      const i = P.wrap(k);
      const lx = P.leftX(i), lz = P.leftZ(i);
      return { n: slopeNormal(P.grade[i], P.tx[i], P.tz[i]), nb: P.roadNormal(i), t: [P.tx[i], P.tz[i]], s: k * P.ds, p: (lat, dy) => [P.px[i] + lx * lat, Math.min(P.roadY(i, lat), P.roadMeshY(i * P.ds, lat)) + dy - VERGE_UNDER, P.pz[i] + lz * lat] }; // never above the road as drawn (roadMeshY), a little under it
    };
    for (const sgn of [1, -1]) {
      const w0 = sgn > 0 ? P.wallL : P.wallR, ty = sgn > 0 ? P.tyreL : P.tyreR;
      const wall = w0.map((w, i) => w + ty[i]); // concrete sits behind any tyre stack
      const minEdge = (k) => P.hwI[P.wrap(k)] + KERB_WIDTH + 0.5;
      const cap = (k) => insideCap(P.curvature[P.wrap(k)], sgn);
      const edge = (k) => sgn * Math.max(minEdge(k), Math.min(wall[P.wrap(k)] + VERGE, cap(k)));
      // (beside a retaining wall the grass skirt is cut to a lip: it would stick out of the wall's face)
      const outer = (k) => sgn * Math.max(Math.abs(edge(k)) + 0.5, retain.has(P.wrap(k), sgn) ? 0 : Math.min(wall[P.wrap(k)] + VERGE + SKIRT, cap(k)));
      side(P.N + 1, mainAt, edge, outer, 1, (k) => sgn * P.bankEdgeI[P.wrap(k)]);
    }

    if (pit) {
      const kp = new Float64Array(pit.N); // lane curvature (+ = turning left)
      for (let j = 1; j < pit.N - 1; j++) kp[j] = angleDiff(pit.heading[j + 1], pit.heading[j - 1]) / (2 * pit.ds);
      // The lane's grass is level with the lane, but on its way out it runs under the
      // track's asphalt and verges (at the merges, and beside the lane where the track's
      // run-off reaches past the pit wall). There the track's height differs from the
      // lane's by a few cm (grade, crossfall), enough for flat grass to poke up through
      // the road in long jagged slivers, or z-fight with it from a distant camera: keep it
      // a little under the track's surface wherever the track's verges reach.
      const UNDER = 0.05;
      const laneAt = (j) => {
        const lx = pit.leftX(j), lz = pit.leftZ(j), h = pit.py[j];
        const p = (lat, dy) => {
          const x = pit.px[j] + lx * lat, z = pit.pz[j] + lz * lat;
          let y = h + dy;
          // the track beside the lane, then the nearest of the whole lap: the grass behind the garage block can
          // reach another section of the circuit (Zandvoort's, 25 m behind the pit straight at s 807-835, #141)
          for (const q of [P.query(x, z, pit.mainI[j], 30), lat * pit.outer > 12 ? P.query(x, z) : null]) {
            if (!q) continue;
            const reach = q.lateral > 0 ? P.wallL[q.i] + P.tyreL[q.i] : P.wallR[q.i] + P.tyreR[q.i];
            if (Math.abs(q.lateral) <= reach + VERGE) y = Math.min(y, P.roadMeshY(q.s, q.lateral) - UNDER); // the road as drawn: roadY's flat-beyond-the-banking differs from it by cm
          }
          return [x, y, z];
        };
        return { n: slopeNormal(pit.grade[j], pit.tx[j], pit.tz[j]), t: [pit.tx[j], pit.tz[j]], s: j * pit.ds, p };
      };
      for (const sgn of [1, -1]) {
        // the garage side reaches back under the garage block
        const width = sgn === pit.outer ? (j) => pit.outerHw(j) + PIT.wallClear + 20 : () => PIT.hw + 4;
        const cap = (j) => insideCap(kp[j], sgn);
        const edge = (j) => sgn * Math.max(PIT.hw + 0.5, Math.min(width(j), cap(j)));
        const outer = (j) => sgn * Math.max(Math.abs(edge(j)) + 0.5, Math.min(width(j) + SKIRT, cap(j)));
        side(pit.N, laneAt, edge, outer, this.def.scenery?.paved ? 0 : 1, null, 1.5);
      }
    }
    return geos;
  }

  /** Pit lane asphalt and markings, speed-limit lines and the garage block. */
  buildPitLane() {
    const pit = this.path.pit;
    const g = this.group;
    const o = pit.outer; // garage side, as a sign on the lane's left normal
    const nGar = PIT.garages;
    const gLen = pit.garageEnd - pit.garageStart;
    const pitch = gLen > 0 ? gLen / nGar : PIT.garagePitch;

    // lane surface: uv.x = metres along the lane, uv.y = metres across towards the garages
    // (a strip per PIT.rowStep across: its height follows the track's under it, which is not flat across)
    const rows = Array.from({ length: pit.N }, (_, j) => this.laneRow(j));
    const strips = Array.from({ length: pit.rowCols }, (_, m) => ribbonGeometry(pit.N, (j) => ({
      a: rows[j][m], b: rows[j][m + 1],
      na: slopeNormal(pit.grade[j], pit.tx[j], pit.tz[j]),
      uva: [j * pit.ds, pit.row(j).lat[m]],
      uvb: [j * pit.ds, pit.row(j).lat[m + 1]],
    })));
    const lane = mergeGeometries(strips);
    for (const geo of strips) geo.dispose();
    g.add(this.mesh(lane, pitLaneMaterial(pit.garageStart, pitch, gLen > 0 ? nGar : 0)));

    // speed-limit lines across the lane
    const paint = layered(simpleMaterial(0xf2f2f2, 0.6), 3);
    this.laneLines(g, paint);
    for (const s of [pit.limitStart, pit.limitEnd]) {
      g.add(this.mesh(this.lanePaint(pit.poseAt(s), -PIT.hw, -0.3, PIT.hw, 0.3), paint));
    }

    if (gLen <= 0) return;
    // garage block: facade on the lane's outer wall line, PIT.garageDepth deep, 8 m tall
    const front = (j) => pit.outerHw(j) + PIT.wallClear;
    const height = 8;
    const j0 = Math.ceil(pit.garageStart / pit.ds), j1 = Math.floor(pit.garageEnd / pit.ds);
    // y is relative to the lane; the block's foot (y = 0) is sunk 1 m so it never floats on a slope
    const at = (j, lat, y) => [pit.px[j] + pit.leftX(j) * o * lat, pit.py[j] + (y === 0 ? -1 : y), pit.pz[j] + pit.leftZ(j) * o * lat];
    const count = j1 - j0 + 1;
    const back = Array.from({ length: count }, (_, k) => pit.garageDepthAt(j0 + k));
    const nIn = (j) => [-pit.leftX(j) * o, 0, -pit.leftZ(j) * o]; // facing the lane
    const concrete = wallMaterial(0xd9d6cf, 0.85);
    // the front face, with an opening cut in it for each team's garage (src/pitInterior.js): whole between them, a lintel over each
    const openings = garageOpenings(pit, j0, j1);
    const fr = (ja, jb, y0, y1) => ribbonGeometry(jb - ja + 1, (m) => { const j = ja + m, k = j - j0; return { a: at(j, front(j), y0), b: at(j, front(j), y1), na: nIn(j), uva: [k, y0 / height], uvb: [k, y1 / height] }; });
    const frontFaces = [];
    let from = j0;
    for (const { ja, jb } of openings) {
      if (ja - from >= 1) frontFaces.push(fr(from, ja, 0, height));
      frontFaces.push(fr(ja, jb, DOOR_H, height));
      from = jb;
    }
    if (j1 - from >= 1) frontFaces.push(fr(from, j1, 0, height));
    const faces = [
      mergeGeometries(frontFaces), // one mesh, as before the openings (no extra draw calls)
      ribbonGeometry(count, (k) => { const j = j0 + k; return { a: at(j, front(j), height), b: at(j, front(j) + back[k], height), na: [0, 1, 0], uva: [k, 0], uvb: [k, 1] }; }),
      ribbonGeometry(count, (k) => { const j = j0 + k; const n = nIn(j); return { a: at(j, front(j) + back[k], 0), b: at(j, front(j) + back[k], height), na: [-n[0], 0, -n[2]], uva: [k, 0], uvb: [k, 1] }; }),
    ];
    for (const j of [j0, j1]) {
      const n = [pit.tx[j] * (j === j0 ? -1 : 1), 0, pit.tz[j] * (j === j0 ? -1 : 1)];
      const dj = back[j - j0];
      faces.push(ribbonGeometry(2, (k) => ({ a: at(j, front(j) + k * dj, 0), b: at(j, front(j) + k * dj, height), na: n, uva: [k, 0], uvb: [k, 1] })));
    }
    for (const f of faces) {
      const m = this.mesh(f, concrete);
      m.castShadow = true;
      g.add(m);
    }
    this.buildPitUpper(pit, at, front, back, j0, j1, height);
    const pitLamps = new Builder();
    const pitSolids = new Builder();
    buildGarageInteriors(pit, at, front, back, j0, openings, g, pitLamps, pitSolids);
    this.pitStands = buildPitStands(this.path, pit, openings, g, pitLamps);
    this.pitExitLight = buildExitLight(this.path, pit, pitLamps, pitSolids);
    finishPitSolids(pitSolids, g);
    finishPitLamps(pitLamps, g);
    // each team's own garage (open, with its name board) and pit box; spare garages closed
    this.textures = buildGarageFronts(pit, g, front, (pose, ...rect) => this.lanePaint(pose, ...rect), (k) => openings.some((o) => o.k === k));
    this.textures.push(...buildLimitNumerals(pit, g, (pose, ...rect) => this.lanePaint(pose, ...rect)));
  }

  /** The one windowed facade material of this track: the city's buildings, landmarks and the pit building's upper floors share it (and its draw calls). */
  facadeMaterial() {
    return (this.facadeMat ??= cityFacadeMaterial());
  }

  /**
   * The pit building's upper floors (src/pitBuilding.js, #338): windowed prisms over the garage block's own footprint, from its roof
   * (`y0` above the lane) up, in the city's facade material (night: its lit windows). Visual only: nothing here is a collider and
   * nothing reaches past the block's outline in plan.
   */
  buildPitUpper(pit, at, front, back, j0, j1, y0) {
    const spec = pitBuildingSpec(this.def.id);
    const o = pit.outer, B = new Builder(), count = j1 - j0 + 1, bay = 2.4;
    const glass = hex(0xbcc7ce), roof = hex(0xc9c6bf), seed = (this.def.id.length * 0.137) % 1;
    const nIn = (j) => [-pit.leftX(j) * o, 0, -pit.leftZ(j) * o];
    let yb = y0;
    for (const t of spec.tiers) {
      const top = t.to, fac = [1, seed, top - y0];
      const F = (k, y) => at(j0 + k, front(j0 + k) + t.setback, y), K = (k, y) => at(j0 + k, front(j0 + k) + back[k], y);
      const v = (y) => y - y0;
      for (let k = 0; k + 1 < count; k++) {
        const j = j0 + k, n = nIn(j), u0 = (k * pit.ds) / bay, u1 = ((k + 1) * pit.ds) / bay;
        B.quad([[F(k, yb), [u0, v(yb)]], [F(k + 1, yb), [u1, v(yb)]], [F(k + 1, top), [u1, v(top)]], [F(k, top), [u0, v(top)]]], n, glass, fac);
        B.quad([[K(k, yb), [u0, v(yb)]], [K(k + 1, yb), [u1, v(yb)]], [K(k + 1, top), [u1, v(top)]], [K(k, top), [u0, v(top)]]], [-n[0], 0, -n[2]], glass, fac);
        B.quad([[F(k, top), [0, 0]], [F(k + 1, top), [0, 0]], [K(k + 1, top), [0, 0]], [K(k, top), [0, 0]]], [0, 1, 0], roof, fac);
      }
      for (const k of [0, count - 1]) {
        const j = j0 + k, sgn = k === 0 ? -1 : 1, n = [pit.tx[j] * sgn, 0, pit.tz[j] * sgn];
        B.quad([[F(k, yb), [0, v(yb)]], [K(k, yb), [1, v(yb)]], [K(k, top), [1, v(top)]], [F(k, top), [0, v(top)]]], n, glass, fac);
      }
      yb = top;
    }
    const m = this.mesh(B.geometry(), this.facadeMaterial());
    m.castShadow = true;
    this.group.add(m);
  }

  /** Overhead start gantry with five start lights, spanning the track at the grid's start line (s = 0, or P.gridAt). */
  gantry(pose) {
    const P = this.path;
    const g = new THREE.Group();
    g.position.set(pose.x, pose.y, pose.z);
    g.rotation.y = pose.yaw; // local +X = driver's left, local +Z = forward
    const steel = simpleMaterial(0x3a3d44, 0.4, 0.8);
    const postH = 8;
    const half = P.hwI[pose.i] + KERB_WIDTH + 2;
    // a post never stands beyond the wall (on the pit side it sits on the pit wall)
    const xl = Math.min(half, P.wallL[pose.i]), xr = -Math.min(half, P.wallR[pose.i]);
    for (const x of [xr, xl]) {
      const post = new THREE.Mesh(boxGeometry(0.6, postH, 0.6), steel);
      post.position.set(x, postH / 2, 0);
      post.castShadow = true;
      g.add(post);
    }
    const beam = new THREE.Mesh(boxGeometry(xl - xr, 1.4, 0.8), simpleMaterial(0x15171b, 0.5, 0.3));
    beam.position.set((xl + xr) / 2, postH - 0.3, 0);
    beam.castShadow = true;
    g.add(beam);
    this.startLamps = []; // one material per lamp: StartLights (race.js) switches them
    this.startGlows = []; // the air glow around each lamp (src/beams.js): { tint, level }
    this.startCores = []; // and a small hot core in each: dark except under the bloom pass, which turns it into the lamp's glow (#354)
    for (let i = 0; i < 5; i++) {
      const lamp = new THREE.MeshStandardNodeMaterial({ color: 0x220000, emissive: 0x000000 });
      this.startLamps.push(lamp);
      const pod = new THREE.Mesh(boxGeometry(0.7, 0.7, 0.2), lamp);
      pod.position.set(-2.4 + i * 1.2, postH - 0.3, -0.5); // facing cars approaching from -Z
      g.add(pod);
      const core = new THREE.MeshStandardNodeMaterial({ color: 0x000000, emissive: 0x000000 });
      this.startCores.push(core);
      const hot = new THREE.Mesh(boxGeometry(0.26, 0.26, 0.04), core);
      hot.position.set(pod.position.x, pod.position.y, -0.62);
      g.add(hot);
      if (VOL) {
        const air = airGlow(2.4, 0.5);
        this.startGlows.push(air);
        const sp = new THREE.Sprite(air.material);
        sp.position.set(pod.position.x, pod.position.y, -0.8);
        g.add(sp);
      }
    }
    return g;
  }

  /** The painted grid boxes: one for each of the 22 slots (the biggest field), as one mesh. */
  gridSlots() {
    const g = new THREE.Group();
    const paint = layered(simpleMaterial(0xf0f0f0, 0.6), 3);
    const geos = [];
    for (let i = 0; i < GRID_SLOTS; i++) {
      const p = this.path.gridPose(i);
      // the bar across the front of the slot, and a line down each side
      geos.push(this.roadPaint(p, -1.2, 3.075, 1.2, 3.325));
      for (const sx of [-1.2, 1.2]) geos.push(this.roadPaint(p, sx - 0.1, 1.9, sx + 0.1, 3.3));
    }
    g.add(this.mesh(mergeGeometries(geos), paint));
    return g;
  }

  /** Trackside TV camera spots every ~160 m, on the outside of the bend, between the fence and any stand. */
  /**
   * Fixed trackside TV cameras every ~160 m, on the outside of the corner: 4.5 m behind the
   * barrier and 7 m up. In a tunnel they hang inside it, over the barrier (in front of the
   * lining) under the ceiling (above it they would film the roof); where a building stands on that spot they
   * come in to just behind the barrier, which buildings keep clear of (from inside or on
   * top of the building they would film its walls or roof).
   */
  placeTvCams() {
    const P = this.path;
    const cams = [];
    const step = Math.max(1, Math.round(160 / P.ds));
    const tunnel = (i) => P.tunnels.some(([s0, s1]) => i * P.ds >= s0 && i * P.ds <= s1);
    for (let i = 0; i < P.N; i += step) {
      const k = P.curvature[i];
      const side = k > 0 ? -1 : 1; // outside of the corner
      const wall = side > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i];
      const at = (lat, up) => ({ x: P.px[i] + P.leftX(i) * side * lat, z: P.pz[i] + P.leftZ(i) * side * lat, y: P.py[i] + up });
      if (tunnel(i)) {
        cams.push(at(wall + 0.1, 5.2));
        continue;
      }
      const cam = at(wall + 4.5, 7);
      const roof = this.city?.roofAt(cam.x, cam.z, 2);
      cams.push(roof != null && roof > cam.y - 4 ? at(wall + 0.5, 7) : cam);
    }
    return cams;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    for (const t of this.textures ?? []) t.dispose();
    this.wearTexture?.dispose();
    this.floodMask?.texture.dispose();
    this.land?.dispose();
  }
}
