// Folded ribbons of the circuit as BUILT, in the browser (issue #146): every ribbon the game lays (road, kerbs, run-off,
// verges and grass, gravel, pit lane, barriers ...) is checked as it is made (ribbonGeometry in src/geometry.js: its
// triangles all wind one way, a quad folded back over its neighbours winds the other way on the inside of a turn tighter
// than the ribbon's offset). This loads each track and lists them, by where they are on the lap and which builder made them.
//   node scripts/road-folds.mjs [trackId ...]             (default: every track)
//   JSON=1 node scripts/road-folds.mjs spa                 also prints the entries
//   FAIL=1 node scripts/road-folds.mjs                     exits 1 if any ribbon is folded (the check the last PR turns on)
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { createServer } from 'vite';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const ids = process.argv.slice(2);
const defs = TRACKS.filter((t) => !ids.length || ids.includes(t.id));
const server = await createServer({ root: resolve(import.meta.dirname, '..'), logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launchPersistentContext(join('/tmp', `road-folds-${process.pid}`), {
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: false,
  viewport: { width: 640, height: 360 }, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
let total = 0;
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  for (const def of defs) {
    await page.goto(`${base}?track=${def.id}&ai=1&laps=1`);
    await page.waitForFunction(() => window.__game?.race, null, { timeout: 240000 });
    const folds = await page.evaluate(() => {
      const P = window.__game.track.path, seen = new Set(), out = [];
      for (const f of window.__ribbonFolds ?? []) {
        const key = `${f.caller}|${f.at[0].toFixed(1)}|${f.at[2].toFixed(1)}`; // the track may be built more than once on a page
        if (seen.has(key)) continue;
        seen.add(key);
        const q = P.query(f.at[0], f.at[2]);
        out.push({ ...f, s: q.s, lateral: q.lateral });
      }
      return out;
    });
    const quads = folds.reduce((a, f) => a + f.quads, 0);
    total += quads;
    console.log(`${def.id.padEnd(14)} ${String(quads).padStart(4)} folded quads in ${folds.length} ribbons`);
    const by = new Map();
    for (const f of folds) by.set(f.caller.split(' < ')[1] ?? f.caller, (by.get(f.caller.split(' < ')[1] ?? f.caller) ?? []).concat(f));
    for (const [who, list] of by) console.log(`    ${who}: ${list.reduce((a, f) => a + f.quads, 0)} quads; ${list.slice(0, 6).map((f) => `s=${f.s.toFixed(0)} (${f.lateral > 0 ? 'L' : 'R'}${Math.abs(f.lateral).toFixed(0)} m, ${f.quads}q)`).join(', ')}${list.length > 6 ? ', ...' : ''}`);
    if (process.env.JSON) console.log(JSON.stringify(folds));
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`total: ${total} folded quads`);
if (process.env.FAIL && total) process.exit(1);
