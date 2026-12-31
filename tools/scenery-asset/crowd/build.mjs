// Builds the grandstand crowd's impostor atlas (public/scenery/crowd-albedo.webp and
// crowd-mask.webp) and its layout (src/crowdAtlas.js) for src/grandstands.js (issue #438, stage 3):
//
//   node tools/scenery-asset/crowd/build.mjs [--cache=DIR] [--keep]
//
// 1. Downloads the sources (pinned URLs, checked against their SHA-256) into DIR (default
//    ~/.cache/vibe-gp-scenery), each into a folder of its own. None of them goes into the repo:
//    - MPFB 2.0.18, MakeHuman for Blender (GPL-3.0), the tool that makes the people. Only its
//      renders are kept; no MPFB code or data ships with the game.
//    - MakeHuman's system assets and system poses (CC0: bodies, skins, clothes, hair, poses).
//      Only these stock CC0 packs, none of the community assets.
// 2. A throwaway Blender user folder (BLENDER_USER_RESOURCES in a temp dir): MPFB installed
//    there, the asset packs unzipped into its data folder (every entry checked first: no
//    absolute paths, no '..', no links).
// 3. Blender (headless, factory settings, run from the empty temp dir) runs build_crowd.py:
//    24 people, posed for a grandstand seat (most seated, a few cheering or standing), each
//    rendered from 4 angles into a 2048 x 1536 atlas of colour + coverage, and a 1024 x 768
//    one of the mask (shirt, trousers) and normals.
// 4. cwebp encodes the atlas as WebP (the colour lossy, its coverage lossless; the mask and
//    normals lossless). No KTX2 / Basis: those need WebAssembly decoders, which the GitHub
//    Pages build's Content Security Policy doesn't allow.
//
// Needs Blender 4.2+ (BLENDER=path, default the macOS app), cwebp (CWEBP=path, default from
// PATH), unzip, and network access for the first run.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, createWriteStream } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const args = process.argv.slice(2);
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const root = resolve(import.meta.dirname, '../../..');
const BLENDER = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
const CWEBP = process.env.CWEBP ?? 'cwebp';
const cache = resolve(opt.cache ?? join(homedir(), '.cache/vibe-gp-scenery'));

const SOURCES = {
  mpfb: {
    file: 'add-on-mpfb-v2.0.18.zip',
    url: 'https://extensions.blender.org/download/sha256:c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad/add-on-mpfb-v2.0.18.zip',
    sha256: 'c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad',
  },
  assets: {
    file: 'makehuman_system_assets_cc0.zip',
    url: 'https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip',
    sha256: 'b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107',
  },
  poses: {
    file: 'makehuman_system_poses_cc0.zip',
    url: 'https://files.makehumancommunity.org/asset_packs/makehuman_system_poses/makehuman_system_poses_cc0.zip',
    sha256: 'c4675523714854d86b2fc1315bae152646254b0badfce8e9ad0cf624d9ef5689',
  },
};

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The source's file in its own folder of the cache, downloaded if it isn't there (or is wrong). */
async function fetchSource(key) {
  const s = SOURCES[key];
  const dir = join(cache, key);
  const file = join(dir, s.file);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file) || sha256(file) !== s.sha256) {
    console.log(`downloading ${s.url}`);
    const res = await fetch(s.url, { headers: { 'User-Agent': 'vibe-gp-scenery-tool' } });
    if (!res.ok) throw new Error(`${s.url}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  }
  const got = sha256(file);
  if (got !== s.sha256) {
    rmSync(file);
    throw new Error(`${s.file}: SHA-256 ${got}, expected ${s.sha256} (removed)`);
  }
  return file;
}

/** Unzips into `dest` after checking every entry: plain relative paths, no links. */
function safeUnzip(zip, dest) {
  const long = execFileSync('unzip', ['-Z', zip], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n');
  for (const line of long) if (/^l[rwx-]{9}/.test(line)) throw new Error(`${zip}: has a symbolic link: ${line}`);
  const names = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter(Boolean);
  for (const n of names) {
    if (n.startsWith('/') || n.includes('\\') || n.split('/').includes('..') || /^[a-zA-Z]:/.test(n)) throw new Error(`${zip}: unsafe entry ${n}`);
  }
  mkdirSync(dest, { recursive: true });
  execFileSync('unzip', ['-q', '-o', zip, '-d', dest]);
}

const zips = {};
for (const key of Object.keys(SOURCES)) zips[key] = await fetchSource(key);

const tmp = mkdtempSync(join(tmpdir(), 'crowd-asset-'));
try {
  const userres = join(tmp, 'blender-user');
  const work = join(tmp, 'work'); // Blender's working folder: empty
  const out = join(tmp, 'out');
  mkdirSync(work);
  const env = { ...process.env, BLENDER_USER_RESOURCES: userres };
  delete env.PYTHONPATH;
  delete env.PYTHONHOME;
  const blender = (a) => execFileSync(BLENDER, ['--background', '--factory-startup', ...a], { cwd: work, env, stdio: ['ignore', 'ignore', 'inherit'] });
  blender(['-c', 'extension', 'install-file', '-r', 'user_default', '-e', zips.mpfb]);
  const data = join(userres, 'extensions/.user/user_default/mpfb/data');
  safeUnzip(zips.assets, data);
  safeUnzip(zips.poses, data);
  blender(['--python', join(import.meta.dirname, 'build_crowd.py'), '--', '--out', out]);

  const layout = JSON.parse(readFileSync(join(out, 'crowd.json'), 'utf8'));
  const pub = join(root, 'public/scenery');
  mkdirSync(pub, { recursive: true });
  const albedo = join(pub, 'crowd-albedo.webp'), mask = join(pub, 'crowd-mask.webp');
  // -exact keeps the colour under the transparent pixels (bled out from the edges, for the mip levels)
  execFileSync(CWEBP, ['-quiet', '-q', '90', '-alpha_q', '100', '-exact', '-m', '6', '-sharp_yuv', join(out, 'crowd-albedo.png'), '-o', albedo]);
  execFileSync(CWEBP, ['-quiet', '-lossless', '-exact', '-z', '9', join(out, 'crowd-mask.png'), '-o', mask]);
  writeFileSync(join(root, 'src/crowdAtlas.js'), atlasModule(layout));
  for (const f of [albedo, mask]) console.log(`${f}: ${statSync(f).size} bytes`);
  console.log(`src/crowdAtlas.js: ${layout.people.length} people x ${layout.views.length} views`);
  for (const r of layout.report) console.log(`  ${r.i} ${r.pose}: ${r.height} m tall, x ${r.x}, y ${r.y}`);
  if ('keep' in opt) console.log(`kept the renders in ${out}`);
} finally {
  if (!('keep' in opt)) rmSync(tmp, { recursive: true, force: true });
}

function atlasModule(l) {
  const people = l.people.map((p) => `  { pose: '${p.pose}', seated: ${p.seated}, cheer: ${p.cheer} },`).join('\n');
  return `// Generated by tools/scenery-asset/crowd/build.mjs: don't edit. The layout of the crowd's
// impostor atlas (public/scenery/crowd-albedo.webp, crowd-mask.webp), made with MPFB from
// MakeHuman's CC0 system assets (see the README's Credits).
//
// Each person has \`views.length\` cells in a row (index person * views.length + view, cols per
// atlas row), seen from \`views\` degrees off their front with the camera on their left (mirror
// for the right). A cell covers cellMetres (width, height): its bottom edge the floor, its
// centre line the pivot, pivotForward metres in front of the hips.
export const CROWD_ATLAS = {
  cols: ${l.cols},
  rows: ${l.rows},
  views: [${l.views.join(', ')}],
  cellMetres: [${l.cellMetres.join(', ')}],
  pivotForward: ${l.pivotForward},
  people: [
${people}
  ],
};
`;
}
