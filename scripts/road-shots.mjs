// Screenshots of the road where it goes wrong, for before and after comparisons (issue #146):
// the pit entry and exit, the tightest corners and the steepest (by real grade) climbs and drops of
// every track, with the camera pinned by window.__fixedCam (dev builds, src/main.js). Which places:
// scripts/road-measure.mjs targets().
//
//   node scripts/road-shots.mjs [outDir] [trackId ...]       (default outDir: ./road-shots, all tracks)
//   CORNERS=5 STEEP=5 W=1280 H=720 node scripts/road-shots.mjs shots spa monaco
//   SPOTS='spa:21:Eau Rouge;spa:25:Raidillon' node scripts/road-shots.mjs shots spa   (track:control point:label: the
//   same place of the world on any branch, whatever its lap metres, instead of the generated list)
//
// Starts its own Vite dev server on a free port (and stops it), drives Chrome headless on the WebGL backend (HEADED=1: a window with WebGPU)
// through playwright-core (PLAYWRIGHT_FROM=<dir with node_modules/playwright-core> if it isn't at the
// default place), hides the HUD, and writes <outDir>/<track>/<kind>-<n>-s<metres>.jpg plus index.json.
// Each shot looks down at the spot from behind and above along the direction of travel; the pit
// shots from higher up, so the lane and the track under it are both in view.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { targets } = await import('./road-measure.mjs');

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
// Headless by default, on the WebGL backend (?webgl=1; headless Chrome has no WebGPU adapter); HEADED=1: a window, WebGPU.
const HEADED = !!process.env.HEADED, GL = HEADED ? '' : '&webgl=1';
const [outDir = 'road-shots', ...ids] = process.argv.slice(2);
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720);
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const defs = TRACKS.filter((t) => !ids.length || ids.includes(t.id));

const root = resolve(import.meta.dirname, '..');
const server = await createServer({ root, logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launchPersistentContext(join('/tmp', `road-shots-profile-${process.pid}`), {
  executablePath: CHROME, headless: !HEADED, viewport: { width: W, height: H },
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const index = {};
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const def of defs) {
    const P = new TrackPath(def);
    const spots = (process.env.SPOTS ?? '').split(';').map((x) => x.split(':')).filter((x) => x[0] === def.id);
    const list = process.env.SPOTS
      ? spots.map(([, at, label]) => {
        const [px, py] = def.points[+at], q = P.query(px, -py), pose = P.poseAt(q.s);
        return { kind: 'spot', label, s: q.s, x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw };
      })
      : targets(P, { corners: +(process.env.CORNERS ?? 5), steep: +(process.env.STEEP ?? 5) });
    const dir = join(outDir, def.id);
    mkdirSync(dir, { recursive: true });
    await page.goto(`${base}?track=${def.id}&ai=1&laps=1&quality=full${GL}`);
    await page.waitForFunction(() => window.__game?.race, null, { timeout: 240000 });
    // hide the HUD: everything beside the canvas, on every level of its ancestors
    await page.evaluate(() => {
      for (let el = document.querySelector('canvas'); el && el !== document.body; el = el.parentElement) {
        for (const sib of el.parentElement.children) if (sib !== el && sib.tagName !== 'SCRIPT') sib.style.setProperty('display', 'none', 'important');
      }
    });
    await page.waitForTimeout(1500);
    const counts = {};
    index[def.id] = [];
    for (const t of list) {
      const n = (counts[t.kind] = (counts[t.kind] ?? 0) + 1);
      const pit = t.kind.startsWith('pit');
      const back = pit ? 32 : 20, up = pit ? 26 : 9, ahead = pit ? 6 : 3;
      const fx = Math.sin(t.yaw), fz = Math.cos(t.yaw);
      const cam = { x: t.x - fx * back, y: t.y + up, z: t.z - fz * back, tx: t.x + fx * ahead, ty: t.y, tz: t.z + fz * ahead };
      await page.evaluate((c) => { window.__fixedCam = c; }, cam);
      await page.waitForTimeout(1200); // the terrain and the road near the camera stream in
      const file = `${t.kind.replace(' ', '-')}-${n}-s${t.s.toFixed(0)}.jpg`;
      await page.screenshot({ path: join(dir, file), type: 'jpeg', quality: 85 });
      index[def.id].push({ file, kind: t.kind, label: t.label, s: +t.s.toFixed(1) });
      console.log(`${def.id}/${file}  ${t.label}`);
    }
    await page.evaluate(() => { window.__fixedCam = null; });
  }
  writeFileSync(join(outDir, 'index.json'), JSON.stringify(index, null, 1));
  if (errors.length) console.log(`page errors: ${[...new Set(errors)].slice(0, 3).join(' | ')}`);
} finally {
  await browser.close();
  await server.close();
}
