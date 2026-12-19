// Web Worker: the heavy, pure part of building a track (the terrain's height grid and where
// the trees stand), off the main thread. It runs the same code as the main thread does
// (terrainCore.js), on plain data sent by terrainJobs.js; see issue #149.
import { TerrainSampler, terrainData, placeTrees, makeOccupied } from './terrainCore.js';

const KINDS = ['conifer', 'broadleaf', 'palm'];
const FIELDS = ['x', 'y', 'z', 'height', 'width', 'yaw', 'tint'];

self.onmessage = ({ data }) => {
  const { id, job } = data;
  try {
    const field = TerrainSampler.fromWire(data.field);
    if (job === 'ground') {
      const out = terrainData(field, data.bounds);
      self.postMessage({ id, out }, [out.pos.buffer, out.grass.buffer, out.index.buffer]);
    } else if (job === 'trees') {
      const items = placeTrees(data.info, field, data.stands, data.trackId, data.scenery, data.occ ? makeOccupied(data.occ) : null, field.land);
      // one Float64Array per kind, 7 numbers a tree (doubles: the same numbers as on the main thread)
      let out = null;
      const transfer = [];
      if (items) {
        out = {};
        for (const k of KINDS) {
          const a = new Float64Array(items[k].length * FIELDS.length);
          items[k].forEach((t, n) => FIELDS.forEach((f, j) => (a[n * FIELDS.length + j] = t[f])));
          out[k] = a;
          transfer.push(a.buffer);
        }
      }
      self.postMessage({ id, out }, transfer);
    } else throw new Error(`unknown job ${job}`);
  } catch (e) {
    self.postMessage({ id, error: String(e?.stack ?? e) });
  }
};
