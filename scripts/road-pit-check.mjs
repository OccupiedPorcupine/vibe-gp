// The pit lane against the track as BUILT, in the browser (issue #146): the drawn lane height (Track.laneHeight,
// the lane mesh's own triangles) minus the drawn road height (Track.roadHeight, the road mesh's triangles) at points
// where the lane overlaps the asphalt. scripts/road-report.mjs measures the same thing from the data in Node;
// this one reads the meshes' heights, so it also catches a ribbon built differently from the row it is meant to follow.
//   node scripts/road-pit-check.mjs [trackId ...]       (default: every track with a pit lane)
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
const defs = TRACKS.filter((t) => (ids.length ? ids.includes(t.id) : t.pitlane));
const server = await createServer({ root: resolve(import.meta.dirname, '..'), logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launchPersistentContext(join('/tmp', `road-pit-check-${process.pid}`), {
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: false,
  viewport: { width: 640, height: 360 }, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  for (const def of defs) {
    await page.goto(`${base}?track=${def.id}&ai=1&laps=1`);
    await page.waitForFunction(() => window.__game?.race, null, { timeout: 240000 });
    const r = await page.evaluate(() => {
      const t = window.__game.track, P = t.path, pit = P.pit;
      let lo = Infinity, hi = -Infinity, n = 0, at = 0;
      for (let j = 1; j < pit.N - 1; j++) {
        for (let lat = -3.4; lat < pit.outerHw(j); lat += 0.37) {
          const l = lat + 0.11 * (j % 5); // off the row's vertices
          if (l > pit.outerHw(j) - 0.02) continue; // inside the lane
          const x = pit.px[j] + pit.leftX(j) * pit.outer * l, z = pit.pz[j] + pit.leftZ(j) * pit.outer * l;
          const q = P.query(x, z);
          if (Math.abs(q.lateral) > Math.min(P.hwI[q.i], q.lateral > 0 ? P.wallL[q.i] : P.wallR[q.i]) - 0.05) continue;
          const d = t.laneHeight(x, z, j) - t.roadHeight(x, z, q.i);
          n++;
          if (d < lo) lo = d;
          if (d > hi) { hi = d; at = q.s; }
        }
      }
      return { n, lo, hi, at };
    });
    console.log(`${def.id.padEnd(14)} ${String(r.n).padStart(5)} points, lane over road as built: ${(r.lo * 100).toFixed(2)} .. ${(r.hi * 100).toFixed(2)} cm`);
  }
} finally {
  await browser.close();
  await server.close();
}
