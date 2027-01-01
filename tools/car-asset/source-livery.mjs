// Writes the livery textures of a team painted with the source model's own livery
// (src/sourceLivery.js) from the source's textures, which are not in the repo:
//
//   node tools/car-asset/source-livery.mjs <source textures folder> [teamId, default all such teams]
//
// Each part's BaseColor (<name>_BaseColor_sRGB_100x.png, 4096 or 2048 px) scaled down to its
// sizes (halving steps, then the last step: smooth) and saved as WebP in public/models/liveries/
// (sourceLiveryFile). In headless Chrome (chrome.mjs), whose canvas encodes the WebP.
import { createServer } from 'node:http';
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withChrome } from './chrome.mjs';
import { SOURCE_LIVERY, sourceLiveryFile } from '../../src/sourceLivery.js';

const [dir, which] = process.argv.slice(2);
if (!dir) throw new Error('usage: node tools/car-asset/source-livery.mjs <source textures folder> [teamId]');
const root = resolve(import.meta.dirname, '../..');
const outDir = join(root, 'public/models/liveries');
const files = readdirSync(dir);
const sourceOf = (name) => files.find((f) => f.startsWith(`${name}_BaseColor_sRGB_`) && f.endsWith('.png'));

const PAGE = `<!doctype html><script>
window.resample = async (url, size, quality) => {
  const img = new Image();
  img.src = url;
  await img.decode();
  let cur = img, w = img.width;
  while (w / 2 >= size) {
    w /= 2;
    const c = document.createElement('canvas');
    c.width = c.height = w;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, w, w);
    cur = c;
  }
  if (w !== size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, size, size);
    cur = c;
  }
  const blob = await new Promise((r) => cur.toBlob(r, 'image/webp', quality));
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
</script>`;
// the page and the source's textures from one origin (so the canvas isn't tainted)
const server = createServer((req, res) => {
  const name = decodeURIComponent(req.url.slice(1));
  if (name === '') { res.setHeader('content-type', 'text/html'); return res.end(PAGE); }
  if (!files.includes(name)) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', 'image/png');
  res.end(readFileSync(join(dir, name)));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let code = 0;
try {
  await withChrome(async ({ open, evaluate, until }) => {
    await open(`${base}/`);
    if (!(await until('typeof window.resample === "function"', 30000))) throw new Error('the page did not load');
    mkdirSync(outDir, { recursive: true });
    for (const [team, { parts }] of Object.entries(SOURCE_LIVERY)) {
      if (which && team !== which) continue;
      for (const [name, sizes] of Object.entries(parts)) {
        const src = sourceOf(name);
        if (!src) throw new Error(`${name}: no ${name}_BaseColor_sRGB_*.png in ${dir}`);
        for (const size of sizes) {
          const out = Buffer.from(await evaluate(`window.resample(${JSON.stringify(`${base}/${src}`)}, ${size}, 0.9)`), 'base64');
          const file = join(outDir, sourceLiveryFile(team, name, size));
          writeFileSync(file, out);
          console.log(`${file.replace(root + '/', '')}: ${size} px from ${src}, ${out.length} bytes`);
        }
      }
    }
  });
} catch (e) {
  console.error(String(e.stack ?? e.message ?? e));
  code = 1;
} finally {
  server.close();
}
process.exit(code);
