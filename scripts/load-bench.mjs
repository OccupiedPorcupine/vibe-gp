// Load-time benchmark: where does a track's loading time go? (issue #149)
//
//   pnpm dev                                   (or `pnpm build && pnpm preview` and URL=http://localhost:4173/)
//   node scripts/load-bench.mjs [track ...]
//   TRACKS=spa,nordschleife PORT=5173 REPS=3 WARM=1 node scripts/load-bench.mjs
//   pnpm build && pnpm preview, then URL=http://localhost:4173/ THROTTLE=1600,150 node scripts/load-bench.mjs   (production build, slow 4G)
//
// For each track, REPS times, it launches a headed Chrome with WebGPU and a fresh profile (so nothing
// is cached: a cold load, as a first visit), loads ?track=X&ai=10, then reloads the same page WARM
// times (the browser's HTTP and shader caches are warm now). For every load it prints:
//  - total: from the start of the navigation to the loading screen going away
//  - the loading screen's steps (the time between one label appearing and the next), which
//    include the shader compile ('Compiling shaders') and the map data fetch ('Loading map data')
//  - the build steps from track.timings (what Track.create() spent in each)
//  - long tasks: main-thread blocks of 50 ms or more (count, longest, and the total) from the
//    PerformanceObserver, which is what a frozen loading bar is made of
// Run it at normal priority with the window in front and nothing else heavy running; a Mac with a
// sleeping display, or a window hidden behind another, measures nothing.
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');

const tracks = process.argv.length > 2 ? process.argv.slice(2) : (process.env.TRACKS ?? 'spa,monaco,nordschleife,lasvegas').split(',');
const REPS = +(process.env.REPS ?? 3); // fresh profiles (cold loads) per track
const WARM = +(process.env.WARM ?? 1); // reloads after each cold load
const base = process.env.URL ?? `http://localhost:${process.env.PORT ?? 5173}/`;
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = '/tmp/vibegp-load-bench-profile';

const short = (l) => l.replace(/^(Laying out the|Preparing the|Mapping the land around it|Shaping the|Laying the|Building the|Raising the|Planting|Finishing) ?/, '') || l;

async function load(page, track) {
  const t0 = Date.now();
  await page.goto(`${base}?track=${track}&ai=10${process.env.EXTRA ?? ''}`);
  await page.waitForFunction(() => window.__loadDone, null, { timeout: 300000 });
  const total = (Date.now() - t0) / 1000;
  await page.waitForTimeout(500);
  const r = await page.evaluate(() => {
    const st = window.__steps, steps = {};
    for (let k = 0; k + 1 < st.length; k++) steps[st[k][0]] = Math.round(st[k + 1][1] - st[k][1]);
    const lt = window.__long;
    const pl = window.__game?.renderer?._pipelines; // (dev only) the GPU pipelines built so far: render + compute
    const pipelines = pl ? { render: [...(pl.caches?.values() ?? [])].filter((c) => c?.isRenderPipeline || c?.stageVertex).length || null, all: pl.caches?.size ?? null } : null;
    return { pipelines, timings: window.__game?.track.timings ?? [], // (a production build has no window.__game: build steps are then not listed)
      steps, startup: Math.round(st[0][1]), labels: st.slice(0, -1).map(([l], k) => `${l} ${Math.round(st[k + 1][1] - st[k][1])}`), long: { n: lt.length, max: Math.round(Math.max(0, ...lt)), sum: Math.round(lt.reduce((a, b) => a + b, 0)), over100: lt.filter((d) => d >= 100).length } };
  });
  return { total, ...r };
}

for (const track of tracks) for (let rep = 1; rep <= REPS; rep++) {
  rmSync(profile, { recursive: true, force: true });
  const browser = await chromium.launchPersistentContext(profile, {
    executablePath: CHROME, headless: false, viewport: { width: 1440, height: 900 },
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  try {
    await browser.addInitScript(() => {
      window.__steps = []; window.__long = []; window.__loadDone = false;
      try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(e.duration); }).observe({ type: 'longtask', buffered: true }); } catch {}
      const poll = () => {
        const el = document.querySelector('#loading .loading-step'), txt = el?.textContent ?? '';
        const last = window.__steps[window.__steps.length - 1];
        if (txt && (!last || last[0] !== txt)) window.__steps.push([txt, performance.now()]);
        const ld = document.getElementById('loading'); // the overlay hides by losing its 'visible' class (src/loading.js)
        if (window.__steps.length && ld && !ld.classList.contains('visible') && !window.__loadDone) {
          window.__steps.push(['done', performance.now()]);
          window.__loadDone = true;
        }
        requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    });
    const page = browser.pages()[0] ?? (await browser.newPage());
    await page.bringToFront();
    if (process.env.THROTTLE) { // THROTTLE=<down kbit/s>,<round trip ms>, e.g. 1600,150 (slow 4G as Lighthouse sets it)
      const [kbps, rtt] = process.env.THROTTLE.split(',').map(Number);
      const cdp = await browser.newCDPSession(page);
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: (kbps * 1000) / 8, uploadThroughput: (kbps * 1000) / 8 });
    }
    for (let run = 0; run <= WARM; run++) {
      const r = await load(page, track);
      const tm = r.timings.map(([l, ms]) => `${short(l)} ${ms}`).join(', ');
      const st = (k) => r.steps[k] ?? '?';
      console.log(`${track.padEnd(13)} #${rep} ${run === 0 ? 'cold' : 'warm'}  total ${r.total.toFixed(1)} s | map data ${st('Loading map data')} ms, shader compile ${st('Compiling shaders')} ms | pipelines ${r.pipelines ? `${r.pipelines.all}` : '?'} | long tasks: ${r.long.n} (>=100 ms: ${r.long.over100}), longest ${r.long.max} ms, total ${r.long.sum} ms`);
      console.log(`${' '.repeat(22)}start-up (navigation to the first label) ${r.startup} ms; loading-screen labels (ms): ${r.labels.join(', ')}`);
      console.log(`${' '.repeat(22)}build steps (ms): ${tm}`);
    }
  } finally {
    await browser.close();
  }
}
