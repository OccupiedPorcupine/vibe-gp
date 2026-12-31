// Checks of the scenery's asset files (public/scenery/, built by tools/scenery-asset/, #438):
//
//   node scripts/scenery-asset-check.mjs
//
// - the crowd atlas (crowd-albedo.webp, crowd-mask.webp) is WebP (no KTX2 / Basis: those need
//   WebAssembly decoders, which the GitHub Pages build's Content Security Policy doesn't allow),
//   the colour atlas the size src/crowdAtlas.js lays out (cols x 128, rows x 256 px) with an
//   alpha channel, the mask atlas half that, each file within its byte budget
// - the grandstands' surface textures (stand-roof.webp, stand-concrete.webp) are WebP, square,
//   a power of two (they repeat, with mip levels), with a height map in the alpha channel, each
//   within its byte budget
// - every person in the layout is seated, cheering or standing, and the kinds the crowd draws
//   from (src/grandstands.js) aren't empty
// - none of the tool's sources (MPFB, the MakeHuman packs) are in the repo
//
// Exits non-zero if any check fails.
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { CROWD_ATLAS } from '../src/crowdAtlas.js';

const root = resolve(import.meta.dirname, '..');
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};

/** { width, height, alpha } of a WebP file, or null if it isn't one. */
function webpInfo(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), alpha: (buf[20] & 0x10) !== 0 };
  }
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff), alpha: ((b >> 28) & 1) === 1 };
  }
  if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, alpha: false };
  return null;
}

const W = CROWD_ATLAS.cols * 128, H = CROWD_ATLAS.rows * 256;
for (const [file, w, h, budget] of [['crowd-albedo.webp', W, H, 1_200_000], ['crowd-mask.webp', W / 2, H / 2, 900_000]]) {
  const path = resolve(root, 'public/scenery', file);
  const buf = readFileSync(path);
  const info = webpInfo(buf);
  check(info !== null, `${file}: WebP`);
  if (!info) continue;
  check(info.width === w && info.height === h, `${file}: ${info.width} x ${info.height} (layout: ${w} x ${h})`);
  check(info.alpha, `${file}: has an alpha channel`);
  check(statSync(path).size <= budget, `${file}: ${statSync(path).size} bytes (budget ${budget})`);
}
for (const [file, budget] of [['stand-roof.webp', 400_000], ['stand-concrete.webp', 900_000]]) {
  const path = resolve(root, 'public/scenery', file);
  const info = webpInfo(readFileSync(path));
  check(info !== null, `${file}: WebP`);
  if (!info) continue;
  const pow2 = (v) => (v & (v - 1)) === 0;
  check(info.width === info.height && pow2(info.width), `${file}: ${info.width} x ${info.height}, square and a power of two`);
  check(info.alpha, `${file}: has an alpha channel (the height map)`);
  check(statSync(path).size <= budget, `${file}: ${statSync(path).size} bytes (budget ${budget})`);
}
const n = CROWD_ATLAS.people.length;
check(n * CROWD_ATLAS.views.length <= CROWD_ATLAS.cols * CROWD_ATLAS.rows, `${n} people x ${CROWD_ATLAS.views.length} views fit the atlas`);
const views = CROWD_ATLAS.views;
check(views[0] === 0 && views.at(-1) === 90 && views.every((v, i) => v === (90 * i) / (views.length - 1)), `views evenly spaced 0..90 degrees (the material assumes so): ${views}`);
const seated = CROWD_ATLAS.people.filter((p) => p.seated && !p.cheer).length;
const cheer = CROWD_ATLAS.people.filter((p) => p.cheer).length;
const standing = CROWD_ATLAS.people.filter((p) => !p.seated && !p.cheer).length;
check(seated > 0 && cheer > 0 && standing > 0, `people: ${seated} seated, ${cheer} cheering, ${standing} standing`);
const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
const sources = tracked.filter((f) => /mpfb|makehuman|\.mhclo$|\.mhmat$|\.bvh$/i.test(f));
check(sources.length === 0, `no MPFB / MakeHuman source files in the repo${sources.length ? `: ${sources.slice(0, 5).join(', ')}` : ''}`);
process.exit(failed ? 1 : 0);
