// A repeatable performance benchmark of the running game (docs/performance.md, issue #144).
//
//   pnpm dev                       (a dev server, or any URL via URL=)
//   node scripts/perf-bench.mjs [track ...]
//   TRACKS=spa,monaco QUALITY=auto,high DUR=20 PORT=5173 node scripts/perf-bench.mjs
//
// For each track and graphics setting it launches a headed Chrome with WebGPU and the frame cap
// off (--disable-gpu-vsync --disable-frame-rate-limit), so the frame time shows the work rather
// than the display rate, at a fixed 1440x900 viewport with deviceScaleFactor 2 (2880x1800
// pixels). It loads ?track=X&ai=10&perf=1 (High: &quality=full), lets the field settle, brings
// the window to the front, then records for DUR seconds:
//  - fps and the frame time p50 / p90 / p99, from requestAnimationFrame timestamps
//  - main-thread JS per animation frame: the time inside the page's own rAF callbacks
//    (requestAnimationFrame wrapped in an init script), which is the game's whole frame of work
//  - render CPU (time inside renderer.render), GPU time, draw calls and triangles, from the
//    ?perf=1 report (src/perf.js), averaged over the seconds recorded
// AI=21 races 22 cars (the game's FIELD_MAX raised locally, #152). PHONE=1 THROTTLE=4: a phone in landscape (844x390, touch) with the CPU 4x slower.
// CAPPED=1 leaves Chrome's frame cap on (to see that the GPU time doesn't depend on it).
// On Auto the quality governor steps down (mirrors off, lower resolution...) if frames stutter, e.g. while
// something else is using the machine; such a run is flagged and isn't comparable.
// CHROME_ARGS="--window-position=-2400,0" keeps the window off the screen (the machine is somebody's desk too).
// Run it at normal priority with the window in front (a background-QoS Chrome is throttled to
// about 9 fps), one run at a time, and never alongside a build or a check. A Mac with a sleeping
// display, or a window hidden behind another, measures nothing.
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');

const tracks = (process.argv.length > 2 ? process.argv.slice(2) : (process.env.TRACKS ?? 'spa,monaco,lasvegas,nordschleife').split(','));
const qualities = (process.env.QUALITY ?? 'auto,high').split(',');
const DUR = +(process.env.DUR ?? 20), SETTLE = +(process.env.SETTLE ?? 10);
const base = process.env.URL ?? `http://localhost:${process.env.PORT ?? 5173}/`;
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = '/tmp/vibegp-perf-bench-profile';
const AI = +(process.env.AI ?? 10); // opponents (AI=21: the 22-car field, which needs the game's FIELD_MAX raised, #152)
// PHONE=1: a phone in landscape (844x390 at 3x, touch: the game's phone profile and layout), THROTTLE=4: the CPU run 4x slower (CDP)
const PHONE = !!process.env.PHONE, THROTTLE = +(process.env.THROTTLE ?? 1);

const pct = (a, q) => (a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const f1 = (x) => (x == null ? '-' : x.toFixed(1));
const f2 = (x) => (x == null ? '-' : x.toFixed(2));

async function run(track, quality) {
  rmSync(profile, { recursive: true, force: true });
  const browser = await chromium.launchPersistentContext(profile, {
    executablePath: CHROME, headless: false, ...(PHONE ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }),
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', ...(process.env.CAPPED ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']),
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', ...(process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(' ') : [])],
  });
  try {
    const page = browser.pages()[0] ?? (await browser.newPage());
    if (THROTTLE > 1) await (await browser.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      const b = (window.__bench = { on: false, frames: [], js: [] });
      window.requestAnimationFrame = (cb) => raf((ts) => {
        const t0 = performance.now();
        try { return cb(ts); } finally {
          if (b.on) { b.frames.push(ts); b.js.push(performance.now() - t0); }
        }
      });
    });
    const q = (quality === 'high' ? '&quality=full' : '') + (process.env.EXTRA ?? ''); // EXTRA=&bundles=0: more URL switches
    await page.goto(`${base}?track=${track}&ai=${AI}&perf=1${q}`);
    // (with AI=0 there is no race object: wait for the player's physics instead; it hung here for the full timeout)
    await page.waitForFunction(() => window.__game?.physics && window.__game?.track?.path && window.__perfReport, null, { timeout: 240000 });
    await page.waitForTimeout(SETTLE * 1000);
    // pin the camera at the player's grid slot (driver's eye, looking down the straight), so every
    // run draws the same scene, with the mirrors on: the cars driving about change little
    await page.evaluate(() => {
      const g = window.__game, P = g.track.path, c = g.car.group.position;
      const i = Math.round((g.physics.trackS / P.length) * P.N) % P.N, j = (i + 6) % P.N;
      const dx = P.px[j] - P.px[i], dz = P.pz[j] - P.pz[i], l = Math.hypot(dx, dz);
      window.__fixedCam = { x: c.x, y: c.y + 1.2, z: c.z, tx: c.x + (dx / l) * 400, ty: c.y + 1.2, tz: c.z + (dz / l) * 400 };
    });
    await page.waitForTimeout(1500);
    await page.bringToFront();
    await page.evaluate(() => { window.__perfReport.clear(); const b = window.__bench; b.frames.length = 0; b.js.length = 0; b.on = true; });
    await page.waitForTimeout(DUR * 1000);
    const d = await page.evaluate(() => {
      const b = window.__bench; b.on = false;
      return { frames: b.frames, js: b.js, report: [...window.__perfReport], gl: !!window.__game.renderer.backend?.isWebGLBackend, ratio: window.__game.renderer.getPixelRatio() };
    });
    const dts = d.frames.slice(1).map((t, i) => t - d.frames[i]).filter((x) => x < 1000);
    const sorted = [...dts].sort((a, b) => a - b);
    const js = [...d.js].sort((a, b) => a - b);
    const lines = d.report.filter((r) => r.fps > 0);
    const gpu = lines.map((r) => r.gpu).filter((v) => v != null);
    return {
      track, quality, backend: d.gl ? 'webgl' : 'webgpu', fps: d.frames.length / DUR, p50: pct(sorted, 0.5), p90: pct(sorted, 0.9), p99: pct(sorted, 0.99),
      js: mean(d.js), jsP90: pct(js, 0.9), cpu: mean(lines.map((r) => r.cpu)), gpu: gpu.length ? mean(gpu) : null,
      step: Math.max(0, ...lines.map((r) => +(/step (\d+)/.exec(r.quality)?.[1] ?? 0))), draws: mean(lines.map((r) => r.draws)), drawsMin: Math.min(...lines.map((r) => r.draws)), drawsMax: Math.max(...lines.map((r) => r.draws)), shadow: mean(lines.map((r) => r.shadow)), tris: mean(lines.map((r) => r.tris)), ratio: d.ratio, errors: errors.slice(0, 2),
    };
  } finally {
    await browser.close();
  }
}

const rows = [];
console.log(`perf-bench: ${tracks.join(', ')} x ${qualities.join(', ')}; ${SETTLE} s settle + ${DUR} s record, ${base}`);
console.log('track         gfx   fps   p50   p90   p99 | JS/frame  render CPU   GPU | draws [min-max of the 1 s windows] (shadow)   Mtris');
for (const track of tracks) {
  for (const quality of qualities) {
    const r = await run(track, quality);
    rows.push(r);
    console.log(`${r.track.padEnd(13)} ${r.quality.padEnd(5)} ${r.fps.toFixed(0).padStart(4)} ${f1(r.p50).padStart(5)} ${f1(r.p90).padStart(5)} ${f1(r.p99).padStart(5)} | ${f2(r.js).padStart(8)} ${f2(r.cpu).padStart(11)} ${f2(r.gpu).padStart(6)} | ${r.draws.toFixed(0).padStart(5)} [${r.drawsMin}-${r.drawsMax}] (${r.shadow.toFixed(0)})  ${(r.tris / 1e6).toFixed(2)}${r.backend === 'webgl' ? '  [WebGL]' : ''}${r.step ? `  [GOVERNOR STEPPED DOWN x${r.step}: not comparable, run again]` : ''}${r.errors.length ? `  ERRORS: ${r.errors.join(' | ')}` : ''}`);
  }
}
if (process.env.JSON) console.log(JSON.stringify(rows));
