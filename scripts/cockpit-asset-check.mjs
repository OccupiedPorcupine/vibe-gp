// Checks of the driver view's steering wheel and arms (public/models/cockpit.glb and
// hands-*.webp, built by tools/cockpit-asset/, read by src/wheel.js):
//
//   node scripts/cockpit-asset-check.mjs
//
// - the credit (MakeHuman, CC0) is in the file's asset.copyright
// - no extension that needs a WebAssembly decoder (Meshopt, Draco, KTX2): the GitHub Pages
//   build's Content Security Policy doesn't allow WebAssembly
// - the wheel's parts src/wheel.js paints by material name (carbon, rubber, face, screen, caps,
//   trim), and the face and screen with their uvs (the canvases are drawn onto them)
// - one skinned mesh of arms on six joints (upper, fore and hand, _L and _R), with uvs and the
//   tint colour; every vertex weighted to one side's joints only (a stray weight to the other
//   arm's pulls the mesh apart as soon as the arms move)
// - wheel and arms within TRIANGLES, the file within BYTES
// - the arms' textures are WebP, square, at most 1024 px, each within its byte budget; the colour
//   one with an alpha channel (the mask of the gloves' trim and stitching src/wheel.js tints)
// - none of the tool's sources (MPFB, the .blend) are in the repo
//
// Exits non-zero if any check fails.
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadGlb } from './lib/glb.mjs';

const root = resolve(import.meta.dirname, '..');
const TRIANGLES = 20000;
const BYTES = 600_000;
const TEXTURES = { 'hands-albedo.webp': 350_000, 'hands-normal.webp': 400_000 };
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};

const file = resolve(root, 'public/models/cockpit.glb');
const { json, bin } = loadGlb(file);
check(/MakeHuman/.test(json.asset?.copyright ?? '') && /CC0/.test(json.asset.copyright), 'the credit (MakeHuman, CC0) is in asset.copyright');
const wasm = (json.extensionsUsed ?? []).filter((e) => /meshopt|draco|KHR_texture_basisu/i.test(e));
check(wasm.length === 0, `no extension that needs a WebAssembly decoder${wasm.length ? `: ${wasm.join(', ')}` : ''}`);

const SIZES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const GET = { 5121: 'getUint8', 5123: 'getUint16', 5125: 'getUint32' };
/** An accessor's values: an array of arrays of its components (normalized ones scaled to 0..1). */
function read(index) {
  const a = json.accessors[index], bv = json.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], size = SIZES[a.componentType];
  const stride = bv.byteStride ?? n * size, off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const view = new DataView(bin.buffer, bin.byteOffset + off);
  const get = GET[a.componentType], max = { 5121: 255, 5123: 65535 }[a.componentType];
  return Array.from({ length: a.count }, (_, i) => Array.from({ length: n }, (_, c) => {
    const v = view[get](i * stride + c * size, true);
    return a.normalized ? v / max : v;
  }));
}
const triangles = (p) => (p.indices !== undefined ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count) / 3;

let wheelTris = 0, armTris = 0;
const byMaterial = new Map();
const skinned = json.nodes.filter((n) => n.skin !== undefined && n.mesh !== undefined);
for (const n of json.nodes.filter((x) => x.mesh !== undefined && x.skin === undefined)) {
  for (const p of json.meshes[n.mesh].primitives) {
    const name = json.materials?.[p.material]?.name ?? '';
    byMaterial.set(name, [...(byMaterial.get(name) ?? []), p]);
    wheelTris += triangles(p);
  }
}
for (const m of ['carbon', 'rubber', 'face', 'screen', 'caps', 'trim']) check(byMaterial.has(m), `the wheel has its ${m} part`);
for (const m of ['face', 'screen']) check((byMaterial.get(m) ?? []).every((p) => p.attributes.TEXCOORD_0 !== undefined), `the ${m} has uvs for its canvas`);
check((byMaterial.get('caps') ?? []).every((p) => p.attributes.COLOR_0 !== undefined), 'the button caps have their colours');

check(skinned.length === 1, `one skinned mesh of arms (${skinned.length})`);
if (skinned.length === 1) {
  const skin = json.skins[skinned[0].skin];
  const joints = skin.joints.map((j) => json.nodes[j].name);
  const want = ['upper', 'fore', 'hand'].flatMap((b) => [`${b}_L`, `${b}_R`]);
  check(want.every((j) => joints.includes(j)) && joints.length === 6, `the arms' joints are ${want.join(', ')} (${joints.join(', ')})`);
  for (const p of json.meshes[skinned[0].mesh].primitives) {
    armTris += triangles(p);
    check(p.attributes.TEXCOORD_0 !== undefined && p.attributes.COLOR_0 !== undefined, "the arms have uvs and the tint's colour");
    const J = read(p.attributes.JOINTS_0), Wt = read(p.attributes.WEIGHTS_0);
    let mixed = 0;
    J.forEach((js, i) => {
      const sides = new Set(js.filter((_, k) => Wt[i][k] > 0.01).map((j) => joints[j].slice(-1)));
      if (sides.size > 1) mixed++;
    });
    check(mixed === 0, `every arm vertex weighted to one side's joints only (${mixed} of ${J.length} aren't)`);
  }
}
check(wheelTris + armTris <= TRIANGLES, `triangles: wheel ${wheelTris} + arms ${armTris} = ${wheelTris + armTris} (at most ${TRIANGLES})`);
const bytes = statSync(file).size;
check(bytes <= BYTES, `cockpit.glb ${bytes} bytes (at most ${BYTES})`);

/** { width, height } of a WebP file, or null if it isn't one. */
function webpSize(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), alpha: (buf[20] & 0x10) !== 0 };
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff), alpha: ((b >> 28) & 1) === 1 };
  }
  if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  return null;
}
for (const [name, budget] of Object.entries(TEXTURES)) {
  const buf = readFileSync(resolve(root, 'public/models', name));
  const s = webpSize(buf);
  check(s && s.width === s.height && s.width <= 1024, `${name} is WebP, square, at most 1024 px${s ? ` (${s.width}x${s.height})` : ''}`);
  check(buf.length <= budget, `${name} ${buf.length} bytes (at most ${budget})`);
  if (name === 'hands-albedo.webp') check(!!s?.alpha, `${name} has the trim's mask in its alpha`);
}

const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
const sources = tracked.filter((f) => /\.blend1?$|mpfb|makehuman/i.test(f) && !f.startsWith('tools/') && !f.startsWith('scripts/'));
check(sources.length === 0, `none of the tool's sources in the repo${sources.length ? `: ${sources.join(', ')}` : ''}`);

console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
