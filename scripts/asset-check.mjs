// Checks of the car body model file (public/models/car-2026.glb, src/carAsset.js, issue #364):
//
//   node scripts/asset-check.mjs [file.glb]
//
// - the credit (CC BY 4.0, shunqi) is in the file's asset.copyright and asset.extras
// - no extension that needs a WebAssembly decoder (Meshopt, Draco, KTX2): the GitHub Pages
//   build's Content Security Policy doesn't allow WebAssembly
// - every node is a car.parts id (src/carParts.js) or one of the few that ride on one, and the
//   painted ones say which livery part paints them
// - the wheel nodes sit on the wheel centres of src/car.js WHEELS (within 1 mm), each with its
//   tyre and rim; the front ones with no wheel cover (2026) but spokes (stage 4); every part of a
//   wheel centred on its axle (within WHEEL_CENTRE: off-centre, a spinning wheel wobbles), and
//   each round part's axis along the spin axis x (within WHEEL_TILT: tilted, its face swings
//   sideways every turn); see wheelAxis
// - the 2026 shape (stage 2): the body without its wheels at most 1.9 m wide (the wheels sit
//   on the game's track, src/car.js WHEELS), the front wing FRONT_WING_SPAN across its
//   endplates, and no beam wing (no node of that name, nothing of the rear wing between the
//   swan neck and the endplates below the main plane)
// - the rear wing (stage 2): three elements (main plane and two flaps, each clear of the one
//   before, the main plane about half the total chord), the code car's span (±0.51 m), and an
//   endplate each side whose foot ends a little under the main plane and which encloses every
//   element (each ends at the plate's inner face, inside the plate's outline)
// - the parts (stage 3): every split part (the wings' and the floor's) sits within its bounds,
//   from its collision box (src/carShape.js BOXES), damage points (src/damage.js PARTS) and the
//   code car's wing layout (src/carBody.js FRONT_WING / REAR_WING); see BOUNDS
// - triangles and file size within budget
// - the far levels of detail beside it (car-2026-lod1.glb, -lod2.glb, stage 6): the credit, no
//   WebAssembly extension, the same nodes (the wheels on the same hubs) and materials, and at
//   most LOD_SHARE of the file's triangles, each within LOD_BYTES
// - the source model isn't in the repo (only the built file may be)
//
// Exits non-zero if any check fails.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { readFileSync, statSync } = await import('node:fs');
const { resolve } = await import('node:path');
const { execFileSync } = await import('node:child_process');
const { PART_IDS } = await import('../src/carParts.js');
const { WHEELS } = await import('../src/car.js');
const { BOXES } = await import('../src/carShape.js');
const { PARTS } = await import('../src/damage.js');
const { FRONT_WING, REAR_WING } = await import('../src/carBody.js');

const root = resolve(import.meta.dirname, '..');
const file = resolve(root, process.argv[2] ?? 'public/models/car-2026.glb');
const BUDGET = { bytes: 1.5e6, triangles: 72000 };
// the far levels (src/carAsset.js lodUrls): the most of the near file's triangles each may have, and its size
const LOD_SHARE = [0.3, 0.1], LOD_BYTES = 0.6e6;
// the 2026 shape: overall width (m, without the wheels), front wing span over the endplates
// (src/damage.js PARTS: endplates at ±0.897), and the height under which the rear wing has
// nothing between its swan neck and endplates (the beam wing's place, under the main plane)
// and the rear wing: elements across the section rwSection out (main plane and two flaps), its
// half-span (src/carBody.js REAR_WING span 0.5 + the plate, damage.js PARTS ±0.51), how far
// under the main plane's underside its endplates' feet end (m), how far into a plate an element
// may reach past its inner face (m), and the main plane's share of the elements' total chord
const LIMITS = { width: 1.9, frontWingSpan: 1.794, beamTop: 0.52, rwSection: 0.2, rearElements: 3, rearWingHalf: 0.51, plateFoot: [0.01, 0.05], plateInset: 0.005, mainShare: [0.45, 0.55] };
const WHEEL_CENTRE = 0.001; // m: how far off the axle a wheel part's extent across it may be centred
const WHEEL_TILT = 0.2; // degrees: how far a round wheel part's axis may lean off the spin axis (x)
const EXTRA_NODES = ['cockpit', 'headrest']; // not parts: they ride on the survival cell
const ALLOWED_EXT = ['KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_materials_clearcoat', 'EXT_texture_webp'];
// the wings and the floor in their parts (stage 3), each on that part's pivot
const SPLIT = ['frontWing', 'frontWingL', 'frontWingR', 'frontFlapL', 'frontFlapR', 'frontEndplateL', 'frontEndplateR',
  'rearWingMount', 'rearWing', 'rearFlap', 'rearEndplateL', 'rearEndplateR', 'floor', 'floorEdgeL', 'floorEdgeR', 'diffuser'];
const EXPECTED = ['nose', 'survivalCell', 'sidepodL', 'sidepodR', 'engineCover', 'halo', 'mirrorL', 'mirrorR', ...SPLIT,
  'gearbox', 'suspensionFL', 'suspensionFR', 'suspensionRL', 'suspensionRR', 'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'];
const PAINTED = ['nose', 'survivalCell', 'sidepodL', 'sidepodR', 'engineCover', 'halo', 'mirrorL', 'mirrorR', ...SPLIT];

let failed = 0, passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

const glb = readFileSync(file);
check('glb header', glb.readUInt32LE(0) === 0x46546c67 && glb.readUInt32LE(4) === 2);
const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
const size = statSync(file).size;

// credit
const cr = json.asset?.copyright ?? '';
check('credit in asset.copyright', /shunqi/.test(cr) && /CC BY 4\.0/.test(cr) && /sketchfab\.com/.test(cr), cr);
check('credit in asset.extras', /CC BY 4\.0/.test(json.asset?.extras?.license ?? '') && !!json.asset?.extras?.changes);

// no WebAssembly decoders
const ext = [...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])];
const bad = ext.filter((e) => !ALLOWED_EXT.includes(e));
check('extensions need no WebAssembly', bad.length === 0, bad.join(', '));

// nodes: the scene's top level is the parts
const top = json.scenes[json.scene ?? 0].nodes.map((i) => json.nodes[i]);
const names = top.map((n) => n.name);
for (const n of names) check(`node ${n} is a part id`, PART_IDS.includes(n) || EXTRA_NODES.includes(n));
for (const id of EXPECTED) check(`part ${id} present`, names.includes(id));
check('no duplicate nodes', new Set(names).size === names.length);
for (const id of PAINTED) {
  const n = top.find((x) => x.name === id);
  check(`${id} says its livery`, !!n?.extras?.livery);
}

// wheels on WHEELS (glTF: x the car's left, y up, z forward; WHEELS: x forward, y left)
['FL', 'FR', 'RL', 'RR'].forEach((c, i) => {
  const n = top.find((x) => x.name === `wheel${c}`);
  const t = n?.translation ?? [0, 0, 0];
  const w = WHEELS[i];
  const d = Math.hypot(t[0] - w.y, t[1] - w.r, t[2] - w.x);
  check(`wheel${c} on its hub`, d < 0.001, `off by ${(d * 1000).toFixed(1)} mm`);
  // stage 4: the file's tyre and rim on every wheel; no wheel cover on the front ones (2026: the
  // front wheel covers are gone), whose open rim has spokes and a barrel instead
  const mats = new Set();
  const walk = (k) => {
    for (const p of k.mesh !== undefined ? json.meshes[k.mesh].primitives : []) mats.add(json.materials[p.material]?.name);
    for (const ch of k.children ?? []) walk(json.nodes[ch]);
  };
  if (n) walk(n);
  check(`wheel${c} has its tyre and rim`, [...mats].some((m) => /_tire$/.test(m)) && mats.has('wheel_rim'), [...mats].join(', '));
  if (w.front) check(`wheel${c} has no cover, and spokes`, ![...mats].some((m) => /wheel_cover/.test(m)) && mats.has('rim_spokes'), [...mats].join(', '));
});

// the 2026 shape: vertex positions of a top-level node in the car frame (the file's geometry is
// quantized: integers under a dequantizing node transform)
const bin = (() => {
  const jl = glb.readUInt32LE(12);
  return glb.subarray(20 + jl + 8, 20 + jl + 8 + glb.readUInt32LE(20 + jl));
})();
const COMPONENTS = { 5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255], 5122: [2, 'getInt16', 32767], 5123: [2, 'getUint16', 65535], 5126: [4, 'getFloat32', 1] };
const mul = (a, b) => a.map((_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[(i % 4) + k * 4] * b[k + Math.floor(i / 4) * 4], 0));
function localMatrix(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
function positions(node, parent = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], out = [], tris = null, only = null) {
  const m = mul(parent, localMatrix(node));
  for (const p of node.mesh !== undefined ? json.meshes[node.mesh].primitives : []) {
    if (only && p !== only) continue;
    const first = out.length;
    if (tris && p.indices !== undefined) {
      const ia = json.accessors[p.indices], ib = json.bufferViews[ia.bufferView];
      const [isz, iget] = COMPONENTS[ia.componentType];
      const iv = new DataView(bin.buffer, bin.byteOffset + (ib.byteOffset ?? 0) + (ia.byteOffset ?? 0), ia.count * isz);
      for (let i = 0; i < ia.count; i += 3) tris.push([0, 1, 2].map((k) => first + iv[iget]((i + k) * isz, true)));
    }
    const a = json.accessors[p.attributes.POSITION], bv = json.bufferViews[a.bufferView];
    const [size, get, norm] = COMPONENTS[a.componentType];
    const stride = bv.byteStride ?? size * 3, off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const view = new DataView(bin.buffer, bin.byteOffset + off, stride * (a.count - 1) + size * 3);
    for (let i = 0; i < a.count; i++) {
      const v = [0, 1, 2].map((c) => view[get](i * stride + c * size, true) / (a.normalized ? norm : 1));
      out.push([0, 1, 2].map((r) => m[r] * v[0] + m[r + 4] * v[1] + m[r + 8] * v[2] + m[r + 12]));
    }
  }
  for (const c of node.children ?? []) positions(json.nodes[c], m, out, tris, only);
  return out;
}
/**
 * The loose parts of a node's mesh (triangles joined by shared corners, welded by position: a
 * uv seam splits vertices without splitting the surface), as lists of vertex positions.
 */
function looseParts(node) {
  const tris = [], pts = positions(node, undefined, [], tris);
  const key = (p) => p.map((c) => Math.round(c * 1e5)).join(',');
  const weld = new Map(), id = pts.map((p) => {
    const k = key(p);
    if (!weld.has(k)) weld.set(k, weld.size);
    return weld.get(k);
  });
  const up = [...weld.keys()].map((_, i) => i);
  const find = (i) => (up[i] === i ? i : (up[i] = find(up[i])));
  for (const t of tris) for (let k = 1; k < 3; k++) up[find(id[t[k]])] = find(id[t[0]]);
  const parts = new Map();
  pts.forEach((p, i) => {
    const r = find(id[i]);
    if (!parts.has(r)) parts.set(r, []);
    parts.get(r).push(p);
  });
  return [...parts.values()];
}
/**
 * How far (degrees) a wheel part's axis leans off x, the axle it spins on, or null for the parts
 * that aren't round. A tyre, rim, spokes or wheel cover (surfaces of revolution): every facet's
 * normal line meets the axis, (a x n).(p - c) = 0; area weighted least squares in a = (1, ay, az),
 * c = (0, cy, cz), a few Gauss-Newton steps (the build, tools/car-asset/build_car_glb.py, squares
 * them the same way). The nut (its castellations defeat that fit, but its face is flat): the plane
 * through its outer band (beyond 0.85 of its radius), x = x0 + a y + b z, whose normal is
 * (1, -a, -b). The screws (a ring of bolts, a pin) have no axis of their own: only centred.
 */
function wheelAxis(mat, pts, tris) {
  const solve = (M) => {
    const n = M.length;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
      [M[i], M[p]] = [M[p], M[i]];
      for (let k = 0; k < n; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
    }
    return M.map((row, i) => row[n] / row[i]);
  };
  const lean = (ay, az) => (Math.atan(Math.hypot(ay, az)) * 180) / Math.PI;
  if (/screw/.test(mat)) return null;
  if (/nut/.test(mat)) {
    const r = pts.map((p) => Math.hypot(p[1], p[2])), rmax = Math.max(...r);
    const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    pts.forEach((p, i) => {
      if (r[i] <= 0.85 * rmax) return;
      const f = [1, p[1], p[2]];
      for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) M[a][b] += f[a] * f[b]; M[a][3] += f[a] * p[0]; }
    });
    const [, a, b] = solve(M);
    return lean(a, b);
  }
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const facets = tris.map(([a, b, c]) => {
    const n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n);
    return { p: [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3), n: n.map((v) => v / (l || 1)), w: l / 2 };
  }).filter((f) => f.w > 0);
  const g = ([ay, az, cy, cz], { p, n }) => {
    const ax = cross([1, ay, az], n);
    return ax[0] * p[0] + ax[1] * (p[1] - cy) + ax[2] * (p[2] - cz);
  };
  let q = [0, 0, 0, 0];
  for (let it = 0; it < 4; it++) {
    const M = [...Array(4)].map(() => Array(5).fill(0));
    for (const f of facets) {
      const r = g(q, f), J = q.map((_, k) => { const t = q.slice(); t[k] += 1e-6; return (g(t, f) - r) / 1e-6; });
      for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) M[i][j] += f.w * J[i] * J[j]; M[i][4] -= f.w * J[i] * r; }
    }
    q = solve(M).map((d, i) => q[i] + d);
  }
  return lean(q[0], q[1]);
}
// every part (material) of each wheel centred on the axle: the middle of its extent across it (y, z
// about the node's origin, the hub), as every part is a ring or an evenly spaced pattern
for (const c of ['FL', 'FR', 'RL', 'RR']) {
  const n = top.find((x) => x.name === `wheel${c}`);
  if (!n) continue;
  const byMat = new Map(), byTris = new Map();
  const walk = (k, m) => {
    for (const p of k.mesh !== undefined ? json.meshes[k.mesh].primitives : []) {
      const mat = json.materials[p.material]?.name ?? '';
      const tris = [], pts = positions({ mesh: k.mesh }, m, [], tris, p);
      byMat.set(mat, [...(byMat.get(mat) ?? []), ...pts]);
      byTris.set(mat, [...(byTris.get(mat) ?? []), ...tris.map((t) => t.map((i) => pts[i]))]);
    }
    for (const ch of k.children ?? []) walk(json.nodes[ch], mul(m, localMatrix(json.nodes[ch])));
  };
  walk({ ...n, translation: undefined }, localMatrix({ ...n, translation: undefined }));
  for (const [mat, pts] of byMat) {
    const off = [1, 2].map((ax) => (Math.min(...pts.map((p) => p[ax])) + Math.max(...pts.map((p) => p[ax]))) / 2);
    check(`wheel${c} ${mat} centred on the axle`, Math.hypot(...off) <= WHEEL_CENTRE, `off by ${off.map((v) => (v * 1000).toFixed(1)).join(', ')} mm`);
    const tilt = wheelAxis(mat, pts, byTris.get(mat));
    if (tilt !== null) check(`wheel${c} ${mat} square to the axle`, tilt <= WHEEL_TILT, `axis ${tilt.toFixed(2)}° off x`);
  }
}
const halfWidth = (pts) => Math.max(...pts.map((p) => Math.abs(p[0])));
const body = top.filter((n) => !n.name.startsWith('wheel')).flatMap((n) => positions(n));
const width = 2 * halfWidth(body);
check('body at most 1.9 m wide', width <= LIMITS.width + 1e-3, `${width.toFixed(3)} m`);
// the front and rear wings, each over all its part nodes (a node standing for several of them)
const group = (ids) => ({ children: json.scenes[json.scene ?? 0].nodes.filter((i) => ids.includes(json.nodes[i].name)) });
const FRONT = ['frontWing', 'frontWingL', 'frontWingR', 'frontFlapL', 'frontFlapR', 'frontEndplateL', 'frontEndplateR'];
const REAR = ['rearWingMount', 'rearWing', 'rearFlap', 'rearEndplateL', 'rearEndplateR'];
const fwPts = positions(group(FRONT));
const fw = [halfWidth(fwPts.filter((p) => p[0] > 0)), halfWidth(fwPts.filter((p) => p[0] < 0))];
const fwSpan = fw[0] + fw[1];
check('front wing span', Math.abs(fwSpan - LIMITS.frontWingSpan) <= 0.01 && Math.abs(fw[0] - fw[1]) < 0.002, `${fwSpan.toFixed(3)} m`);
check('no beam wing node', !names.some((n) => /beam/i.test(n)));
const rwNode = group(REAR);
const rw = positions(rwNode);
const beam = rw.filter(([x, y]) => Math.abs(x) > 0.1 && Math.abs(x) < 0.38 && y < LIMITS.beamTop);
check('no beam wing geometry', rw.length > 0 && beam.length === 0, `${beam.length} rear wing vertices in the beam wing's place`);
// three elements: the loose parts of the rear wing that span the section RW_SECTION out from
// the centre line, on the left
const elements = looseParts(rwNode).filter((pts) => {
  const xs = pts.map((p) => p[0]);
  return Math.min(...xs) < LIMITS.rwSection && Math.max(...xs) > LIMITS.rwSection;
});
check('rear wing has three elements', elements.length === LIMITS.rearElements, `${elements.length}`);
// stacked up and back, each clear of the one before (the slot)
const rise = elements.map((pts) => Math.max(...pts.map((p) => p[1]))).sort((a, b) => a - b);
check('rear wing elements stacked', rise.every((y, i) => i === 0 || y > rise[i - 1] + 0.01), rise.map((y) => y.toFixed(3)).join(' < '));
const rwHalf = [halfWidth(rw.filter((p) => p[0] > 0)), halfWidth(rw.filter((p) => p[0] < 0))];
check('rear wing span', rwHalf.every((h) => Math.abs(h - LIMITS.rearWingHalf) <= 0.006), rwHalf.map((h) => h.toFixed(3)).join(' / '));
// the endplates: the rear wing's loose parts out past 0.4 m that are thin across (one a side)
const plates = looseParts(rwNode).filter((pts) => {
  const xs = pts.map((p) => Math.abs(p[0]));
  return Math.min(...xs) > 0.4 && Math.max(...xs) - Math.min(...xs) < 0.03;
});
const bounds = (pts, c) => [Math.min(...pts.map((p) => p[c])), Math.max(...pts.map((p) => p[c]))];
const sides = [1, -1].map((s) => plates.filter((pts) => pts[0][0] * s > 0));
check('rear wing has an endplate each side', sides.every((p) => p.length === 1), sides.map((p) => p.length).join(' / '));
// the main plane: the lowest element; its underside where it meets the plates
const byHeight = [...elements].sort((a, b) => bounds(a, 1)[0] - bounds(b, 1)[0]);
const main = byHeight[0] ?? [];
const mainUnder = main.length ? bounds(main.filter((p) => Math.abs(p[0]) > 0.4), 1)[0] : NaN;
const feet = sides.map((p) => (p[0] ? bounds(p[0], 1)[0] : NaN));
check('rear endplates end just under the main plane', feet.every((f) => mainUnder - f >= LIMITS.plateFoot[0] && mainUnder - f <= LIMITS.plateFoot[1]),
  `feet ${feet.map((f) => f.toFixed(3)).join(' / ')} m up, main plane underside ${mainUnder.toFixed(3)} m`);
// every element inside the plates: on each side it ends at the plate's inner face (reaching at
// most plateInset into it, never short of it), and it lies within the plate's outline
for (const [k, s] of [1, -1].entries()) {
  const plate = sides[k][0];
  if (!plate) continue;
  const inner = bounds(plate, 0)[s > 0 ? 0 : 1] * s;
  const py = bounds(plate, 1), pz = bounds(plate, 2);
  elements.forEach((el, e) => {
    const half = el.filter((p) => p[0] * s > 0);
    const tip = Math.max(...half.map((p) => p[0] * s));
    const [y0, y1] = bounds(half, 1), [z0, z1] = bounds(half, 2);
    const side = s > 0 ? 'left' : 'right';
    check(`rear wing element ${e + 1} ends at the ${side} plate`, tip >= inner - 1e-3 && tip <= inner + LIMITS.plateInset,
      `tip ${tip.toFixed(4)} m, plate inner face ${inner.toFixed(4)} m`);
    check(`rear wing element ${e + 1} inside the ${side} plate's outline`, y0 >= py[0] && y1 <= py[1] && z0 >= pz[0] && z1 <= pz[1],
      `y ${y0.toFixed(3)}..${y1.toFixed(3)} in ${py[0].toFixed(3)}..${py[1].toFixed(3)}, z ${z0.toFixed(3)}..${z1.toFixed(3)} in ${pz[0].toFixed(3)}..${pz[1].toFixed(3)}`);
  });
}
// the chords (the longest stretch across the element in the side view, away from the centre
// line and the plates): the main plane about half of the three's total
const chord = (pts) => {
  const sec = pts.filter((p) => Math.abs(p[0]) > 0.1 && Math.abs(p[0]) < 0.45);
  let best = 0;
  for (const a of sec) for (const b of sec) best = Math.max(best, Math.hypot(a[1] - b[1], a[2] - b[2]));
  return best;
};
const chords = byHeight.map(chord);
const share = chords[0] / chords.reduce((a, b) => a + b, 0);
check('rear wing main plane about half the chord', share >= LIMITS.mainShare[0] && share <= LIMITS.mainShare[1],
  `chords ${chords.map((c) => c.toFixed(3)).join(' / ')} m, main plane ${(share * 100).toFixed(0)}%`);
const foot = Math.min(...feet);

// every split part within its bounds. In the glTF frame (x left, y up, z forward); BOXES and
// PARTS are x forward, y left, h up. TOL: how far past its box a part may reach forward or back
// (m) and how far above its top (the file's endplates stand taller than the code car's, whose
// height the boxes are fitted to). The file's rear wing sits further forward than the code car's
// (whose box starts 0.8 m behind the rear axle): it is held between the rear axle and the box's
// back instead, with the box's span and heights.
const box = (name) => BOXES.find((b) => b.name === name);
const TOL = { along: 0.1, up: 0.15, side: 0.002 };
const floorPts = PARTS.filter((p) => p.part === 'floor').flatMap((p) => p.pts);
const rearAxle = Math.max(...WHEELS.filter((w) => w.x < 0).map((w) => w.x));
const BOUNDS = {
  frontWing: { x: [-FRONT_WING.hinge, FRONT_WING.hinge], z: [box('wingL').x0 - TOL.along, box('wingL').x1 + TOL.along], y: [0, box('wingL').h1 + TOL.up] },
  ...Object.fromEntries(['L', 'R'].flatMap((k) => {
    const b = box(`wing${k}`), s = k === 'L' ? 1 : -1;
    const across = (a0, a1) => (s > 0 ? [a0, a1] : [-a1, -a0]);
    const z = [b.x0 - TOL.along, b.x1 + TOL.along], y = [0, b.h1 + TOL.up];
    return [
      [`frontWing${k}`, { x: across(FRONT_WING.hinge, FRONT_WING.span + 0.05), z, y }],
      [`frontFlap${k}`, { x: across(FRONT_WING.hinge, FRONT_WING.span + 0.05), z, y }],
      [`frontEndplate${k}`, { x: across(FRONT_WING.span, Math.abs(s > 0 ? b.y1 : b.y0)), z, y }],
    ];
  })),
  ...Object.fromEntries(['rearWing', 'rearFlap', 'rearEndplateL', 'rearEndplateR'].map((id) => {
    const b = box('rearWing'), half = REAR_WING.span + REAR_WING.plate;
    const x = id === 'rearEndplateL' ? [REAR_WING.span - 0.01, half] : id === 'rearEndplateR' ? [-half, -REAR_WING.span + 0.01] : [-half, half];
    return [id, { x, z: [b.x0, rearAxle], y: [b.h0, b.h1] }];
  })),
  rearWingMount: { x: [-0.1, 0.1], z: [box('gearbox').x0, box('gearbox').x1], y: [box('gearbox').h0, box('rearWing').h1] },
  floor: { x: [box('body').y0, box('body').y1], z: [box('body').x0 - TOL.along, box('nose').x1], y: [0, 0.15] },
  ...Object.fromEntries(['L', 'R'].map((k) => {
    const s = k === 'L' ? 1 : -1, ys = floorPts.map(([, y]) => y * s).filter((y) => y > 0), xs = floorPts.map(([x]) => x);
    const out = Math.max(...ys);
    return [`floorEdge${k}`, { x: s > 0 ? [0, out] : [-out, 0], z: [Math.min(...xs) - TOL.along, Math.max(...xs) + TOL.along], y: [0, 0.15] }];
  })),
  diffuser: { x: [box('gearbox').y0, box('gearbox').y1], z: [box('gearbox').x0, box('gearbox').x1], y: [box('gearbox').h0, box('gearbox').h1] },
};
for (const id of SPLIT) {
  const pts = positions(top.find((n) => n.name === id) ?? {});
  const b = BOUNDS[id];
  const got = [0, 1, 2].map((c) => [Math.min(...pts.map((p) => p[c])), Math.max(...pts.map((p) => p[c]))]);
  const want = [b.x, b.y, b.z];
  const ok = pts.length > 0 && got.every(([a, c], i) => a >= want[i][0] - TOL.side && c <= want[i][1] + TOL.side);
  check(`${id} within its bounds`, ok, ['x', 'y', 'z'].map((a, i) => `${a} ${got[i].map((v) => v.toFixed(3)).join('..')} in ${want[i].map((v) => v.toFixed(3)).join('..')}`).join(', '));
}

// triangles and size
let tris = 0;
for (const m of json.meshes) for (const p of m.primitives) tris += (p.indices !== undefined ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count) / 3;
check('triangles within budget', tris <= BUDGET.triangles, `${tris}`);
check('file size within budget', size <= BUDGET.bytes, `${size}`);

// the far levels of detail beside the file
const meshTris = (j, n) => (n.mesh !== undefined ? j.meshes[n.mesh].primitives : []).reduce((t, p) => t + (p.indices !== undefined ? j.accessors[p.indices].count : j.accessors[p.attributes.POSITION].count) / 3, 0)
  + (n.children ?? []).reduce((t, c) => t + meshTris(j, j.nodes[c]), 0);
const matNames = (j, n, out = new Set()) => {
  for (const p of n.mesh !== undefined ? j.meshes[n.mesh].primitives : []) out.add(j.materials[p.material]?.name);
  for (const c of n.children ?? []) matNames(j, j.nodes[c], out);
  return out;
};
const lodLines = [];
for (const [i, share] of LOD_SHARE.entries()) {
  const lf = file.replace(/\.glb$/, `-lod${i + 1}.glb`), tag = `level ${i + 1}`;
  let lg;
  try {
    lg = readFileSync(lf);
  } catch {
    check(`${tag} file there`, false, lf.replace(root + '/', ''));
    continue;
  }
  const lj = JSON.parse(lg.subarray(20, 20 + lg.readUInt32LE(12)).toString());
  const lcr = lj.asset?.copyright ?? '';
  check(`${tag} credit`, lcr === cr && /CC BY 4\.0/.test(lj.asset?.extras?.license ?? '') && !!lj.asset?.extras?.changes, lcr);
  const lbad = [...(lj.extensionsUsed ?? []), ...(lj.extensionsRequired ?? [])].filter((e) => !ALLOWED_EXT.includes(e));
  check(`${tag} extensions need no WebAssembly`, lbad.length === 0, lbad.join(', '));
  const ltop = lj.scenes[lj.scene ?? 0].nodes.map((k) => lj.nodes[k]);
  check(`${tag} has the same nodes`, ltop.map((n) => n.name).sort().join() === [...names].sort().join(), ltop.map((n) => n.name).join(', '));
  for (const n of top) {
    const l = ltop.find((x) => x.name === n.name);
    if (!l) continue;
    const t0 = n.translation ?? [0, 0, 0], t1 = l.translation ?? [0, 0, 0];
    check(`${tag} ${n.name} where the near one is`, t0.every((v, k) => Math.abs(v - t1[k]) < 1e-6) && (l.extras?.livery ?? null) === (n.extras?.livery ?? null));
    const lm = [...matNames(lj, l)].filter((m) => !matNames(json, n).has(m));
    check(`${tag} ${n.name} in the near one's materials`, lm.length === 0, lm.join(', '));
  }
  const lt = ltop.reduce((t, n) => t + meshTris(lj, n), 0), ls = statSync(lf).size;
  check(`${tag} at most ${share} of the triangles`, lt <= share * tris, `${lt} of ${tris}`);
  check(`${tag} file size within budget`, ls <= LOD_BYTES, `${ls}`);
  lodLines.push(`${lf.replace(root + '/', '')}: ${ls} bytes, ${lt} triangles`);
}

// the source model stays out of git
let tracked = '';
try {
  tracked = execFileSync('git', ['ls-files', 'f1-2025-mclaren-mcl39', '*.blend'], { cwd: root }).toString().trim();
} catch { /* not a git checkout */ }
check('source model not committed', tracked === '', tracked);

console.log(`body ${width.toFixed(3)} m wide without the wheels, front wing span ${fwSpan.toFixed(3)} m, rear wing span `
  + `${(rwHalf[0] + rwHalf[1]).toFixed(3)} m with ${elements.length} elements (chords ${chords.map((c) => c.toFixed(3)).join(' / ')} m), `
  + `its endplates ending ${foot.toFixed(3)} m up, ${(mainUnder - foot).toFixed(3)} m under the main plane`);
console.log(`${file.replace(root + '/', '')}: ${size} bytes, ${tris} triangles, ${json.meshes.length} meshes, `
  + `${json.meshes.reduce((s, m) => s + m.primitives.length, 0)} primitives, ${json.materials.length} materials, ${json.images?.length ?? 0} images`);
for (const l of lodLines) console.log(l);
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
