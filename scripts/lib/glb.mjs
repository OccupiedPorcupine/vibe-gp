// Reading the car model file (public/models/car-2026.glb) without three.js: the vertex positions of
// a node in the car frame, for the checks and the zone fit (scripts/asset-check.mjs, fit-zones.mjs).
// glTF axes: x the car's left, y up, z forward. carFrame() turns a position into the game's car frame
// (x forward from the CoG, y left, h up) and boxOf() gives the bounding box of a node's vertices there.
import { readFileSync } from 'node:fs';

export function loadGlb(file) {
  const glb = readFileSync(file);
  if (glb.readUInt32LE(0) !== 0x46546c67 || glb.readUInt32LE(4) !== 2) throw new Error(`${file} is not a glb 2 file`);
  const jl = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jl).toString());
  const bin = glb.subarray(20 + jl + 8, 20 + jl + 8 + glb.readUInt32LE(20 + jl));
  return { glb, json, bin, ...reader(json, bin) };
}

function reader(json, bin) {
const COMPONENTS = { 5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255], 5122: [2, 'getInt16', 32767], 5123: [2, 'getUint16', 65535], 5126: [4, 'getFloat32', 1] };
const mul = (a, b) => a.map((_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[(i % 4) + k * 4] * b[k + Math.floor(i / 4) * 4], 0));
function localMatrix(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
function positions(node, parent = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], out = [], tris = null) {
  const m = mul(parent, localMatrix(node));
  for (const p of node.mesh !== undefined ? json.meshes[node.mesh].primitives : []) {
    const first = out.length;
    if (tris && p.indices !== undefined) {
      const ia = json.accessors[p.indices], ib = json.bufferViews[ia.bufferView];
      const [isz, iget] = COMPONENTS[ia.componentType];
      const iv = new DataView(bin.buffer, bin.byteOffset + (ib.byteOffset ?? 0) + (ia.byteOffset ?? 0), ia.count * isz);
      for (let i = 0; i < ia.count; i += 3) tris.push([0, 1, 2].map((k) => first + iv[iget]((i + k) * isz, true)));
    }
    const a = json.accessors[p.attributes.POSITION], bv = json.bufferViews[a.bufferView];
    const [size, get, norm] = COMPONENTS[a.componentType];
    const stride = bv.byteStride ?? size * 3, off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const view = new DataView(bin.buffer, bin.byteOffset + off, stride * (a.count - 1) + size * 3);
    for (let i = 0; i < a.count; i++) {
      const v = [0, 1, 2].map((c) => view[get](i * stride + c * size, true) / (a.normalized ? norm : 1));
      out.push([0, 1, 2].map((r) => m[r] * v[0] + m[r + 4] * v[1] + m[r + 8] * v[2] + m[r + 12]));
    }
  }
  for (const c of node.children ?? []) positions(json.nodes[c], m, out, tris);
  return out;
}
  return { positions };
}

/** A glTF position in the game's car frame: x forward from the CoG, y left, h up. */
export const carFrame = ([gx, gy, gz]) => [gz, gx, gy];

/** The bounding box of a node's vertices in the car frame: { x: [min, max], y: [min, max], h: [min, max] }. */
export function boxOf(positions) {
  const pts = positions.map(carFrame);
  const r = (i) => [Math.min(...pts.map((p) => p[i])), Math.max(...pts.map((p) => p[i]))];
  return { x: r(0), y: r(1), h: r(2) };
}
