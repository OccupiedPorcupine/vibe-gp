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
const BUDGET = { bytes: 1.5e6, triangles: 82000 };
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

console.log(`${file.replace(root + '/', '')}: ${size} bytes, ${tris} triangles, ${json.meshes.length} meshes, `
  + `${json.meshes.reduce((s, m) => s + m.primitives.length, 0)} primitives, ${json.materials.length} materials, ${json.images?.length ?? 0} images`);
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
