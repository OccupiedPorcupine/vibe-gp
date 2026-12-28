// Is a track built the same with and without the terrain workers? (issue #149)
//
//   pnpm dev                       (or PORT=... / URL=...)
//   node scripts/track-hash.mjs [track ...]        (default: every track; headless on the WebGL backend, HEADED=1 for a window)
//
// For each track it loads ?track=X once with ?workers=0 (everything on the main thread) and once
// with the workers, and compares a hash of what was built: every mesh's geometry buffers and
// instance matrices (sorted, so the order of the scene's children doesn't matter), the land's baked
// shadow texture, and the terrain height at 4000 points. Exits 1 on any difference.
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
// Headless by default, on the WebGL backend (?webgl=1; headless Chrome has no WebGPU adapter); HEADED=1: a window, WebGPU.
const HEADED = !!process.env.HEADED, GL = HEADED ? '' : '&webgl=1';
const base = process.env.URL ?? `http://localhost:${process.env.PORT ?? 5173}/`;
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = '/tmp/vibegp-track-hash-profile';
rmSync(profile, { recursive: true, force: true });
const browser = await chromium.launchPersistentContext(profile, {
  executablePath: CHROME, headless: !HEADED, viewport: { width: 1280, height: 800 },
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const page = browser.pages()[0] ?? (await browser.newPage());
const hashIn = () => {
  const fnv = (arr) => {
    const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    let a = 2166136261;
    for (let i = 0; i < u.length; i++) a = Math.imul(a ^ u[i], 16777619) >>> 0;
    return a;
  };
  const { track } = window.__game;
  const rows = [];
  track.group.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    rows.push([o.type, o.count ?? '', o.material.type, g.attributes.position?.count ?? 0,
      ...Object.keys(g.attributes).sort().map((k) => `${k}:${fnv(g.attributes[k].array)}`),
      g.index ? fnv(g.index.array) : '', o.instanceMatrix ? fnv(o.instanceMatrix.array) : ''].join('|'));
  });
  rows.sort();
  let all = 2166136261;
  for (const ch of rows.join('\n')) all = Math.imul(all ^ ch.charCodeAt(0), 16777619) >>> 0;
  // the terrain's heights
  const b = track.path.bounds(), hs = new Float64Array(4000);
  for (let k = 0; k < hs.length; k++) {
    const u = ((k * 7919) % 4000) / 4000, v = ((k * 104729) % 4000) / 4000;
    hs[k] = track.field.sample(b.minX + (b.maxX - b.minX) * u, b.minZ + (b.maxZ - b.minZ) * v).y;
  }
  const tex = (t) => (t?.image?.data ? fnv(t.image.data) : 0);
  return { meshes: rows.length, geometry: all, heights: fnv(hs), land: tex(track.land?.texture), shade: tex(track.land?.shade), far: tex(track.land?.far?.texture) };
};
const ids = process.argv.length > 2 ? process.argv.slice(2) : [...(await import('node:fs')).readFileSync(new URL('../src/tracks/index.js', import.meta.url), 'utf8').matchAll(/^import (\w+) from '\.\/\1\.js';$/gm)].map((m) => m[1]);
let bad = 0;
for (const id of ids) {
  const res = [];
  for (const mode of ['&workers=0', '']) {
    await page.goto(`${base}?track=${id}&ai=1${mode}${GL}`);
    await page.waitForFunction(() => window.__game?.track?.def && window.__loadDone !== false, null, { timeout: 300000 });
    await page.waitForTimeout(500);
    res.push(await page.evaluate(hashIn));
  }
  const same = JSON.stringify(res[0]) === JSON.stringify(res[1]);
  if (!same) bad++;
  console.log(`${id.padEnd(14)} ${same ? 'same' : 'DIFFERENT'}  ${JSON.stringify(res[0])}${same ? '' : '\n' + ' '.repeat(20) + JSON.stringify(res[1])}`);
}
await browser.close();
process.exit(bad ? 1 : 0);
