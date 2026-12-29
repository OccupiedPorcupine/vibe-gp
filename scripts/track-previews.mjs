// The circuit-select screen's background pictures: one 16:9 shot of each circuit, written to
// public/previews/<id>.jpg (the menu loads them lazily, see Menu in src/main.js).
//
//   node scripts/track-previews.mjs [id ...]                 (default: every circuit in src/tracks/index.js)
//   pnpm previews [id ...]
//   OUT=<dir> W=1280 H=720 Q=74 node scripts/track-previews.mjs monza spa
//   SPOT='{"corner":"Eau Rouge","side":1}' OUT=/tmp/try node scripts/track-previews.mjs spa   (try a view: overrides SPOTS)
//
// The default view is high over the back of the starting grid, from the side away from the pit
// lane, looking up the start straight past the cars at the pits and the grandstands. SPOTS below
// overrides it per circuit, for one where another stretch reads better: any of
//   at:    lap metres of the camera (default: 25 m behind the last grid slot)
//   lat:   lateral offset of the camera (m, + = left of the driving direction; default: just off the
//          road on the side away from the pit lane)
//   up:    camera height over the road (m, default 10)
//   ahead: how far up the lap it looks (m, default 190)
//   latT:  lateral offset of the point it looks at (default: a third of the way to the pits)
//   upT:   height of that point (default 0)
//   corner: a corner's name from the circuit's `corners`: the camera stands `before` m (default 120)
//          back up the lap from it, on side `side` (+1 left, -1 right; default -1) `off` m (default 8)
//          off the road, and looks `past` m (default 30) beyond it. The cars stay on the grid, so
//          that view has an empty road.
// Night circuits come out at night by themselves (the game lights them under floodlights).
//
// Starts its own Vite dev server on a free port (and stops it), drives Chrome headless on the
// WebGL backend (?webgl=1) through playwright-core (PLAYWRIGHT_FROM=<dir with
// node_modules/playwright-core>), holds the start lights so the grid stays put, hides the HUD,
// pins the camera with window.__fixedCam (dev builds, src/main.js) and saves a JPEG.
import { createRequire } from 'node:module';
import { mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
const root = resolve(import.meta.dirname, '..');
const outDir = process.env.OUT ?? join(root, 'public/previews');
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720);
const Q = +(process.env.Q ?? 74); // JPEG quality: ~60-140 KB a shot at 1280x720
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** Per-circuit overrides of the default view (see the top of the file). */
const SPOTS = {
  oval: { up: 14, ahead: 260 },
  spa: { corner: 'Eau Rouge', side: 1, before: 160, up: 12 }, // down from La Source to Eau Rouge and the Raidillon climb
  nurburgring: { up: 20 }, // over the bridge across the start straight
  nordschleife: { up: 20 },
};

/** The camera for a circuit: { x, y, z, tx, ty, tz }. */
function camFor(P, spot = {}) {
  const L = P.length, wrap = (s) => ((s % L) + L) % L;
  if (spot.corner) {
    const i = P.anchorIndex(spot.corner);
    if (i < 0) throw new Error(`${P.def?.id ?? ''}: no corner named ${spot.corner}`);
    const sc = i * P.ds, at = wrap(sc - (spot.before ?? 120)), to = wrap(sc + (spot.past ?? 30));
    const side = spot.side ?? -1;
    const a = P.poseAt(at, side * (P.hwAt(at) + (spot.off ?? 8))), b = P.poseAt(to, spot.latT ?? 0);
    return { x: a.x, y: P.heightAt(at) + (spot.up ?? 10), z: a.z, tx: b.x, ty: P.heightAt(to) + (spot.upT ?? 0), tz: b.z };
  }
  const back = P.gridS(21), front = P.gridS(0);
  const pit = P.pit?.side ?? 1; // the side the pit lane is on (+1 = left)
  const at = spot.at ?? back - 25;
  const hw = P.hwAt(wrap(at));
  const lat = spot.lat ?? -pit * (hw + 2);
  const ahead = spot.ahead ?? Math.max(190, front - at + 40);
  const latT = spot.latT ?? pit * hw * 0.35;
  const a = P.poseAt(wrap(at), lat), b = P.poseAt(wrap(at + ahead), latT);
  return { x: a.x, y: P.heightAt(wrap(at)) + (spot.up ?? 10), z: a.z, tx: b.x, ty: P.heightAt(wrap(at + ahead)) + (spot.upT ?? 0), tz: b.z };
}

const ids = process.argv.slice(2);
const list = ids.length ? ids.map((id) => TRACKS.find((t) => t.id === id) ?? (() => { throw new Error(`no circuit ${id}`); })()) : TRACKS;

const server = await createServer({ root, logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launchPersistentContext(join('/tmp', `track-previews-profile-${process.pid}`), {
  executablePath: CHROME, headless: true, viewport: { width: W, height: H },
  args: ['--ignore-gpu-blocklist'],
});
mkdirSync(outDir, { recursive: true });
const errors = [];
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  page.on('pageerror', (e) => errors.push(e.message));
  for (const def of list) {
    const t0 = Date.now();
    const cam = camFor(new TrackPath(def), process.env.SPOT ? JSON.parse(process.env.SPOT) : SPOTS[def.id]);
    await page.goto(`${base}?track=${def.id}&ai=21&laps=1&quality=full&webgl=1`);
    // (the race is set up before the loading screen's shader compile is done: wait for that too)
    await page.waitForFunction(() => window.__game?.race && window.__game.track && !document.querySelector('#loading.visible'), null, { timeout: 300000 });
    await page.evaluate((c) => {
      const g = window.__game;
      g.startLights.time = -1e9; // the lights never come on: the grid stays where it is
      window.__fixedCam = c;
      // no green arrow over the player's pit box (src/boxMarker.js: the group with the 4-sided cone)
      for (const o of g.scene.children) {
        let arrow = false;
        o.traverse((m) => { if (m.geometry?.type === 'ConeGeometry' && m.geometry.parameters.radialSegments === 4) arrow = true; });
        if (arrow) Object.defineProperty(o, 'visible', { get: () => false, set() {} });
      }
      for (let el = document.querySelector('canvas'); el && el !== document.body; el = el.parentElement) {
        for (const sib of el.parentElement.children) if (sib !== el && sib.tagName !== 'SCRIPT') sib.style.setProperty('display', 'none', 'important');
      }
    }, cam);
    await page.waitForTimeout(3000); // the terrain and scenery near the camera stream in
    const file = join(outDir, `${def.id}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: Q });
    console.log(`${def.id}.jpg  ${(statSync(file).size / 1024).toFixed(0)} KB  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) console.log(`page errors: ${[...new Set(errors)].slice(0, 3).join(' | ')}`);
