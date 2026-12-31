// Paints each team's livery texture for the model car's painted shell (src/carAsset.js liveryOf):
//
//   node tools/car-asset/build.mjs <source .blend> --bake-mesh=/tmp/shell.glb   (the shell, once)
//   node tools/car-asset/bake-liveries.mjs /tmp/shell.glb [teamIds|all] [--webgl]
//
// Writes public/models/liveries/<team>.webp (1024 px) and <team>-2k.webp (2048 px, the player's
// car on High). Re-run when a team's livery (src/teams/*.js body, its body sponsors) or the shell
// changes. Starts a Vite dev server and drives Chrome (headless, the real GPU) over the DevTools
// protocol through tools/car-asset/bake.html, which draws the livery into the shell's uv layout.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const args = process.argv.slice(2);
const [shellPath, which = 'all'] = args.filter((a) => !a.startsWith('--'));
if (!shellPath) throw new Error('usage: node tools/car-asset/bake-liveries.mjs <shell.glb> [teamIds|all] [--webgl]');
const GL = args.includes('--webgl') ? '&webgl=1' : '';
const SIZES = [2048, 1024];
const NAME = { 2048: '-2k', 1024: '' };
const root = resolve(import.meta.dirname, '../..');
const outDir = join(root, 'public/models/liveries');
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { TEAMS } = await import('../../src/teams.js');
const ids = which === 'all' ? TEAMS.map((t) => t.id) : which.split(',');

const shell = readFileSync(resolve(shellPath));
const server = await createServer({
  root, logLevel: 'error', server: { port: 0, strictPort: false },
  plugins: [{ name: 'bake-shell', configureServer(s) {
    s.middlewares.use('/__bake/shell.glb', (req, res) => { res.setHeader('content-type', 'model/gltf-binary'); res.end(shell); });
  } }],
});
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');

const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => p && existsSync(p));
if (!CHROME) throw new Error('Chrome not found (set CHROME=path)');
const port = 9300 + Math.floor(Math.random() * 600);
const profile = mkdtempSync(join(tmpdir(), 'livery-bake-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', 'about:blank'], { stdio: 'ignore' });

let ws, nextId = 1;
const waiting = new Map();
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = nextId++;
  waiting.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expression, sessionId) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

let code = 0;
try {
  let ver;
  for (let i = 0; i < 60 && !ver; i++) {
    await sleep(250);
    ver = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => null);
  }
  if (!ver) throw new Error('Chrome did not start');
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = waiting.get(m.id);
    if (!p) return;
    waiting.delete(m.id);
    if (m.error) p.rej(new Error(m.error.message));
    else p.res(m.result);
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Page.navigate', { url: `${base}/tools/car-asset/bake.html?${GL.slice(1)}` }, sessionId);
  let ready = null;
  for (let i = 0; i < 480 && !ready; i++) {
    await sleep(500);
    ready = await evaluate('JSON.stringify(window.__bakeReady ?? null)', sessionId).then(JSON.parse).catch(() => null);
  }
  if (!ready) throw new Error('the bake page did not get ready');
  console.log(`bake page: ${ready.adapter}, shell ${ready.vertices} vertices (around() in ${Math.round(ready.aroundMs)} ms)`);
  mkdirSync(outDir, { recursive: true });
  for (const id of ids) {
    const out = await evaluate(`window.bake(${JSON.stringify(id)}, ${JSON.stringify(SIZES)})`, sessionId);
    for (const s of SIZES) {
      const file = join(outDir, `${id}${NAME[s]}.webp`);
      writeFileSync(file, Buffer.from(out[s], 'base64'));
      console.log(`${file.replace(root + '/', '')}: ${Buffer.from(out[s], 'base64').length} bytes`);
    }
  }
} catch (e) {
  console.error(String(e.stack ?? e.message ?? e));
  code = 1;
} finally {
  ws?.close();
  chrome.kill();
  await server.close();
  rmSync(profile, { recursive: true, force: true });
}
process.exit(code);
