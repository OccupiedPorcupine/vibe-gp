// Screenshots of the trackside furniture (#187): braking boards, marshal posts and pit-lane signs,
// from a driver's eye and from a chase camera, with the camera pinned by window.__fixedCam (dev
// builds, src/main.js).
//
//   node scripts/furniture-shots.mjs [outDir] [spot ...]        (default outDir: ./furniture-shots)
//   spot: track:what[:view], what = zone<n>[@m] (the n-th major braking zone, 0 = the first after the line;
//         the eye m before its corner, default LEAD),
//         post<n> | board<n> (the n-th marshal post or board), pitIn | limit | limitEnd | pitExit (the pit-lane signs), or s<metres>;
//         view = driver | chase | side (default: driver)
//   node scripts/furniture-shots.mjs shots monza:zone0 monza:zone0:chase spa:post3:side lasvegas:zone1
//   W=1600 H=900 NIGHT=1 ...
//
// Starts its own Vite dev server on a free port (and stops it), drives Chrome (headless, WebGL; see HEADED)
// through playwright-core (PLAYWRIGHT_FROM=<dir with node_modules/playwright-core>), hides the HUD,
// and writes <outDir>/<track>-<what>-<view>.jpg. The driver's eye is 1 m up on the racing line
// before the spot (a braking zone: 330 m before its corner, so all its boards are ahead); the chase
// camera 6 m behind and 2.6 m over that; the side view looks across at an item from the track.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { racingLine } = await import('../src/ai.js');

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
const [outDir = 'furniture-shots', ...spots] = process.argv.slice(2);
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720);
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// headless by default (no window in the way on a shared machine), which has WebGL2 on the GPU but no
// WebGPU: the shots are on the WebGL backend (?webgl=1). HEADED=1: a visible window, on WebGPU.
const HEADED = !!process.env.HEADED;
const LEAD = +(process.env.LEAD ?? 330); // m before a zone's corner the driver's eye starts

/** The camera for a spot: { x, y, z, tx, ty, tz }. */
function camFor(P, line, plan, what, view) {
  const pose = (s, lat = null) => {
    const L = P.length, ss = ((s % L) + L) % L;
    return P.poseAt(ss, lat ?? line.latAt(ss));
  };
  const look = (s, back, up, ahead, lat = null) => {
    const a = pose(s - back, lat), b = pose(s + ahead, lat);
    return { x: a.x, y: a.y + up, z: a.z, tx: b.x, ty: b.y + 1.2, tz: b.z };
  };
  let s;
  let item = null;
  const m = /^(zone|post|board)(\d+)(?:@(\d+))?$/.exec(what);
  if (m && m[1] === 'zone') s = plan.zones[+m[2]].corner * P.ds - (m[3] ? +m[3] : LEAD);
  else if (m) item = (m[1] === 'post' ? plan.posts : plan.boards)[+m[2]];
  else if (what.startsWith('s')) s = +what.slice(1);
  else {
    const face = what === 'pitIn' ? /^pitIn/ : new RegExp(`^${what}$`);
    item = plan.signs.find((it) => face.test(it.face));
  }
  if (item) {
    if (item.ground.i !== undefined) s = item.ground.i * P.ds;
    else {
      // a sign in the pit lane: from the lane, 25 m before it
      const pit = P.pit, j = item.ground.j, j0 = Math.max(0, j - Math.round(25 / pit.ds));
      const a = pit.poseAt(j0 * pit.ds), y = pit.py[j];
      if (view === 'side') return { x: a.x, y: a.y + 3, z: a.z, tx: item.x, ty: y + 1.5, tz: item.z };
      return { x: a.x, y: a.y + (view === 'chase' ? 2.6 : 1), z: a.z, tx: item.x, ty: y + 1.5, tz: item.z };
    }
    const i = item.ground.i, side = Math.sign(item.ground.lat);
    if (view === 'side') {
      // from 7 m in front of it towards the track, 8 m before it, looking at it
      const a = pose(s - 8, item.ground.lat - side * 7);
      return { x: a.x, y: a.y + 1.8, z: a.z, tx: item.x, ty: P.py[i] + 1.8, tz: item.z };
    }
    // from the racing line 30 m before it, looking at it
    const a = pose(s - 30);
    const up = view === 'chase' ? 2.6 : 1;
    return { x: a.x, y: a.y + up, z: a.z, tx: item.x, ty: P.py[i] + 1.5, tz: item.z };
  }
  if (view === 'chase') return look(s, 6, 2.6, 40);
  return look(s, 0, 1.0, 60);
}

const root = resolve(import.meta.dirname, '..');
const server = await createServer({ root, logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launchPersistentContext(join('/tmp', `furniture-shots-profile-${process.pid}`), {
  executablePath: CHROME, headless: !HEADED, viewport: { width: W, height: H },
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
mkdirSync(outDir, { recursive: true });
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let loaded = null, P = null, line = null, plan = null;
  for (const spot of spots) {
    const [id, what, view = 'driver'] = spot.split(':');
    const def = TRACKS.find((t) => t.id === id);
    if (loaded !== id) {
      P = new TrackPath(def);
      line = racingLine(P);
      await page.goto(`${base}?track=${id}&ai=1&laps=1&quality=full${HEADED ? '' : '&webgl=1'}${process.env.EXTRA ?? ''}`);
      await page.waitForFunction(() => window.__game?.race, null, { timeout: 240000 });
      // the plan the game built (it also keeps clear of stands, buildings and masts, which Node doesn't know)
      plan = await page.evaluate(() => {
        const { zones, boards, signs, posts } = window.__game.track.furniture;
        return JSON.parse(JSON.stringify({ zones, boards, signs, posts }));
      });
      await page.evaluate(() => {
        for (let el = document.querySelector('canvas'); el && el !== document.body; el = el.parentElement) {
          for (const sib of el.parentElement.children) if (sib !== el && sib.tagName !== 'SCRIPT') sib.style.setProperty('display', 'none', 'important');
        }
      });
      await page.waitForTimeout(1500);
      loaded = id;
    }
    const cam = camFor(P, line, plan, what, view);
    await page.evaluate((c) => { window.__fixedCam = c; }, cam);
    await page.waitForTimeout(1500); // the terrain near the camera streams in
    const file = `${id}-${what.replace('@', '-')}-${view}.jpg`;
    await page.screenshot({ path: join(outDir, file), type: 'jpeg', quality: 88 });
    console.log(file);
  }
  if (errors.length) console.log(`page errors: ${[...new Set(errors)].slice(0, 3).join(' | ')}`);
} finally {
  await browser.close();
  await server.close();
}
