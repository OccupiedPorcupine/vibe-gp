// Screenshots of a circuit's landmarks (issue #188), for before / after comparisons: at each spot the views of the
// chase camera, the driver's eyes and the nearest TV camera, with the camera pinned by window.__fixedCam (dev builds,
// src/main.js) where the game's camera rig would put it for a car on the racing line there.
//
//   node scripts/landmark-shots.mjs <outDir> [trackId ...]            (default: the tracks with a SPOTS entry below)
//   SPOTS='monaco:860:Casino Square' node scripts/landmark-shots.mjs shots monaco      (lap metre:label;...)
//   VIEWS=chase,tv W=1600 H=900 node scripts/landmark-shots.mjs shots monaco
//
// Starts its own Vite dev server on a free port (and stops it), drives Chrome through playwright-core
// (PLAYWRIGHT_FROM=<dir with node_modules/playwright-core>, CHROME=<executable>): headless on the WebGL backend
// (?webgl=1: headless Chrome has WebGL2 on the GPU but no WebGPU), or WEBGPU=1 a headed window on WebGPU. Hides the HUD,
// and writes <outDir>/<track>/<n>-<label>-<view>.jpg plus index.json. The cars are wherever the race has them
// (the spots are about the scenery). A spot's `look` [x, y, height] (map metres) points the TV view at a landmark
// instead of at the track.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');

// lap metres along the game's lap; look: map metres [x, y] and a height the TV view turns to
const SPOTS = {
  monaco: [
    { s: 2600, label: 'harbour from the pool', look: [230, 60, 0] },
    { s: 770, label: 'Casino Square', look: [560, 455, 45] },
    { s: 1225, label: 'hairpin', look: [700, 500, 20] },
    { s: 1890, label: 'tunnel exit' },
    { s: 2790, label: 'palace from Rascasse', look: [-93, -408, 60] },
    { s: 30, label: 'palace from the start', look: [-93, -408, 60], back: true },
  ],
  jeddah: [{ s: 1840, label: 'esses', look: [-124, 1682, 60] }, { s: 1640, label: 'esses from afar', look: [-124, 1682, 50] }],
};
const [outDir = 'landmark-shots', ...ids] = process.argv.slice(2);
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720);
const VIEWS = (process.env.VIEWS ?? 'chase,driver,tv').split(',');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const fromEnv = (process.env.SPOTS ?? '').split(';').filter(Boolean).map((e) => e.split(':'));
const defs = TRACKS.filter((t) => (ids.length ? ids.includes(t.id) : SPOTS[t.id] || fromEnv.some((e) => e[0] === t.id)));
const MODES = ['chase', 'far', 'cockpit', 'driver', 'tv']; // src/camera.js

const root = resolve(import.meta.dirname, '..');
const server = await createServer({ root, logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const WEBGPU = !!process.env.WEBGPU;
const browser = await chromium.launchPersistentContext(join('/tmp', `landmark-shots-${process.pid}`), {
  executablePath: CHROME, headless: !WEBGPU, viewport: { width: W, height: H },
  args: WEBGPU ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] : ['--ignore-gpu-blocklist', '--use-angle=metal'],
});
const index = {};
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const def of defs) {
    const P = new TrackPath(def);
    const spots = fromEnv.some((e) => e[0] === def.id)
      ? fromEnv.filter((e) => e[0] === def.id).map(([, s, label]) => ({ s: +s, label }))
      : SPOTS[def.id];
    const dir = join(outDir, def.id);
    mkdirSync(dir, { recursive: true });
    await page.goto(`${base}?track=${def.id}&ai=3&laps=1&quality=full${WEBGPU ? '' : '&webgl=1'}`);
    await page.waitForFunction(() => window.__game?.race, null, { timeout: 240000 });
    await page.evaluate(() => {
      for (let el = document.querySelector('canvas'); el && el !== document.body; el = el.parentElement) {
        for (const sib of el.parentElement.children) if (sib !== el && sib.tagName !== 'SCRIPT') sib.style.setProperty('display', 'none', 'important');
      }
    });
    await page.waitForTimeout(2000);
    const tvCams = await page.evaluate(() => window.__game.track.tvCams);
    index[def.id] = [];
    let n = 0;
    for (const spot of spots) {
      n++;
      const pose = P.poseAt(spot.s);
      const sgn = spot.back ? -1 : 1;
      const fx = Math.sin(pose.yaw) * sgn, fz = Math.cos(pose.yaw) * sgn;
      const look = spot.look ? { x: spot.look[0], z: -spot.look[1], y: spot.look[2] ?? pose.y + 15 } : null;
      for (const view of VIEWS) {
        let cam;
        if (view === 'chase') {
          // src/camera.js 'chase': 6.2 m behind, 2 m up, looking 4 m ahead of the car
          cam = { x: pose.x - fx * 6.2, y: pose.y + 2.0, z: pose.z - fz * 6.2, tx: pose.x + fx * 4, ty: pose.y + 0.9, tz: pose.z + fz * 4 };
        } else if (view === 'driver') {
          // the driver's eyes, ~1 m over the road, looking 20 m ahead and a little down
          cam = { x: pose.x, y: pose.y + 1.0, z: pose.z, tx: pose.x + fx * 20, ty: pose.y + 0.4, tz: pose.z + fz * 20 };
        } else {
          // the TV camera nearest the spot, on the car there (or turned to the landmark)
          let best = tvCams[0], bd = Infinity;
          for (const c of tvCams) {
            const d = (c.x - pose.x) ** 2 + (c.z - pose.z) ** 2;
            if (d < bd) { bd = d; best = c; }
          }
          const t = look ? { x: look.x, y: look.y, z: look.z } : { x: pose.x, y: pose.y + 0.5, z: pose.z };
          cam = { x: best.x, y: best.y, z: best.z, tx: t.x, ty: t.y, tz: t.z };
        }
        await page.evaluate(([c, mode]) => {
          window.__game.rig.modeIndex = mode; // its field of view
          window.__fixedCam = c;
        }, [cam, MODES.indexOf(view)]);
        await page.waitForTimeout(1600); // the field of view eases in; the terrain near the camera streams in
        const file = `${n}-${spot.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${view}.jpg`;
        await page.screenshot({ path: join(dir, file), type: 'jpeg', quality: 85 });
        index[def.id].push({ file, label: spot.label, view, s: spot.s });
        console.log(`${def.id}/${file}`);
      }
    }
    await page.evaluate(() => { window.__fixedCam = null; });
  }
  writeFileSync(join(outDir, 'index.json'), JSON.stringify(index, null, 1));
  if (errors.length) console.log(`page errors: ${[...new Set(errors)].slice(0, 3).join(' | ')}`);
} finally {
  await browser.close();
  await server.close();
}
