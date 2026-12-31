// Builds public/models/car-2026.glb, the car body for src/carAsset.js (issue #364), from the
// source model, which is not in the repo (CC BY 4.0, by shunqi; see the README's Credits):
//
//   node tools/car-asset/build.mjs <source .blend> [--out=public/models/car-2026.glb] [--budget=70000]
//
// Also writes the far levels of detail beside it (car-2026-lod1.glb, car-2026-lod2.glb: the same
// nodes simplified by gltfpack (LODS), src/carAsset.js draws them on cars further
// away), each a file of its own so the main one keeps its budget (scripts/asset-check.mjs).
//
// 1. Blender (headless) runs build_car_glb.py: into the car frame, cut into parts, livery
//    stripped, decimated, textures down to size, a plain .glb (in a temp folder).
// 2. gltfpack quantizes the vertex data (KHR_mesh_quantization, which three's GLTFLoader reads
//    natively). No Meshopt / Draco / KTX2: those need WebAssembly decoders, which the GitHub
//    Pages build's Content Security Policy doesn't allow. Named nodes, materials and extras kept.
// 3. The credit goes back into the file's asset.copyright and asset.extras (gltfpack drops it).
//
// Needs Blender (BLENDER=path, default the macOS app) and npx (fetches gltfpack 1.3).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const args = process.argv.slice(2);
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const [src] = args.filter((a) => !a.startsWith('--'));
if (!src) throw new Error('usage: node tools/car-asset/build.mjs <source .blend>');
const root = resolve(import.meta.dirname, '../..');
const out = resolve(root, opt.out ?? 'public/models/car-2026.glb');
const BLENDER = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
// the far levels (src/car.js LOD_NEAR / LOD_MID: 60 m and 150 m away): gltfpack's simplifier
// to a share of the triangles within an error limit (share of the car's size; gltfpack's default
// 1% for the first, 5% for the second). -sa (to the share whatever the error) folds the wings.
const LODS = [['-si', '0.25'], ['-si', '0.08', '-se', '0.05']];

const tmp = mkdtempSync(join(tmpdir(), 'car-asset-'));
try {
  const raw = join(tmp, 'car.glb'), packed = join(tmp, 'car-packed.glb'), report = join(tmp, 'report.json');
  execFileSync(BLENDER, ['--background', '--factory-startup', resolve(src), '--python', join(import.meta.dirname, 'build_car_glb.py'), '--',
    '--out', raw, '--report', report, '--budget', opt.budget ?? '70000', ...(opt['bake-mesh'] ? ['--bake-mesh', resolve(opt['bake-mesh'])] : [])],
    { stdio: ['ignore', 'ignore', 'inherit'] });
  const rep = JSON.parse(readFileSync(report, 'utf8'));
  execFileSync('npx', ['--yes', 'gltfpack@1.3', '-i', raw, '-o', packed, '-kn', '-km', '-ke'], { stdio: 'inherit' });
  const credit = JSON.parse(readFileSync(raw).subarray(20, 20 + readFileSync(raw).readUInt32LE(12)).toString()).asset.copyright;
  const lods = LODS.map((r, i) => {
    const file = join(tmp, `car-lod${i + 1}.glb`);
    execFileSync('npx', ['--yes', 'gltfpack@1.3', '-i', raw, '-o', file, '-kn', '-km', '-ke', ...r], { stdio: 'inherit' });
    return file;
  });
  const asset = {
    copyright: credit,
    extras: {
      source: 'https://sketchfab.com/3d-models/f1-2025-mclaren-mcl39-c6194270002b401bb25be7e35ab56e34',
      author: 'shunqi',
      license: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)',
      changes: 'moved to the Vibe GP car frame and dimensions, wheels rescaled to 2026 tyre sizes and their parts squared and centred on the axle, front wheel covers removed and spokes, barrel and hub added to the open front rims, cut into parts, '
        + 'livery removed, 2025 front-wheel winglets and the normal maps removed, reshaped towards 2026 (beam wing removed, '
        + 'rear wing rebuilt with three elements (main plane and two copies of the flap, 50/25/25 of the chord, slotted) on a 1.02 m span between new endplates, '
        + 'the original endplates and flap tips removed, front wing endplate '
        + 'winglets removed, front wing narrowed to 1.794 m, suspension brought in to the 1.525 m track, floor and lower bodywork narrowed), the wings and the floor cut into '
        + 'their parts (wing halves, flaps, endplates, floor edges, diffuser) with the cuts capped, decimated, textures reduced: '
        + 'tools/car-asset/build_car_glb.py',
    },
  };
  writeFileSync(out, withAsset(readFileSync(packed), asset));
  console.log(`${out}: ${statSync(out).size} bytes, ${rep.after} triangles (source ${rep.before}); reshape ${JSON.stringify(rep.reshape)}`);
  lods.forEach((file, i) => {
    const to = out.replace(/\.glb$/, `-lod${i + 1}.glb`);
    writeFileSync(to, withAsset(readFileSync(file), { ...asset, extras: { ...asset.extras, changes: `${asset.extras.changes}; simplified (gltfpack ${LODS[i].join(' ')}), a far level of detail` } }));
    console.log(`${to}: ${statSync(to).size} bytes`);
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

/** The .glb with its JSON chunk's `asset` given these fields (chunks re-padded). */
function withAsset(glb, fields) {
  const jsonLen = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLen).toString());
  json.asset = { ...json.asset, ...fields };
  let text = Buffer.from(JSON.stringify(json));
  const pad = (4 - (text.length % 4)) % 4;
  text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
  const rest = glb.subarray(20 + jsonLen); // the BIN chunk, header and all
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); // 'glTF'
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + rest.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  return Buffer.concat([head, text, rest]);
}
