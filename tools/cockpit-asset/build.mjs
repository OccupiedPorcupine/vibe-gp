// Builds the driver view's steering wheel and the driver's gloved hands and arms for src/wheel.js:
// public/models/cockpit.glb, public/models/hands-albedo.webp and hands-normal.webp.
//
//   node tools/cockpit-asset/build.mjs [--cache=DIR] [--keep]
//
// 1. Downloads MPFB 2.0.18, MakeHuman for Blender (GPL-3.0; pinned URL, checked against its
//    SHA-256) into DIR (default ~/.cache/vibe-gp-scenery, shared with the crowd's build). It
//    isn't in the repo, and none of its code ships with the game: only the arms it makes, from
//    MakeHuman's base mesh and default rig, which are CC0 (see the README's Credits).
// 2. A throwaway Blender user folder (BLENDER_USER_RESOURCES in a temp dir) with MPFB installed.
// 3. Blender (headless, factory settings, run from an empty temp dir) runs build_cockpit.py with
//    src/wheelLayout.js: models the wheel to the layout (carbon body, sculpted rubber grips,
//    raised display bezel, buttons, knurled rotaries, paddles, hub), makes the left arm (shoulder
//    to fingertips) with its fingers curled round the left grip and the thumb on the face, a
//    glove and race-suit sleeve over it, bakes their colour and normal map into one 1024 x 1024
//    texture set, mirrors it for the right arm, rigs both (upper arm, forearm, hand), and exports.
// 4. gltfpack quantizes the vertex data (KHR_mesh_quantization, which three's GLTFLoader reads
//    natively; no Meshopt / Draco / KTX2: those need WebAssembly decoders, which the GitHub Pages
//    build's Content Security Policy doesn't allow), keeping the names; the credit goes into the
//    file's asset.copyright and extras. cwebp encodes the textures as WebP.
//
// Needs Blender 4.2+ (BLENDER=path, default the macOS app), cwebp (CWEBP=path, default from PATH),
// npx (fetches gltfpack 1.3) and network access for the first run.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as LAYOUT from '../../src/wheelLayout.js';

const args = process.argv.slice(2);
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const root = resolve(import.meta.dirname, '../..');
const BLENDER = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
const CWEBP = process.env.CWEBP ?? 'cwebp';
const cache = resolve(opt.cache ?? join(homedir(), '.cache/vibe-gp-scenery'));

const MPFB = {
  file: 'add-on-mpfb-v2.0.18.zip',
  url: 'https://extensions.blender.org/download/sha256:c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad/add-on-mpfb-v2.0.18.zip',
  sha256: 'c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad',
};
const CREDIT = {
  copyright: 'Arms made with MPFB from the MakeHuman base mesh and rig (CC0 1.0, the MakeHuman team); wheel modelled for Vibe GP',
  extras: {
    sources: 'MakeHuman base mesh and default rig, via MPFB 2.0.18 (https://extensions.blender.org/add-ons/mpfb/)',
    license: 'CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/)',
    changes: 'the left arm cut from the body, fingers curled round the wheel grip, a glove and sleeve added over the skin and '
      + 'textured procedurally, mirrored for the right arm, rigged with three bones a side: tools/cockpit-asset/build_cockpit.py',
  },
};

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function fetchMpfb() {
  const dir = join(cache, 'mpfb');
  const file = join(dir, MPFB.file);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file) || sha256(file) !== MPFB.sha256) {
    console.log(`downloading ${MPFB.url}`);
    const res = await fetch(MPFB.url, { headers: { 'User-Agent': 'vibe-gp-asset-tool' } });
    if (!res.ok) throw new Error(`${MPFB.url}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  }
  const got = sha256(file);
  if (got !== MPFB.sha256) {
    rmSync(file);
    throw new Error(`${MPFB.file}: SHA-256 ${got}, expected ${MPFB.sha256} (removed)`);
  }
  return file;
}

/** The .glb's JSON chunk and binary chunk. */
function readGlb(file) {
  const b = readFileSync(file);
  const jl = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + jl).toString()), bin: b.subarray(20 + jl + 8) };
}

function writeGlb(file, json, bin) {
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  const total = 12 + 8 + js.length + 8 + bin.length;
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
  jh.writeUInt32LE(js.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  writeFileSync(file, Buffer.concat([head, jh, js, bh, bin]));
}

const mpfb = await fetchMpfb();
const tmp = mkdtempSync(join(tmpdir(), 'cockpit-asset-'));
try {
  const userres = join(tmp, 'blender-user');
  const work = join(tmp, 'work'); // Blender's working folder: empty
  const out = join(tmp, 'out');
  mkdirSync(work);
  const env = { ...process.env, BLENDER_USER_RESOURCES: userres };
  delete env.PYTHONPATH;
  delete env.PYTHONHOME;
  const blender = (a) => execFileSync(BLENDER, ['--background', '--factory-startup', ...a], { cwd: work, env, stdio: ['ignore', 'ignore', 'inherit'] });
  blender(['-c', 'extension', 'install-file', '-r', 'user_default', '-e', mpfb]);
  const layout = join(tmp, 'layout.json');
  writeFileSync(layout, JSON.stringify(Object.fromEntries(Object.entries(LAYOUT).filter(([, v]) => typeof v !== 'function'))));
  blender(['--python', join(import.meta.dirname, 'build_cockpit.py'), '--', '--layout', layout, '--out', out]);

  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
  const models = join(root, 'public/models');
  const glb = join(models, 'cockpit.glb');
  // -kn keep the named nodes (the bones, the wheel's parts), -km the materials (src/wheel.js
  // finds the parts by them), -kv the uvs (the materials that use them are src/wheel.js's, not
  // the file's), and as floats (-vtf: quantized, they'd need the file's texture transforms to
  // undo it); -vc 8: the colours (the buttons, the arms' tint masks) in bytes
  execFileSync('npx', ['--yes', 'gltfpack@1.3', '-i', join(out, 'cockpit.glb'), '-o', glb, '-kn', '-km', '-kv', '-vtf', '-vc', '8'], { stdio: 'inherit' });
  const { json, bin } = readGlb(glb);
  json.asset = { ...json.asset, ...CREDIT };
  writeGlb(glb, json, bin);
  const albedo = join(models, 'hands-albedo.webp'), normal = join(models, 'hands-normal.webp');
  // (-exact: the colour under the alpha, the team accent's mask, is kept)
  execFileSync(CWEBP, ['-quiet', '-q', '88', '-m', '6', '-sharp_yuv', '-exact', '-alpha_q', '70', join(out, 'hands-albedo.png'), '-o', albedo]);
  execFileSync(CWEBP, ['-quiet', '-q', '92', '-m', '6', join(out, 'hands-normal.png'), '-o', normal]);
  for (const f of [glb, albedo, normal]) console.log(`${f}: ${statSync(f).size} bytes`);
  console.log(`triangles: wheel ${Object.values(report.wheel_tris).reduce((a, b) => a + b, 0)}, arms ${report.arms_tris}, total ${report.total_tris}`);
  console.log(`fist radius ${report.fist_radius} m, forearm ${report.fore} m, upper arm ${report.upper} m`);
  if ('keep' in opt) console.log(`kept the build in ${out}`);
} finally {
  if (!('keep' in opt)) rmSync(tmp, { recursive: true, force: true });
}
