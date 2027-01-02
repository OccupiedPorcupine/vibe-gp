// The HUD at phone, tablet and desktop sizes (issue #211): a screenshot of each, and every HUD panel and touch control's
// box checked: on screen, and not overlapping another. Playwright's Chrome device emulation, not a real device.
//
//   pnpm dev   (PORT=5173, or URL=)
//   OUT=/tmp/hud-before node scripts/hud-shots.mjs [WxH[:touch] ...]     (default: the sizes below)
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/Users/chinmunyau/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/');
const { chromium } = require('playwright-core');
const base = process.env.URL ?? `http://localhost:${process.env.PORT ?? 5173}/`;
const out = process.env.OUT ?? '/tmp/hud-shots';
mkdirSync(out, { recursive: true });
const sizes = (process.argv.slice(2).length ? process.argv.slice(2) : ['844x390:touch', '932x430:touch', '740x360:touch', '1024x768:touch', '1440x900', '1024x560']).map((s) => {
  const [wh, t] = s.split(':'); const [w, h] = wh.split('x').map(Number); return { w, h, touch: !!t };
});
const SEL = { timing: '.timing', dash: '.dash', damage: '.damage-map', tower: '.standings', map: '.map', settings: '.settings-btn', steer: '#touch-steer', gas: '#touch .gas', brake: '#touch .brake', tools: '.touch-tools' };
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'] }); // (headless: no window)
let bad = 0;
for (const { w, h, touch } of sizes) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(touch ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  await page.goto(`${base}?track=spa&ai=${process.env.AI ?? 10}&laps=3`);
  await page.waitForFunction(() => window.__game?.race, null, { timeout: 120000 });
  await page.waitForTimeout(6000);
  const boxes = await page.evaluate((SEL) => {
    const r = {};
    for (const [k, s] of Object.entries(SEL)) {
      const el = document.querySelector(s);
      if (!el || el.hidden || getComputedStyle(el).display === 'none' || getComputedStyle(el).visibility === 'hidden') continue;
      const q = el.getBoundingClientRect();
      if (q.width) r[k] = { x: q.left, y: q.top, r: q.right, b: q.bottom };
    }
    return r;
  }, SEL);
  const problems = [];
  const names = Object.keys(boxes);
  for (const k of names) { const q = boxes[k]; if (q.x < -0.5 || q.y < -0.5 || q.r > w + 0.5 || q.b > h + 0.5) problems.push(`${k} off screen (${q.x.toFixed(0)},${q.y.toFixed(0)} to ${q.r.toFixed(0)},${q.b.toFixed(0)})`); }
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const a = boxes[names[i]], c = boxes[names[j]];
    if (names[i] === 'tools' || names[j] === 'tools' && false) continue;
    const ox = Math.min(a.r, c.r) - Math.max(a.x, c.x), oy = Math.min(a.b, c.b) - Math.max(a.y, c.y);
    if (ox > 1 && oy > 1) problems.push(`${names[i]} overlaps ${names[j]} (${ox.toFixed(0)} x ${oy.toFixed(0)} px)`);
  }
  bad += problems.length;
  console.log(`${w}x${h}${touch ? ' touch' : ''}: ${problems.length ? problems.join('; ') : 'ok'}`);
  await page.screenshot({ path: `${out}/${w}x${h}${touch ? '-touch' : ''}.png` });
  await ctx.close();
}
await b.close();
process.exitCode = bad ? 1 : 0;
