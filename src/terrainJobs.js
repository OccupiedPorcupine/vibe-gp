// The main-thread side of terrainWorker.js: runs the terrain grid and the tree placement of a
// track build in Web Workers, in parallel with the build's other steps (issue #149).
//
// `TerrainJobs.create()` is null where workers can't be had (or with ?workers=0): callers
// then compute on the main thread, the same code, so the output is identical either way.
const KINDS = ['conifer', 'broadleaf', 'palm'];
const FIELDS = ['x', 'y', 'z', 'height', 'width', 'yaw', 'tint'];

export class TerrainJobs {
  /** @returns {TerrainJobs | null} */
  static create() {
    if (typeof Worker === 'undefined' || new URLSearchParams(location.search).get('workers') === '0') return null;
    try {
      return new TerrainJobs();
    } catch (e) {
      console.warn('no worker for the terrain jobs, building on the main thread', e);
      return null;
    }
  }

  constructor() {
    this.workers = [];
    this.waiting = new Map(); // job id -> { resolve, reject }
    this.nextId = 1;
    // two workers: the ground and the trees run side by side
    try {
      for (let k = 0; k < 2; k++) this.workers.push(this.spawn());
    } catch (e) {
      for (const w of this.workers) w.terminate(); // (none left running if the second can't start)
      throw e;
    }
  }

  spawn() {
    const w = new Worker(new URL('./terrainWorker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      const p = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (!p) return;
      if (data.error) p.reject(new Error(data.error));
      else p.resolve(data.out);
    };
    w.onerror = (e) => {
      // the worker itself failed (not loaded, not allowed): every job waiting on it falls back
      for (const [, p] of this.waiting) p.reject(new Error(`worker failed: ${e.message ?? e}`));
      this.waiting.clear();
    };
    return w;
  }

  post(worker, msg, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      this.workers[worker].postMessage({ id, ...msg }, transfer);
    });
  }

  /** The terrain's buffers { pos, grass, index, nx, nz } (terrainData's result). Rejects on failure. */
  ground(field) {
    return this.post(0, { job: 'ground', field: field.toWire(), bounds: field.P.bounds() });
  }

  /** The trees placed ({ conifer, broadleaf, palm }: lists of { x, y, z, height, width, yaw, tint }) or null. */
  async trees(P, field, stands, trackId, scenery, occCells) {
    const out = await this.post(1, { job: 'trees', field: field.toWire(), info: { length: P.length, bounds: P.bounds() }, stands, trackId, scenery: scenery ?? null, occ: occCells ?? null });
    if (!out) return null;
    const items = {};
    for (const k of KINDS) {
      const a = out[k], n = a.length / FIELDS.length;
      items[k] = Array.from({ length: n }, (_, i) => Object.fromEntries(FIELDS.map((f, j) => [f, a[i * FIELDS.length + j]])));
    }
    return items;
  }

  /** Stop the workers (a job still running is dropped). */
  dispose() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    for (const [, p] of this.waiting) p.reject(new Error('cancelled'));
    this.waiting.clear();
  }
}
