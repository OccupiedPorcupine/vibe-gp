// Builds the grandstands' surface textures (public/scenery/stand-*.webp) for src/grandstands.js
// (issue #438, stage 3) from CC0 photo-scanned materials:
//
//   node tools/scenery-asset/stands/build.mjs [--cache=DIR]
//
// - stand-roof.webp (1024 px, 1.12 m): Poly Haven "Corrugated Iron" (CC0), the roof sheets
// - stand-concrete.webp (1024 px, 2.5 m): Poly Haven "Brushed Concrete" (CC0), the concrete
//
// Each: RGB the colour, its average brought to mid-grey and its colour mostly taken out (the game
// tints it: the roof's paint and the concrete's colour stay the code's), A the height
// map (for the game's bump mapping). Downloads (pinned URLs, SHA-256 checked) go to DIR (default
// ~/.cache/vibe-gp-scenery), each into a folder of its own; none of them goes into the repo.
// Needs ffmpeg and cwebp (FFMPEG / CWEBP = paths, default from PATH).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const root = resolve(import.meta.dirname, '../../..');
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg', CWEBP = process.env.CWEBP ?? 'cwebp';
const cache = resolve(opt.cache ?? join(homedir(), '.cache/vibe-gp-scenery'));
const PH = 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k';

const SOURCES = {
  corrugated_diff: { url: `${PH}/corrugated_iron/corrugated_iron_diff_1k.jpg`, sha256: '7f3649dd0d056a55a910146f09b1d5298370696a90f511a255fb4c5715bb4b58' },
  corrugated_disp: { url: `${PH}/corrugated_iron/corrugated_iron_disp_1k.jpg`, sha256: 'ed03ba6853058ba6fdae5f9c78bbc32e337e4d1fcf449db2c767e7855a7b35a3' },
  concrete_diff: { url: `${PH}/brushed_concrete/brushed_concrete_diff_1k.jpg`, sha256: '4054ed6eb65cd063356ffb4a88706b7d7b78c5435051c48bf0ee64290f04bc8c' },
  concrete_disp: { url: `${PH}/brushed_concrete/brushed_concrete_disp_1k.jpg`, sha256: '20d449053f90c0f9aea31f1b32f8c97f7d5bf61f3bbe660d9139a18d32287ec1' },
};

// out file, size (px), colour source, height source, saturation kept
const OUT = [
  ['stand-roof.webp', 1024, 'corrugated_diff', 'corrugated_disp', 0.2],
  ['stand-concrete.webp', 1024, 'concrete_diff', 'concrete_disp', 0.25],
];

const sha256 = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

async function fetchSource(key) {
  const s = SOURCES[key];
  const dir = join(cache, `stands-${key}`);
  const file = join(dir, s.url.split('/').pop());
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file) || sha256(file) !== s.sha256) {
    console.log(`downloading ${s.url}`);
    const res = await fetch(s.url, { headers: { 'User-Agent': 'vibe-gp-scenery-tool' } });
    if (!res.ok) throw new Error(`${s.url}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  }
  if (sha256(file) !== s.sha256) {
    rmSync(file);
    throw new Error(`${file}: wrong SHA-256 (removed)`);
  }
  return file;
}

const tmp = mkdtempSync(join(tmpdir(), 'stand-textures-'));
try {
  const files = {};
  for (const key of Object.keys(SOURCES)) files[key] = await fetchSource(key);
  const pub = join(root, 'public/scenery');
  mkdirSync(pub, { recursive: true });
  for (const [name, size, colour, height, sat] of OUT) {
    const c = files[colour], h = files[height];
    // its average colour (one pixel), to bring it to mid-grey
    const avg = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', c, '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    const k = [0, 1, 2].map((i) => (128 / Math.max(1, avg[i])).toFixed(4));
    const png = join(tmp, name.replace('.webp', '.png'));
    execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-i', c, '-i', h, '-filter_complex',
      `[0]scale=${size}:${size}:flags=lanczos,format=rgb24,lutrgb=r='clip(val*${k[0]},0,255)':g='clip(val*${k[1]},0,255)':b='clip(val*${k[2]},0,255)',hue=s=${sat}[c];`
      + `[1]scale=${size}:${size}:flags=lanczos,format=gray[a];[c][a]alphamerge,format=rgba`, '-frames:v', '1', png]);
    const out = join(pub, name);
    execFileSync(CWEBP, ['-quiet', '-q', '80', '-alpha_q', '100', '-exact', '-m', '6', png, '-o', out]);
    console.log(`${out}: ${size} px, ${statSync(out).size} bytes`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
