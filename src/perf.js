// ?perf=1: a performance overlay and report (docs/performance.md).
//  - The overlay (top left): fps, frame time p50 / p90 / max over the last second, CPU time
//    spent inside renderer.render per frame (all calls: main view, mirrors, monitors), GPU
//    time per frame (every render pass, from WebGPU timestamp queries where the browser
//    has them: main.js asks for them with ?perf=1), the
//    number of render calls, draw calls and triangles per frame (with each call's share, and
//    the shadow-map passes three.js runs inside them), the pixel ratio and the
//    quality governor's step.
//  - window.__perfReport: a line every second for the first 30 s on track (warm-up hitches),
//    then one every 10 s while driving, with the same numbers plus frames over 50 ms.
//    window.__perfReport.table() prints it; .clear() starts it again.
// Without the flag createPerf returns null: nothing is wrapped and the loop does no extra work.

const SLOW_FRAME = 50; // ms: a frame this long is a visible hitch
const WARMUP = 30; // s on track logged second by second
const EVERY = 10; // s between report lines after that

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;

/**
 * The perf monitor, or null without ?perf=1. `quality()` describes the graphics setting and
 * the quality governor's step, for the overlay and report.
 */
export function createPerf(renderer, { quality = () => null } = {}) {
  if (new URLSearchParams(location.search).get('perf') !== '1') return null;
  return new Perf(renderer, quality);
}

class Perf {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.quality = quality;
    this.cur = this.blank(); // this frame so far
    // the window being summarised: one entry per frame
    this.win = [];
    this.winStart = performance.now();
    this.lastFrame = 0;
    this.report = [];
    this.report.table = () => console.table(this.report);
    this.report.clear = () => {
      this.report.length = 0;
      this.trackLoaded();
    };
    this.trackLoaded(); // onTrackFor: s driving since the track loaded (paused / menu time not counted)
    this.ready = false; // until a track is on screen
    window.__perfReport = this.report;
    this.latest = null;

    // renderer.info counts draws and triangles from the start of the animation frame, across
    // render calls, so each call's share is the change over it. Calls nest:
    //  - a shadow map (the scene from the light's orthographic camera) is drawn in a call
    //    inside the call that needs it: counted on its own, left out of that call's share;
    //  - with post-processing (src/post.js) the top-level call draws its full-screen quad,
    //    and the main view's scene is drawn in a call inside it, as are the passes' quads.
    // A view (a scene seen by a perspective camera: the main view, mirrors, monitors) gets
    // its own entry in the split, wherever it ran; the quads count only in the totals.
    const render = renderer.render.bind(renderer);
    const info = renderer.info.render;
    const open = []; // the draws of shadow maps and views nested in each open call
    renderer.render = (scene, camera) => {
      const d0 = info.drawCalls, tri0 = info.triangles, t0 = performance.now();
      open.push(0);
      const out = render(scene, camera);
      const ms = performance.now() - t0;
      const draws = info.drawCalls - d0, nested = open.pop();
      const c = this.cur;
      const shadow = open.length > 0 && scene.isScene && camera.isOrthographicCamera;
      if (shadow) c.shadow += draws;
      else if (scene.isScene) c.split.push(draws - nested);
      if (open.length) {
        if (shadow || scene.isScene) open[open.length - 1] += draws;
      } else {
        c.cpu += ms;
        c.calls++;
        c.draws += draws;
        c.tris += info.triangles - tri0;
      }
      return out;
    };

    // GPU time: the timestamp queries of every pass since the last read, over the frames
    // they came from (a read takes a frame or two to come back)
    this.gpuOn = !!renderer.backend.trackTimestamp;
    this.gpuFrames = 0;
    this.gpuPending = false;

    this.el = document.createElement('pre');
    this.el.id = 'perf';
    Object.assign(this.el.style, {
      position: 'fixed', left: '8px', top: '8px', zIndex: 1000, margin: 0, padding: '6px 8px',
      font: '11px/1.35 ui-monospace, Menlo, monospace', color: '#cfe', background: 'rgba(0,0,0,0.6)',
      borderRadius: '4px', pointerEvents: 'none', whiteSpace: 'pre',
    });
    document.body.appendChild(this.el);
  }

  /**
   * Once a frame, at the top of the animation loop: closes the frame before it. `driving` is
   * true while a race is running (not loading, in a menu or paused); only that time is reported.
   */
  frame(now, driving) {
    if (this.lastFrame) {
      const ms = now - this.lastFrame;
      if (ms < 1000) this.win.push({ ms, ...this.cur }); // longer: the tab was hidden
    }
    this.lastFrame = now;
    this.cur = this.blank();
    if (this.gpuOn) this.readGpu();

    if (now - this.winStart >= 1000) {
      const span = (now - this.winStart) / 1000;
      this.latest = this.summarise(this.win, span);
      this.show(this.latest);
      if (driving && this.ready) {
        // a report line covers every frame since the line before it
        this.onTrackFor += span;
        this.lineFrames.push(...this.win);
        this.lineSpan += span;
        if (this.onTrackFor >= this.nextLine) {
          this.report.push({ t: Math.round(this.onTrackFor), ...this.summarise(this.lineFrames, this.lineSpan) });
          this.lineFrames = [];
          this.lineSpan = 0;
          this.nextLine = this.onTrackFor < WARMUP ? Math.floor(this.onTrackFor) + 1 : Math.floor(this.onTrackFor / EVERY + 1) * EVERY;
        }
      }
      this.win = [];
      this.winStart = now;
    }
  }

  /**
   * Ask for the GPU time of the frames drawn since the last read; it lands on the window it comes back in.
   *
   * three.js's resolveTimestampsAsync() returns only the last top-level render call's passes (the
   * mirrors', say: tiny), and its per-pass times can't simply be added up either: a pass's
   * timestamps run from when the GPU began it to when it ended, so on a tile-based GPU that
   * overlaps one pass's vertex work with the previous pass's fragment work, or has a pass wait
   * for the one it reads, the sum comes out several times the real busy time (36 ms a frame on
   * High at 160 fps). So this takes the raw start and end stamps of every pass in the read
   * (copied as the pool maps its result buffer) and measures how long the GPU had at least one
   * pass running: the union of the intervals, over the animation frames since the last read.
   * That is the GPU's busy time per frame, whatever the passes' overlap and the frame cap.
   */
  readGpu() {
    this.gpuFrames++;
    // (a read that never comes back, e.g. the page was hidden under it, must not stop the next)
    if (this.gpuPending && performance.now() - this.gpuAsked < 3000) return;
    this.gpuAsked = performance.now();
    const pool = this.renderer.backend.timestampQueryPool?.render;
    if (pool?.resultBuffer?.getMappedRange && !('__stamps' in pool)) { // (WebGPU's pool; the WebGL2 one has no result buffer: no GPU figure there)
      // keep a copy of the raw stamps each time the pool maps them (it reads them in _resolveQueries)
      const buf = pool.resultBuffer, map = buf.getMappedRange.bind(buf);
      pool.__stamps = null;
      buf.getMappedRange = (offset, size) => {
        const range = map(offset, size);
        pool.__stamps = new BigUint64Array(range.slice(0));
        return range;
      };
    }
    const frames = this.gpuFrames;
    this.gpuFrames = 0;
    this.gpuPending = true;
    this.renderer.resolveTimestampsAsync('render').then(() => {
      const t = pool?.__stamps;
      pool && (pool.__stamps = null); // (a read with nothing new to resolve has no new stamps)
      if (!t || frames < 1) return;
      const iv = [];
      for (let i = 0; i + 1 < t.length; i += 2) if (t[i] > 0n && t[i + 1] > t[i]) iv.push([t[i], t[i + 1]]);
      iv.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      let busy = 0n, end = 0n;
      for (const [a, b] of iv) {
        if (a > end) { busy += b - a; end = b; } else if (b > end) { busy += b - end; end = b; }
      }
      const ms = Number(busy) / 1e6;
      if (ms > 0) this.cur.gpu.push(ms / frames);
    }).catch(() => {}).finally(() => (this.gpuPending = false));
  }

  blank() {
    return { cpu: 0, calls: 0, draws: 0, tris: 0, shadow: 0, split: [], gpu: [] };
  }

  /** A track starts loading: nothing is reported until it's on screen. */
  trackLoading() {
    this.ready = false;
  }

  /** The new track is on screen (the loading screen just went): the warm-up log starts again. */
  trackLoaded() {
    this.ready = true;
    this.win = [];
    this.winStart = this.lastFrame = performance.now();
    this.onTrackFor = 0;
    this.nextLine = 1;
    this.lineFrames = [];
    this.lineSpan = 0;
  }

  summarise(frames, span) {
    const n = frames.length || 1;
    const ms = frames.map((f) => f.ms).sort((a, b) => a - b);
    const sum = (k) => frames.reduce((a, f) => a + f[k], 0);
    const gpu = frames.flatMap((f) => f.gpu).sort((a, b) => a - b);
    const q = this.quality();
    return {
      fps: r1(frames.length / span),
      p50: r1(pct(ms, 0.5)),
      p90: r1(pct(ms, 0.9)),
      max: r1(ms[ms.length - 1] ?? 0),
      slow: frames.filter((f) => f.ms > SLOW_FRAME).length,
      cpu: r2(sum('cpu') / n), // ms inside renderer.render per frame
      gpu: gpu.length ? r2(pct(gpu, 0.5)) : null, // ms of GPU work per frame (median of the reads)
      calls: r1(sum('calls') / n),
      draws: Math.round(sum('draws') / n),
      tris: Math.round(sum('tris') / n),
      shadow: Math.round(sum('shadow') / n), // of the draws: shadow-map passes
      // the last frame's draws by render call, in order (main view, mirrors), shadows left out
      split: (frames[frames.length - 1]?.split ?? []).join('+'),
      ratio: r2(this.renderer.getPixelRatio()),
      quality: q == null ? '-' : String(q),
    };
  }

  show(s) {
    const mtris = (s.tris / 1e6).toFixed(2);
    this.el.textContent =
      `${s.fps} fps  frame p50 ${s.p50} p90 ${s.p90} max ${s.max} ms${s.slow ? `  >50ms ×${s.slow}` : ''}\n` +
      `render CPU ${s.cpu} ms/frame (${s.calls} calls)${s.gpu != null ? `  GPU ${s.gpu} ms` : ''}\n` +
      `${s.draws} draws (${s.split} + ${s.shadow} shadow)  ${mtris} M tris\n` +
      `pixel ratio ${s.ratio}  quality ${s.quality}`;
  }
}
