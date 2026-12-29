// Folded ribbons of the circuit as BUILT, in the browser (issue #146): every ribbon the game lays (road, kerbs, run-off,
// verges and grass, gravel, pit lane, barriers ...) is checked as it is made (ribbonGeometry in src/geometry.js: its
// triangles all wind one way, a quad folded back over its neighbours winds the other way on the inside of a turn tighter
// than the ribbon's offset). This loads each track and lists them, by where they are on the lap and which builder made them.
//   node scripts/road-folds.mjs [trackId ...]             (default: every track)
//   JSON=1 node scripts/road-folds.mjs spa                 also prints the entries
//   HEADED=1 node scripts/road-folds.mjs                   a visible window with WebGPU (default: headless, ?webgl=1)
//   FAIL=1 node scripts/road-folds.mjs                     exits 1 if any ribbon is still folded after the repair (the check the last PR turns on)
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { createServer } from 'vite';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
// Headless by default (no window on the user's screen), on the WebGL backend (?webgl=1: headless Chrome has WebGL2 on the GPU but no
// WebGPU adapter). HEADED=1 opens a window with WebGPU as before.
const HEADED = !!process.env.HEADED, GL = HEADED ? '' : '&webgl=1';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const ids = process.argv.slice(2);
const defs = TRACKS.filter((t) => !ids.length || ids.includes(t.id));
const server = await createServer({ root: resolve(import.meta.dirname, '..'), logLevel: 'error', server: { port: 0, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launchPersistentContext(join('/tmp', `road-folds-${process.pid}`), {
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: !HEADED,
  viewport: { width: 640, height: 360 }, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
let total = 0, fixedTotal = 0, pokedTotal = 0, unflagged = 0;
// Verge triangles allowed above the asphalt (1-50 cm), per track. Monaco (s 1423) and Spa (7 at s 256-260, by La Source): slivers up to 2 cm.
// Red Bull Ring (8 at s 3838-3856, up to 2 cm): the grass between the track and the pit lane's first metres, on the drop to the pit entry.
// Istanbul (10: s 260 at 9 m out and s 1422-1424 at 2 m out): 1-2 cm slivers where the re-sampled heights of the eased lap meet the verge.
const POKE_BUDGET = { monaco: 2, spa: 7, redbullring: 8, istanbul: 10 };
const overBudget = [];
try {
  const page = browser.pages()[0] ?? (await browser.newPage());
  await page.addInitScript(() => { window.__ribbonFolds = []; }); // ribbonGeometry (src/geometry.js) only records when this exists
  for (const def of defs) {
    await page.goto(`${base}?track=${def.id}&ai=1&laps=1${GL}`);
    await page.waitForFunction(() => window.__game?.race, null, { timeout: 240000 });
    const folds = await page.evaluate(() => {
      const P = window.__game.track.path, seen = new Set(), out = [];
      for (const f of window.__ribbonFolds ?? []) {
        const key = `${f.caller}|${f.at[0].toFixed(1)}|${f.at[2].toFixed(1)}`; // the track may be built more than once on a page
        if (seen.has(key)) continue;
        seen.add(key);
        const q = P.query(f.at[0], f.at[2]);
        out.push({ ...f, s: q.s, lateral: q.lateral });
      }
      return out;
    });
    // grass (verge ribbons and terrain) poking up through asphalt: its vertices and triangle centres over the drawn road, above it by 1 to 50 cm
    // (higher is ground over a tunnel or under a bridge, on purpose)
    const poke = await page.evaluate(() => {
      const g = window.__game, P = g.track.path, T = g.track, out = [];
      g.scene.updateMatrixWorld(true);
      const cell = 24, grid = new Set();
      for (let i = 0; i < P.N; i++) grid.add(`${Math.floor(P.px[i] / cell)},${Math.floor(P.pz[i] / cell)}`);
      for (const e of [P.pit]) if (e) for (let j = 0; j < e.N; j++) grid.add(`${Math.floor(e.px[j] / cell)},${Math.floor(e.pz[j] / cell)}`);
      const near = (x, z) => { const a = Math.floor(x / cell), b = Math.floor(z / cell); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (grid.has(`${a + i},${b + j}`)) return true; return false; };
      let tris = 0;
      g.scene.traverse((o) => {
        const pos = o.geometry?.attributes.position;
        if (!o.isMesh || !o.geometry.attributes.grass) return; // the grass: verge ribbons and the terrain
        const idx = o.geometry.index, m = o.matrixWorld.elements, n = idx ? idx.count : pos.count;
        const pt = (a) => [pos.getX(a) + m[12], pos.getY(a) + m[13], pos.getZ(a) + m[14]];
        for (let t = 0; t < n; t += 3) {
          const v = [0, 1, 2].map((k) => pt(idx ? idx.getX(t + k) : t + k));
          if (!near(v[0][0], v[0][2])) continue; // the terrain: only where there is a track
          tris++;
          let worst = 0, at = null;
          for (const p of [...v, [(v[0][0] + v[1][0] + v[2][0]) / 3, (v[0][1] + v[1][1] + v[2][1]) / 3, (v[0][2] + v[1][2] + v[2][2]) / 3]]) {
            const q = P.query(p[0], p[2]);
            if (Math.abs(q.lateral) <= Math.min(P.hwI[q.i], q.lateral > 0 ? P.wallL[q.i] : P.wallR[q.i]) - 0.1) { // on the track's asphalt
              const above = p[1] - T.roadHeight(p[0], p[2], q.i);
              if (above > worst) { worst = above; at = q; }
            }
            const pit = P.pit;
            if (pit) { // or the pit lane's
              const l = pit.query(p[0], p[2]), lat = l.lateral * pit.outer;
              if (l.j > 0 && l.j < pit.N - 1 && lat >= -3.4 && lat <= pit.outerHw(l.j) - 0.1) {
                const above = p[1] - T.laneHeight(p[0], p[2], l.j);
                if (above > worst) { worst = above; at = { s: q.s, lateral: q.lateral }; }
              }
            }
          }
          if (worst > 0.01 && worst < 0.5) out.push({ above: worst, s: at.s, lateral: at.lateral, mesh: pos.count, t, v: v.map((p) => p.map((x) => +x.toFixed(2))) });
        }
      });
      return { tris, out };
    });
    if (process.env.POKES) for (const p of poke.out.filter((x) => x.above < 0.5)) console.log('   poke', JSON.stringify(p));
    const pokes = poke.out.length;
    pokedTotal += pokes;
    if (pokes > (POKE_BUDGET[def.id] ?? 0)) overBudget.push(`${def.id}: ${pokes} (budget ${POKE_BUDGET[def.id] ?? 0})`);
    if (pokes) {
      const clusters = [];
      for (const p of poke.out.sort((a, b) => a.s - b.s)) {
        const c = clusters.at(-1);
        if (c && p.s - c.s1 < 15) { c.n++; c.s1 = p.s; c.max = Math.max(c.max, p.above); } else clusters.push({ s0: p.s, s1: p.s, n: 1, max: p.above });
      }
      console.log(`    grass above the asphalt: ${pokes} of ${poke.tris} verge triangles; ${clusters.slice(0, 8).map((c) => `s=${c.s0.toFixed(0)}-${c.s1.toFixed(0)} (${c.n}, up to ${(c.max * 100).toFixed(0)} cm)`).join(', ')}${clusters.length > 8 ? `, ... ${clusters.length} places` : ''}`);
    }
    const quads = folds.reduce((a, f) => a + f.quads, 0), left = folds.reduce((a, f) => a + f.left, 0);
    total += left;
    unflagged += folds.filter((f) => !f.quads).length; // pinned by the repair but not counted as folded (should be none)
    fixedTotal += quads;
    console.log(`${def.id.padEnd(14)} ${String(quads).padStart(4)} folded quads in ${folds.length} ribbons, ${left} still folded after the repair`);
    const by = new Map();
    for (const f of folds) by.set(f.caller.split(' < ')[1] ?? f.caller, (by.get(f.caller.split(' < ')[1] ?? f.caller) ?? []).concat(f));
    for (const [who, list] of by) console.log(`    ${who}: ${list.reduce((a, f) => a + f.quads, 0)} quads (${list.reduce((a, f) => a + f.left, 0)} left); ${list.slice(0, 6).map((f) => `s=${f.s.toFixed(0)} (${f.lateral > 0 ? 'L' : 'R'}${Math.abs(f.lateral).toFixed(0)} m, ${f.quads}q)`).join(', ')}${list.length > 6 ? ', ...' : ''}`);
    if (process.env.JSON) console.log(JSON.stringify(folds));
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`total: ${fixedTotal} folded quads found, ${total} still folded after the repair; ${pokedTotal} verge triangles above the asphalt; ${unflagged} ribbons repaired that were not counted as folded`);
if (overBudget.length) console.log(`grass above the asphalt over budget: ${overBudget.join(', ')}`);
if (process.env.FAIL && (total || overBudget.length)) process.exit(1);
