// Paints each team's livery texture for the model car's painted shell (src/carAsset.js liveryOf):
//
//   node tools/car-asset/build.mjs <source .blend> --bake-mesh=/tmp/shell.glb   (the shell, once)
//   node tools/car-asset/bake-liveries.mjs /tmp/shell.glb [teamIds|all] [--webgl]
//
// Writes public/models/liveries/<team>.webp (1024 px) and <team>-2k.webp (2048 px, the player's
// car on High); not for a team with the source model's own livery (src/sourceLivery.js, whose
// files come from source-livery.mjs). Re-run when a team's livery (src/teams/*.js body, its body
// sponsors) or the shell changes. Starts a Vite dev server and drives Chrome (headless, the real
// GPU; tools/car-asset/chrome.mjs) through tools/car-asset/bake.html, which draws the livery into
// the shell's uv layout.
import { createServer } from 'vite';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withChrome } from './chrome.mjs';
import { SOURCE_LIVERY } from '../../src/sourceLivery.js';

const args = process.argv.slice(2);
const [shellPath, which = 'all'] = args.filter((a) => !a.startsWith('--'));
if (!shellPath) throw new Error('usage: node tools/car-asset/bake-liveries.mjs <shell.glb> [teamIds|all] [--webgl]');
const GL = args.includes('--webgl') ? '&webgl=1' : '';
const SIZES = [2048, 1024];
const NAME = { 2048: '-2k', 1024: '' };
const root = resolve(import.meta.dirname, '../..');
const outDir = join(root, 'public/models/liveries');
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { TEAMS } = await import('../../src/teams.js');
// (a team painted with the source model's own livery has its files from source-livery.mjs)
const ids = (which === 'all' ? TEAMS.map((t) => t.id) : which.split(',')).filter((id) => {
  if (SOURCE_LIVERY[id]) console.log(`${id}: the source model's own livery (tools/car-asset/source-livery.mjs), not baked`);
  return !SOURCE_LIVERY[id];
});

const shell = readFileSync(resolve(shellPath));
const server = await createServer({
  root, logLevel: 'error', server: { port: 0, strictPort: false },
  plugins: [{ name: 'bake-shell', configureServer(s) {
    s.middlewares.use('/__bake/shell.glb', (req, res) => { res.setHeader('content-type', 'model/gltf-binary'); res.end(shell); });
  } }],
});
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');

let code = 0;
try {
  await withChrome(async ({ open, evaluate, until }) => {
    await open(`${base}/tools/car-asset/bake.html?${GL.slice(1)}`);
    const ready = await until('window.__bakeReady ? JSON.stringify(window.__bakeReady) : ""').then((v) => v && JSON.parse(v));
    if (!ready) throw new Error('the bake page did not get ready');
    console.log(`bake page: ${ready.adapter}, shell ${ready.vertices} vertices (around() in ${Math.round(ready.aroundMs)} ms)`);
    mkdirSync(outDir, { recursive: true });
    for (const id of ids) {
      const out = await evaluate(`window.bake(${JSON.stringify(id)}, ${JSON.stringify(SIZES)})`);
      for (const s of SIZES) {
        const file = join(outDir, `${id}${NAME[s]}.webp`);
        writeFileSync(file, Buffer.from(out[s], 'base64'));
        console.log(`${file.replace(root + '/', '')}: ${Buffer.from(out[s], 'base64').length} bytes`);
      }
    }
  });
} catch (e) {
  console.error(String(e.stack ?? e.message ?? e));
  code = 1;
} finally {
  await server.close();
}
process.exit(code);
