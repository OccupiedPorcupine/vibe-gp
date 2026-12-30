// Screenshots of the trackside furniture (#187): braking boards, marshal posts and pit-lane signs,
// from a driver's eye and from a chase camera, with the camera pinned by window.__fixedCam (dev
// builds, src/main.js).
//
//   node scripts/furniture-shots.mjs [outDir] [spot ...]        (default outDir: ./furniture-shots)
//   spot: track:what[:view], what = zone<n>[@m] (the n-th major braking zone, 0 = the first after the line;
//         the eye m before its corner, default LEAD),
//         post<n> | board<n> (the n-th marshal post or board) | turn<n> (the n-th corner's turn board), pitIn | limit | limitEnd | pitExit (the pit-lane signs), sector1 | sector2 | timing (the sector and timing-line markers; a driver's eye 30 m before it, or sector1@100: 100 m), or s<metres>;
//         break<n>: drive your car into board n (#234, one on the run-off), shoot the broken board from the side
//         as its pieces fly, and check it broke (cut out of the furniture mesh, two harmless pieces, no damage,
//         only the knock) and that a restart (R) puts it back; prints ok / FAIL lines (VERBOSE=1: and where its pieces are);
//         fire<n> | medical<n> (the n-th fire-extinguisher post / medical point), pitwarn<d> (the pit-entry warning board d m out: 300, 200, 100),
//         view = driver | chase | side (default: driver)
//   node scripts/furniture-shots.mjs shots monza:zone0 monza:zone0:chase spa:post3:side lasvegas:zone1
//   W=1600 H=900 NIGHT=1 ...
//   FLAG=yellow|sc  the marshal panels under a yellow in the post's sector (post<n> spots), or the safety car (#187)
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
  const m = /^(zone|post|board|turn|fire|medical|pitwarn)(\d+)(?:@(\d+))?$/.exec(what);
  if (m && m[1] === 'zone') s = plan.zones[+m[2]].corner * P.ds - (m[3] ? +m[3] : LEAD);
  else if (m) item = m[1] === 'post' ? plan.posts[+m[2]] : m[1] === 'fire' ? plan.aids.filter((a) => a.kind === 'extinguisher')[+m[2]] : m[1] === 'medical' ? plan.aids.filter((a) => a.kind === 'medical')[+m[2]] : m[1] === 'pitwarn' ? plan.boards.find((b) => b.pitWarn === +m[2]) : m[1] === 'turn' ? plan.boards.find((b) => b.turn === +m[2]) : plan.boards[+m[2]];
  else if (/^s\d+$/.test(what)) s = +what.slice(1);
  else {
    const face = what === 'pitIn' ? /^pitIn/ : new RegExp(`^${what.replace(/@\d+$/, '')}$`);
    item = [...plan.signs, ...plan.markers].find((it) => face.test(it.face));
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
    // from the racing line 30 m before it (what@m: m before it), looking at it
    const a = pose(s - (/@(\d+)$/.exec(what)?.[1] ?? 30));
    const up = view === 'chase' ? 2.6 : 1;
    return { x: a.x, y: a.y + up, z: a.z, tx: item.x, ty: P.py[i] + 1.5, tz: item.z };
  }
  if (view === 'chase') return look(s, 6, 2.6, 40);
  return look(s, 0, 1.0, 60);
}

/**
 * break<n>: your car, 45 m before board `b` at the road's edge, aimed at it at 100 km/h and
 * coasting; the shot from the side just after it hits (BREAK_SHOT=ms, default 120); then the
 * checks, and R to restart.
 */
async function breakBoard(page, P, b, file) {
  const ok = (cond, label, detail = '') => console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}${detail ? `  (${detail})` : ''}`);
  const i = b.ground.i, side = Math.sign(b.ground.lat);
  const from = P.wrap(i - Math.round(45 / P.ds)), lat0 = side * (P.hwI[from] - 1.2);
  const sx = P.px[from] + P.leftX(from) * lat0, sz = P.pz[from] + P.leftZ(from) * lat0;
  const q = P.query(sx, sz);
  const start = { x: sx, z: sz, y: P.heightAt(q.s, q.lateral), yaw: Math.atan2(b.x - sx, b.z - sz), speed: 28 };
  // from the side: 8 m towards the track from it and 6 m back up the lap, looking a little past it
  const s = i * P.ds, a = P.poseAt(s - 6, b.ground.lat - side * 8), t = P.poseAt(s + 4, b.ground.lat);
  const cam = { x: a.x, y: a.y + 1.8, z: a.z, tx: t.x, ty: P.roadY(i, b.ground.lat) + 0.8, tz: t.z };
  await page.waitForFunction(() => !window.__game.startLights.holding, null, { timeout: 30000 });
  await page.evaluate(({ start, cam }) => {
    const g = window.__game, t = g.track;
    const total = (d) => [...d.wing, d.rearWing, ...d.floor, ...d.sidepod, ...d.mirror, ...d.suspension, ...d.tyre, d.engine].reduce((x, y) => x + y, 0);
    window.__index = Array.from(t.furnitureMesh.mesh.geometry.index.array);
    window.__hits = [];
    const orig = t.boards.onBreak;
    t.boards.onBreak = (board, car, speed) => {
      window.__hits.push({ id: board.plan.id, player: car === g.physics, speed, after: Math.hypot(car.vel.x, car.vel.z), damage: total(car.damage) });
      orig(board, car, speed);
    };
    const p = g.physics;
    p.reset({ x: start.x, z: start.z, y: start.y, yaw: start.yaw });
    p.vel.x = Math.sin(start.yaw) * start.speed;
    p.vel.z = Math.cos(start.yaw) * start.speed;
    p.speed = start.speed;
    for (const w of p.wheels) w.omega = start.speed / w.r;
    window.__fixedCam = cam;
  }, { start, cam });
  await page.waitForFunction(() => window.__hits.length > 0, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(+(process.env.BREAK_SHOT ?? 120)); // ms after the hit
  await page.screenshot({ path: file, type: 'jpeg', quality: 88 });
  console.log(file.split('/').pop());
  const got = await page.evaluate((id) => {
    const g = window.__game, idx = g.track.furnitureMesh.mesh.geometry.index.array;
    let cut = 0;
    for (let k = 0; k < idx.length; k++) if (idx[k] !== window.__index[k]) cut++;
    return { hits: window.__hits, broken: g.track.boards.broken, mine: g.track.boards.boards[id].broken, cut, pieces: g.car.pieces.map((p) => !!p.harmless), at: g.car.pieces.map((p) => { const o = p.obj.position; const q = g.track.path.query(o.x, o.z); return `rest ${p.rest} y ${(o.y - g.track.path.heightAt(q.s, q.lateral)).toFixed(2)} ground ${(g.track.field.sample(o.x, o.z).y - g.track.path.heightAt(q.s, q.lateral)).toFixed(2)} lat ${q.lateral.toFixed(1)} s ${q.s.toFixed(0)} h ${p.hx.toFixed(2)},${p.hy.toFixed(2)},${p.hz.toFixed(2)}`; }) };
  }, b.id);
  if (process.env.VERBOSE) console.log(got.at.join('\n'), b.ground.i * P.ds);
  const h = got.hits[0];
  ok(got.hits.length === 1 && h.player && h.id === b.id && got.mine, `the car broke board ${b.face} (#${b.id})`, `${got.hits.length} hits`);
  if (h) ok(h.damage === 0 && h.after < h.speed && h.after > h.speed * 0.97, '  no damage, only the knock', `${(h.speed * 3.6).toFixed(0)} -> ${(h.after * 3.6).toFixed(0)} km/h, damage ${h.damage}`);
  ok(got.cut > 0, '  cut out of the furniture mesh', `${got.cut} index entries zeroed`);
  ok(got.pieces.length === 2 && got.pieces.every(Boolean), '  thrown as two harmless pieces', JSON.stringify(got.pieces));
  await page.keyboard.press('KeyR'); // restart
  await page.waitForTimeout(500);
  const back = await page.evaluate(() => {
    const g = window.__game, idx = g.track.furnitureMesh.mesh.geometry.index.array;
    let diff = 0;
    for (let k = 0; k < idx.length; k++) if (idx[k] !== window.__index[k]) diff++;
    return { broken: g.track.boards.broken, diff, pieces: g.car.pieces.length };
  });
  ok(back.broken === 0 && back.diff === 0 && back.pieces === 0, '  a restart puts it back', JSON.stringify(back));
  await page.evaluate(() => { window.__fixedCam = null; });
}

const root = resolve(import.meta.dirname, '..');
const server = await createServer({ root, logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launchPersistentContext(join('/tmp', `furniture-shots-profile-${process.pid}`), {
  executablePath: CHROME, headless: !HEADED, viewport: { width: W, height: H },
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', ...(HEADED ? ['--window-position=-4000,0'] : [])], // (HEADED: off-screen, never in the way)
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
        const { zones, boards, signs, posts, aids, markers } = window.__game.track.furniture;
        return JSON.parse(JSON.stringify({ zones, boards, signs, posts, aids, markers }));
      });
      await page.evaluate(() => {
        for (let el = document.querySelector('canvas'); el && el !== document.body; el = el.parentElement) {
          for (const sib of el.parentElement.children) if (sib !== el && sib.tagName !== 'SCRIPT') sib.style.setProperty('display', 'none', 'important');
        }
      });
      await page.waitForTimeout(1500);
      loaded = id;
    }
    if (/^break\d+$/.test(what)) {
      await breakBoard(page, P, plan.boards[+what.slice(5)], join(outDir, `${id}-${what}-side.jpg`));
      continue;
    }
    const cam = camFor(P, line, plan, what, view);
    await page.evaluate((c) => { window.__fixedCam = c; }, cam);
    // FLAG=yellow | sc: the marshal panels under a yellow in the spot's sector (post<n>), or the safety car
    if (process.env.FLAG) {
      const pm = /^post(\d+)$/.exec(what);
      const sPost = pm ? plan.posts[+pm[1]].ground.i * P.ds : cam.s ?? 0;
      await page.evaluate(({ mode, s }) => {
        const f = window.__game.race.flags;
        if (mode === 'sc') Object.defineProperty(f, 'underSC', { get: () => true, configurable: true });
        else f.until[f.sectorOf(s)] = f.time + 1e9;
      }, { mode: process.env.FLAG, s: sPost });
    }
    await page.waitForTimeout(1500); // the terrain near the camera streams in
    const file = `${id}-${what.replace('@', '-')}-${view}${process.env.FLAG ? `-${process.env.FLAG}` : ''}.jpg`;
    await page.screenshot({ path: join(outDir, file), type: 'jpeg', quality: 88 });
    console.log(file);
  }
  if (errors.length) console.log(`page errors: ${[...new Set(errors)].slice(0, 3).join(' | ')}`);
} finally {
  await browser.close();
  await server.close();
}
