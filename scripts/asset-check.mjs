// Checks of the car body model file (public/models/car-2026.glb, src/carAsset.js, issue #364):
//
//   node scripts/asset-check.mjs [file.glb]
//
// - the credit (CC BY 4.0, shunqi) is in the file's asset.copyright and asset.extras
// - no extension that needs a WebAssembly decoder (Meshopt, Draco, KTX2): the GitHub Pages
//   build's Content Security Policy doesn't allow WebAssembly
// - every node is a car.parts id (src/carParts.js) or one of the few that ride on one, and the
//   painted ones say which livery part paints them
// - the wheel nodes sit on the wheel centres of src/car.js WHEELS (within 1 mm)
// - the 2026 shape (stage 2): the body without its wheels at most 1.9 m wide (the wheels sit
//   on the game's track, src/car.js WHEELS), the front wing FRONT_WING_SPAN across its
//   endplates, and no beam wing (no node of that name, nothing of the rear wing between the
//   swan neck and the endplates below the main plane)
// - the rear wing (stage 2): three elements (main plane and two flaps, each clear of the one
//   before), the code car's span (±0.51 m), and the endplates ending a little under the main plane
// - triangles and file size within budget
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

const root = resolve(import.meta.dirname, '..');
const file = resolve(root, process.argv[2] ?? 'public/models/car-2026.glb');
const BUDGET = { bytes: 1.5e6, triangles: 72000 };
// the 2026 shape: overall width (m, without the wheels), front wing span over the endplates
// (src/damage.js PARTS: endplates at ±0.94), and the height under which the rear wing has
// nothing between its swan neck and endplates (the beam wing's place, under the main plane)
// and the rear wing: elements across the section rwSection out (main plane and two flaps), its
// half-span (src/carBody.js REAR_WING span 0.5 + the plate, damage.js PARTS ±0.51), and how
// high its endplates end (a little under the main plane, whose underside is ~0.81 m up)
const LIMITS = { width: 1.9, frontWingSpan: 1.88, beamTop: 0.52, rwSection: 0.2, rearElements: 3, rearWingHalf: 0.51, endplateFoot: 0.74 };
const EXTRA_NODES = ['cockpit', 'headrest']; // not parts: they ride on the survival cell
const ALLOWED_EXT = ['KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_materials_clearcoat', 'EXT_texture_webp'];
// the parts the file covers in stage 1 (stage 3 adds the rest)
const EXPECTED = ['nose', 'survivalCell', 'sidepodL', 'sidepodR', 'engineCover', 'floor', 'halo', 'mirrorL', 'mirrorR',
  'frontWingL', 'frontWingR', 'rearWing', 'gearbox', 'suspensionFL', 'suspensionFR', 'suspensionRL', 'suspensionRR',
  'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'];
const PAINTED = ['nose', 'survivalCell', 'sidepodL', 'sidepodR', 'engineCover', 'floor', 'halo', 'mirrorL', 'mirrorR', 'frontWingL', 'frontWingR', 'rearWing'];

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
function positions(node, parent = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], out = [], tris = null) {
  const m = mul(parent, localMatrix(node));
  for (const p of node.mesh !== undefined ? json.meshes[node.mesh].primitives : []) {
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
  for (const c of node.children ?? []) positions(json.nodes[c], m, out, tris);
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
const halfWidth = (pts) => Math.max(...pts.map((p) => Math.abs(p[0])));
const body = top.filter((n) => !n.name.startsWith('wheel')).flatMap((n) => positions(n));
const width = 2 * halfWidth(body);
check('body at most 1.9 m wide', width <= LIMITS.width + 1e-3, `${width.toFixed(3)} m`);
const fw = ['frontWingL', 'frontWingR'].map((id) => halfWidth(positions(top.find((n) => n.name === id) ?? {})));
const fwSpan = fw[0] + fw[1];
check('front wing span', Math.abs(fwSpan - LIMITS.frontWingSpan) <= 0.01 && Math.abs(fw[0] - fw[1]) < 0.002, `${fwSpan.toFixed(3)} m`);
check('no beam wing node', !names.some((n) => /beam/i.test(n)));
const rw = positions(top.find((n) => n.name === 'rearWing') ?? {});
const beam = rw.filter(([x, y]) => Math.abs(x) > 0.1 && Math.abs(x) < 0.38 && y < LIMITS.beamTop);
check('no beam wing geometry', rw.length > 0 && beam.length === 0, `${beam.length} rear wing vertices in the beam wing's place`);
// three elements: the loose parts of the rear wing that span the section RW_SECTION out from
// the centre line, on the left (the main plane is one with the endplates; each flap is its own)
const rwNode = top.find((n) => n.name === 'rearWing') ?? {};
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
const foot = Math.min(...rw.filter((p) => Math.abs(p[0]) > 0.3).map((p) => p[1]));
check('rear endplates end just under the main plane', foot >= LIMITS.endplateFoot - 0.005 && foot < LIMITS.endplateFoot + 0.05, `${foot.toFixed(3)} m up`);

// triangles and size
let tris = 0;
for (const m of json.meshes) for (const p of m.primitives) tris += (p.indices !== undefined ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count) / 3;
check('triangles within budget', tris <= BUDGET.triangles, `${tris}`);
check('file size within budget', size <= BUDGET.bytes, `${size}`);

// the source model stays out of git
let tracked = '';
try {
  tracked = execFileSync('git', ['ls-files', 'f1-2025-mclaren-mcl39', '*.blend'], { cwd: root }).toString().trim();
} catch { /* not a git checkout */ }
check('source model not committed', tracked === '', tracked);

console.log(`body ${width.toFixed(3)} m wide without the wheels, front wing span ${fwSpan.toFixed(3)} m, rear wing span `
  + `${(rwHalf[0] + rwHalf[1]).toFixed(3)} m with ${elements.length} elements, its endplates ending ${foot.toFixed(3)} m up`);
console.log(`${file.replace(root + '/', '')}: ${size} bytes, ${tris} triangles, ${json.meshes.length} meshes, `
  + `${json.meshes.reduce((s, m) => s + m.primitives.length, 0)} primitives, ${json.materials.length} materials, ${json.images?.length ?? 0} images`);
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
