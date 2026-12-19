// Shots of the Zandvoort garage block's back wall from a fixed camera (issue #141): from the track section
// that runs behind the pit straight (lap s ~800-830), and from the pit lane. For before/after comparisons.
//   node scripts/garage-shots.mjs <outDir> <suffix>     e.g. shots before
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath, PIT } = await import('../src/trackPath.js');
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
const [outDir = 'garage-shots', suffix = 'after'] = process.argv.slice(2);
const def = TRACKS.find((t) => t.id === 'zandvoort');
const P = new TrackPath(def), pit = P.pit;
const j0 = Math.ceil(pit.garageStart / pit.ds), jm = j0 + 10;
const f = pit.outerHw(jm) + PIT.wallClear;
const at = (j, lat, dy = 0) => [pit.px[j] + pit.leftX(j) * pit.outer * lat, pit.py[j] + dy, pit.pz[j] + pit.leftZ(j) * pit.outer * lat];
const tgt = at(jm, f + 6, 4); // the block's back part, 4 m up its wall
const cams = {
  // on the section behind the pit straight, looking at the block over the verge
  'track-s800': (() => { const p = P.poseAt(800), l = [p.x, p.y, p.z]; return { x: l[0], y: l[1] + 4, z: l[2], tx: tgt[0], ty: tgt[1], tz: tgt[2] }; })(),
  'track-s830': (() => { const p = P.poseAt(832); return { x: p.x, y: p.y + 4, z: p.z, tx: tgt[0], ty: tgt[1], tz: tgt[2] }; })(),
  // above, looking down at the block's footprint and the track behind it
  'above': (() => { const a = at(jm, f + 6, 90); return { x: a[0], y: a[1], z: a[2] + 0.01, tx: tgt[0], ty: tgt[1] - 4, tz: tgt[2] }; })(),
  // from the pit lane
  'pit-lane': (() => { const a = at(j0 - 22, -4, 7); return { x: a[0], y: a[1], z: a[2], tx: tgt[0], ty: tgt[1] - 2, tz: tgt[2] }; })(),
};
const server = await createServer({ root: resolve(import.meta.dirname, '..'), logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const browser = await chromium.launchPersistentContext(join('/tmp', `garage-shots-${process.pid}`), {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: false,
  viewport: { width: 1280, height: 720 }, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  await page.goto(`${server.resolvedUrls.local[0]}?track=zandvoort&ai=1&laps=1&quality=full`);
  await page.waitForFunction(() => window.__game?.race, null, { timeout: 240000 });
  await page.evaluate(() => {
    for (let el = document.querySelector('canvas'); el && el !== document.body; el = el.parentElement)
      for (const sib of el.parentElement.children) if (sib !== el && sib.tagName !== 'SCRIPT') sib.style.setProperty('display', 'none', 'important');
  });
  await page.waitForTimeout(1500);
  mkdirSync(outDir, { recursive: true });
  for (const [name, cam] of Object.entries(cams)) {
    await page.evaluate((c) => { window.__fixedCam = c; }, cam);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(outDir, `${name}-${suffix}.jpg`), type: 'jpeg', quality: 85 });
    console.log(name, JSON.stringify(cam, (k, v) => (typeof v === 'number' ? +v.toFixed(1) : v)));
  }
} finally { await browser.close(); await server.close(); }
