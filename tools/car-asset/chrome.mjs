// Headless Chrome (the real GPU) driven over the DevTools protocol, for the car asset tools
// (bake-liveries.mjs, source-livery.mjs): withChrome(async (page) => ...), page.open(url) and
// page.evaluate(expression) (awaited, returned by value).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function withChrome(fn) {
  const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome',
    'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => p && existsSync(p));
  if (!CHROME) throw new Error('Chrome not found (set CHROME=path)');
  const port = 9300 + Math.floor(Math.random() * 600);
  const profile = mkdtempSync(join(tmpdir(), 'car-asset-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let ws, nextId = 1;
  const waiting = new Map();
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const id = nextId++;
    waiting.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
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
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const open = (url) => send('Page.navigate', { url }, sessionId);
    /** Polls `expression` every half second until it's truthy (its value), or null after `ms`. */
    const until = async (expression, ms = 240000) => {
      for (let t = 0; t < ms; t += 500) {
        await sleep(500);
        const v = await evaluate(expression).catch(() => null);
        if (v) return v;
      }
      return null;
    };
    return await fn({ open, evaluate, until });
  } finally {
    ws?.close();
    const exited = chrome.exitCode !== null ? Promise.resolve() : new Promise((r) => chrome.once('exit', r));
    chrome.kill();
    await Promise.race([exited, sleep(5000)]);
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
