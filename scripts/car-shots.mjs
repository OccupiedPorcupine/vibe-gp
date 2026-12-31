// The fixed camera rig for the car visual work (issue #364): the player's car from six fixed
// cameras (src/carShots.js: front 3/4, side, rear 3/4, top, cockpit, chase), in the studio
// backdrop (studio.html) and parked at a track spot (on the grid, the start held), at High
// and Low quality. Every stage of the car work retakes these, so before and after match.
//
//   node scripts/car-shots.mjs <outDir> [--team=mclaren] [--track=monza] [--quality=high,low]
//        [--spots=studio,track] [--w=1600 --h=900] [--tag=before] [--build=22] [--webgpu]
//        [--car=code] [--carurl=/models/missing.glb]
//
// Writes <outDir>/<spot>-<quality>-<view>[-tag].png, plus <spot>-<quality>-grid[-tag].png in
// the studio (all six in one picture). Keep outDir outside the repo (the scratchpad). Prints
// the GPU adapter and the car's meshes and triangles; refuses a software renderer.
// --build=N: also times building N cars in the game page at the track spot (the first the
// player's, the rest AI cars, as a race loads them: the load cost of the code-built car;
// geometry, decal canvases and materials, not the GPU upload or the shader compile).
// Headless Chrome with the WebGL2 backend (?webgl=1) unless --webgpu (needs a headed,
// off-screen browser: run that only when nobody is working at the machine).
// Needs playwright-core (PLAYWRIGHT_FROM: a node_modules folder that has it) and Chrome.
import { createRequire } from 'node:module';
import { mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'vite';
import { SHOT_VIEWS, SHOT_ORDER } from '../src/carShots.js';

const args = process.argv.slice(2);
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => {
  const k = a.indexOf('=');
  return k < 0 ? [a.slice(2), ''] : [a.slice(2, k), a.slice(k + 1)];
}));
const [outDir = join(tmpdir(), 'car-shots')] = args.filter((a) => !a.startsWith('--'));
const TEAM = opt.team ?? 'mclaren', TRACK = opt.track ?? 'monza';
const QUALS = (opt.quality ?? 'high,low').split(',');
const SPOTS = (opt.spots ?? 'studio,track').split(',');
const W = +(opt.w ?? 1600), H = +(opt.h ?? 900);
const TAG = opt.tag ? `-${opt.tag}` : '';
const GPU = 'webgpu' in opt;
const GL = GPU ? '' : '&webgl=1';
// --car=code: the code-built car rather than the model-file body (src/carAsset.js); --carurl=<url>: another file (a missing
// one shows the fallback). Both go on the studio's and the game's URLs.
const CARQ = `${opt.car ? `&car=${opt.car}` : ''}${opt.carurl ? `&carurl=${encodeURIComponent(opt.carurl)}` : ''}`;
const QP = { high: 'full', low: 'mobile' };

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
const CHROME = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => p && existsSync(p));
if (!CHROME) throw new Error('Chrome not found (set CHROME=path)');

const root = resolve(import.meta.dirname, '..');
mkdirSync(outDir, { recursive: true });
const server = await createServer({ root, logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: !GPU,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(GPU ? ['--enable-unsafe-webgpu', '--window-position=-3000,0'] : [])],
});
const software = (a) => /swiftshader|llvmpipe|software|basic render/i.test(a ?? '');

let code = 0;
try {
  for (const qual of QUALS) {
    const qp = `quality=${QP[qual] ?? qual}`;
    if (SPOTS.includes('studio')) await studio(qual, qp);
    if (SPOTS.includes('track')) await trackSpot(qual, qp);
  }
} catch (e) {
  console.error(String(e.stack ?? e));
  code = 1;
} finally {
  await browser.close();
  await server.close();
}
process.exit(code);

/** Prints the page's warnings about the car model file (src/carAsset.js: a failed load, a missing part). */
function relayCarModel(page) {
  page.on('console', (m) => {
    if (m.text().startsWith('car model')) console.log(`  [${m.type()}] ${m.text()}`);
  });
}

/** The studio backdrop: one page per view (full resolution each), then the six as a grid. */
async function studio(qual, qp) {
  const views = [...SHOT_ORDER.map((v) => [v, `shot-${v}`]), ['grid', 'shots']];
  for (const [name, view] of views) {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    if (name === 'front34') relayCarModel(page);
    await page.goto(`${base}/studio.html?team=${TEAM}&view=${view}&w=${W}&h=${H}&${qp}${GL}${CARQ}`);
    await page.waitForFunction(() => window.__studio?.ready, null, { timeout: 120000 });
    const st = await page.evaluate(() => window.__studio);
    if (st.error) throw new Error(`studio ${view}: ${st.error}`);
    if (software(st.adapter)) throw new Error(`software renderer (${st.adapter})`);
    if (name === 'front34') {
      console.log(`studio ${qual}: ${st.adapter}`);
      console.log(`  car: ${st.stats.meshes} meshes, ${st.stats.triangles} triangles; shadow ${st.stats.shadowMeshes} meshes, ${st.stats.shadowTriangles} triangles`);
    }
    const file = join(outDir, `studio-${qual}-${name}${TAG}.png`);
    await page.screenshot({ path: file });
    console.log(`  -> ${file}`);
    await page.close();
  }
}

/**
 * The track spot: the player's car alone on the grid (?ai=0), the start lights held so it
 * stays put, the HUD hidden, the camera pinned (main.js window.__fixedCam) at each view's
 * place around the car; the cockpit view is the game's own driver camera.
 */
async function trackSpot(qual, qp) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  relayCarModel(page);
  await page.goto(`${base}/?track=${TRACK}&team=${TEAM}&ai=0&laps=1&${qp}${GL}${CARQ}`);
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return window.__game?.track && window.__game.car && el && !el.classList.contains('visible');
  }, null, { timeout: 240000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.startLights.update = () => {}; // never goes green: the car is held on its grid slot
    for (let el = document.querySelector('canvas'); el && el !== document.body; el = el.parentElement)
      for (const sib of el.parentElement.children) if (sib !== el && sib.tagName !== 'SCRIPT') sib.style.setProperty('display', 'none', 'important');
  });
  await page.waitForTimeout(3000); // the loading screen gone, the shadows and the terrain settled
  const adapter = await page.evaluate(() => {
    const gl = window.__game.renderer.backend.gl;
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? `WebGL2 ${ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)}` : 'WebGPU';
  });
  if (software(adapter)) throw new Error(`software renderer (${adapter})`);
  console.log(`track ${TRACK} ${qual}: ${adapter}`);
  if (opt.build) {
    const b = await page.evaluate(async (n) => {
      // the game's own modules (the same instances, so the game's decal resolution)
      const { Car } = await import('/src/car.js');
      const { TEAMS } = await import('/src/teams.js');
      const runs = [];
      for (let r = 0; r < 3; r++) {
        const t0 = performance.now(), cars = [];
        for (let i = 0; i < n; i++) cars.push(new Car(TEAMS[i % TEAMS.length], { ai: i > 0, seat: Math.floor(i / TEAMS.length) & 1 }));
        runs.push(performance.now() - t0);
        for (const c of cars) c.dispose();
      }
      return { n, runs: runs.map((t) => Math.round(t)) };
    }, +opt.build || 22);
    console.log(`  build: ${b.n} cars in ${b.runs.join(' / ')} ms (3 runs; ${(Math.min(...b.runs) / b.n).toFixed(1)} ms a car at best)`);
  }
  for (const name of SHOT_ORDER) {
    const v = SHOT_VIEWS[name];
    await page.evaluate(({ v }) => {
      const g = window.__game;
      const DRIVER = 3; // camera.js MODES: chase, far, cockpit, driver, tv
      if (v.driver) {
        window.__fixedCam = null;
        g.rig.modeIndex = DRIVER;
        g.rig.initialised = false;
        return;
      }
      g.rig.modeIndex = 0;
      const grp = g.car.group;
      grp.updateMatrixWorld(true);
      // the car frame on the road: the group's place and heading, the road height under it
      const p = grp.position, yaw = g.physics.yaw, y = g.physics.height ?? p.y;
      const s = Math.sin(yaw), c = Math.cos(yaw);
      const w = ([x, h, z]) => [p.x + x * c + z * s, y + h, p.z - x * s + z * c];
      const [px, py, pz] = w(v.pos), [tx, ty, tz] = w(v.at);
      window.__fixedCam = { x: px, y: py, z: pz, tx, ty, tz, fov: v.fov };
    }, { v });
    await page.waitForTimeout(1500);
    const file = join(outDir, `track-${qual}-${name}${TAG}.png`);
    await page.screenshot({ path: file });
    console.log(`  -> ${file}`);
  }
  if (errors.length) console.log(`  page errors: ${errors.slice(0, 3).join(' | ')}`);
  await page.close();
}
