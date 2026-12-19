// Hand-built geometry helpers. Every mesh in the game is constructed from
// raw vertex/index buffers here — no three.js primitive geometries.
import * as THREE from 'three/webgpu';

/** Wrap raw arrays into a BufferGeometry. */
export function makeGeometry({ positions, normals, uvs, indices }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  if (!normals) g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Flat annulus in the XZ plane (facing +Y).
 * uv.x runs around the ring (0..uRepeat), uv.y runs inner (0) -> outer (1).
 */
export function ringGeometry(innerR, outerR, segments, y = 0, uRepeat = 1) {
  const positions = [], normals = [], uvs = [], indices = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = t * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    positions.push(c * innerR, y, s * innerR, c * outerR, y, s * outerR);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(t * uRepeat, 0, t * uRepeat, 1);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    // CCW when viewed from above (+Y)
    indices.push(a, c, b, b, c, d);
  }
  return makeGeometry({ positions, normals, uvs, indices });
}

/**
 * Circular wall: a rectangular profile (thickness x height) swept around a circle.
 * Builds inner face, outer face and top with hard normals.
 */
export function wallGeometry(radius, height, thickness, segments, uRepeat = 1) {
  const positions = [], normals = [], uvs = [], indices = [];
  const r0 = radius - thickness / 2, r1 = radius + thickness / 2;
  // each face: [rA, yA, rB, yB, normalFn]
  const faces = [
    { a: [r0, 0], b: [r0, height], n: (c, s) => [-c, 0, -s] }, // inner face
    { a: [r0, height], b: [r1, height], n: () => [0, 1, 0] }, // top
    { a: [r1, height], b: [r1, 0], n: (c, s) => [c, 0, s] }, // outer face
  ];
  for (const f of faces) {
    const base = positions.length / 3;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const ang = t * Math.PI * 2;
      const c = Math.cos(ang), s = Math.sin(ang);
      const n = f.n(c, s);
      positions.push(c * f.a[0], f.a[1], s * f.a[0], c * f.b[0], f.b[1], s * f.b[0]);
      normals.push(...n, ...n);
      uvs.push(t * uRepeat, 0, t * uRepeat, 1);
    }
    for (let i = 0; i < segments; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }
  fixWinding(positions, normals, indices);
  return makeGeometry({ positions, normals, uvs, indices });
}

/** Axis-aligned box centred on the origin with per-face normals and uvs. */
export function boxGeometry(w, h, d) {
  const x = w / 2, y = h / 2, z = d / 2;
  const positions = [], normals = [], uvs = [], indices = [];
  // [normal, u-axis, v-axis] for each of the 6 faces
  const faces = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const ext = [x, y, z];
  for (const [n, u, v] of faces) {
    const base = positions.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 1, 2].map((k) => (n[k] + u[k] * su + v[k] * sv) * ext[k]);
      positions.push(...p);
      normals.push(...n);
      uvs.push((su + 1) / 2, (sv + 1) / 2);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return makeGeometry({ positions, normals, uvs, indices });
}

/**
 * Wheel/tyre: cylinder whose axis is X, with rounded-ish shoulders and flat caps.
 * Returns { tyre, rim } geometries so they can take different materials.
 */
export function wheelGeometry(radius, width, segments = 32) {
  const hw = width / 2;
  // tyre profile in (x, r) — sweeps around the X axis
  const profile = [
    [-hw, radius * 0.62],
    [-hw, radius * 0.9],
    [-hw * 0.85, radius * 0.98],
    [-hw * 0.6, radius],
    [hw * 0.6, radius],
    [hw * 0.85, radius * 0.98],
    [hw, radius * 0.9],
    [hw, radius * 0.62],
  ];
  const tyre = latheX(profile, segments);
  const rim = discX(radius * 0.62, hw * 0.98, segments, true);
  return { tyre, rim };
}

/** Sweep a 2D (x, r) profile around the X axis. */
export function latheX(profile, segments) {
  const positions = [], uvs = [], indices = [];
  const rows = profile.length;
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    for (let j = 0; j < rows; j++) {
      const [px, r] = profile[j];
      positions.push(px, c * r, s * r);
      uvs.push(i / segments, j / (rows - 1));
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < rows - 1; j++) {
      const a = i * rows + j, b = a + 1, c = a + rows, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const g = makeGeometry({ positions, uvs, indices });
  return g;
}

/** Two flat discs (both sides of the wheel) facing ±X at x = ±offset. */
export function discX(radius, offset, segments, spokes = false) {
  const positions = [], normals = [], uvs = [], indices = [];
  for (const side of [-1, 1]) {
    const base = positions.length / 3;
    positions.push(side * offset, 0, 0);
    normals.push(side, 0, 0);
    uvs.push(0.5, 0.5);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      // slight dish so spokes read when lit: pull alternating verts inward
      const r = spokes && i % 4 < 2 ? radius : radius * 0.92;
      positions.push(side * offset, Math.cos(a) * r, Math.sin(a) * r);
      normals.push(side, 0, 0);
      uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
    }
    for (let i = 0; i < segments; i++) {
      if (side > 0) indices.push(base, base + 1 + i, base + 2 + i);
      else indices.push(base, base + 2 + i, base + 1 + i);
    }
  }
  return makeGeometry({ positions, normals, uvs, indices });
}

/**
 * Loft through a list of cross-sections along Z.
 * sections: [{ z, y = 0, pts: [[x, y], ...] }] — every section must have the
 * same number of points, ordered consistently (closed loop). Ends are capped.
 */
export function loftGeometry(sections, { capStart = true, capEnd = true } = {}) {
  const positions = [], uvs = [], indices = [];
  const n = sections[0].pts.length;
  sections.forEach((sec, si) => {
    for (let j = 0; j <= n; j++) {
      const [px, py] = sec.pts[j % n];
      positions.push(px, py + (sec.y || 0), sec.z);
      uvs.push(j / n, si / (sections.length - 1));
    }
  });
  const row = n + 1;
  for (let si = 0; si < sections.length - 1; si++) {
    for (let j = 0; j < n; j++) {
      const a = si * row + j, b = a + 1, c = a + row, d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const cap = (sec) => {
    const base = positions.length / 3;
    const cx = sec.pts.reduce((s, p) => s + p[0], 0) / n;
    const cy = sec.pts.reduce((s, p) => s + p[1], 0) / n + (sec.y || 0);
    positions.push(cx, cy, sec.z);
    uvs.push(0.5, 0.5);
    for (let j = 0; j < n; j++) {
      positions.push(sec.pts[j][0], sec.pts[j][1] + (sec.y || 0), sec.z);
      uvs.push(0.5, 0.5);
    }
    for (let j = 0; j < n; j++) indices.push(base, base + 1 + j, base + 1 + ((j + 1) % n));
  };
  if (capStart) cap(sections[0]);
  if (capEnd) cap(sections[sections.length - 1]);
  const geo = makeGeometry({ positions, uvs, indices });
  orientOutward(geo);
  return geo;
}

/** Superellipse cross-section helper: a rounded rectangle-ish loop of points. */
export function roundedSection(w, h, n = 16, power = 3, yOffset = 0, flatBottom = 0) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / power) * (w / 2);
    let y = Math.sign(s) * Math.pow(Math.abs(s), 2 / power) * (h / 2);
    if (s < 0) y *= 1 - flatBottom;
    pts.push([x, y + yOffset]);
  }
  return pts;
}

/** Tube with a circular cross-section following a polyline path. */
export function tubeGeometry(path, radius, radial = 8, closed = false) {
  const positions = [], normals = [], uvs = [], indices = [];
  const pts = path.map((p) => new THREE.Vector3(...p));
  const count = pts.length;
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count; i++) {
    const prev = pts[closed ? (i - 1 + count) % count : Math.max(i - 1, 0)];
    const next = pts[closed ? (i + 1) % count : Math.min(i + 1, count - 1)];
    const tan = next.clone().sub(prev).normalize();
    let ref = Math.abs(tan.dot(up)) > 0.9 ? new THREE.Vector3(1, 0, 0) : up;
    const nrm = new THREE.Vector3().crossVectors(tan, ref).normalize();
    const bin = new THREE.Vector3().crossVectors(tan, nrm).normalize();
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const dir = nrm.clone().multiplyScalar(Math.cos(a)).addScaledVector(bin, Math.sin(a));
      const p = pts[i].clone().addScaledVector(dir, radius);
      positions.push(p.x, p.y, p.z);
      normals.push(dir.x, dir.y, dir.z);
      uvs.push(j / radial, i / (count - 1));
    }
  }
  const segs = closed ? count : count - 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const c = ((i + 1) % count) * (radial + 1) + j;
      indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  fixWinding(positions, normals, indices);
  return makeGeometry({ positions, normals, uvs, indices });
}

/** UV sphere (optionally squashed). */
export function sphereGeometry(radius, wSeg = 24, hSeg = 16, scale = [1, 1, 1]) {
  const positions = [], normals = [], uvs = [], indices = [];
  for (let y = 0; y <= hSeg; y++) {
    const v = y / hSeg;
    const phi = v * Math.PI;
    for (let x = 0; x <= wSeg; x++) {
      const u = x / wSeg;
      const th = u * Math.PI * 2;
      const nx = Math.sin(phi) * Math.cos(th), ny = Math.cos(phi), nz = Math.sin(phi) * Math.sin(th);
      positions.push(nx * radius * scale[0], ny * radius * scale[1], nz * radius * scale[2]);
      normals.push(nx, ny, nz);
      uvs.push(u, 1 - v);
    }
  }
  for (let y = 0; y < hSeg; y++) {
    for (let x = 0; x < wSeg; x++) {
      const a = y * (wSeg + 1) + x, b = a + wSeg + 1;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  fixWinding(positions, normals, indices);
  return makeGeometry({ positions, normals, uvs, indices });
}

/**
 * Flips any triangle whose geometric normal disagrees with the supplied vertex
 * normals. Lets the builders above not worry about winding conventions.
 */
function fixWinding(positions, normals, indices) {
  const flipped = [];
  const p = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  for (let t = 0; t < indices.length; t += 3) {
    const [ia, ib, ic] = [indices[t], indices[t + 1], indices[t + 2]];
    const a = p(ia), b = p(ib), c = p(ic);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const vn = [0, 1, 2].map((k) => normals[ia * 3 + k] + normals[ib * 3 + k] + normals[ic * 3 + k]);
    if (n[0] * vn[0] + n[1] * vn[1] + n[2] * vn[2] < 0) {
      indices[t + 1] = ic;
      indices[t + 2] = ib;
      flipped.push(true);
    } else flipped.push(false);
  }
  return flipped; // per triangle
}

/** For closed convex-ish shapes (lofts/lathes): make triangles face away from the centroid. */
export function orientOutward(geo) {
  const pos = geo.attributes.position.array;
  const idx = geo.index.array;
  geo.computeBoundingBox();
  const center = new THREE.Vector3();
  geo.boundingBox.getCenter(center);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = new THREE.Vector3(), m = new THREE.Vector3();
  for (let t = 0; t < idx.length; t += 3) {
    a.fromArray(pos, idx[t] * 3);
    b.fromArray(pos, idx[t + 1] * 3);
    c.fromArray(pos, idx[t + 2] * 3);
    n.subVectors(b, a).cross(m.subVectors(c, a));
    m.copy(a).add(b).add(c).divideScalar(3);
    // compare against the direction from the local spine (same z as the triangle)
    let out = m.clone().sub(new THREE.Vector3(center.x, center.y, m.z));
    // end caps face along Z: point them away from the shape's middle instead
    if (Math.abs(n.z) > 0.9 * n.length() || out.lengthSq() < 1e-8) out.set(0, 0, m.z - center.z);
    if (n.dot(out) < 0) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
  }
  geo.index.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Strip of quads along a sequence of samples. fn(k) returns the two edge
 * vertices for sample k: { a, b, na, nb, uva, uvb } (positions, normals, uvs).
 * Pass the first sample again at the end to close a loop with continuous uvs.
 */
export function ribbonGeometry(count, fn) {
  const positions = [], normals = [], uvs = [], indices = [];
  for (let k = 0; k < count; k++) {
    const r = fn(k);
    positions.push(...r.a, ...r.b);
    normals.push(...r.na, ...(r.nb || r.na));
    uvs.push(...r.uva, ...r.uvb);
  }
  for (let k = 0; k < count - 1; k++) {
    const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
    indices.push(a, c, b, b, c, d);
  }
  // On the inside of a turn tighter than the ribbon's offset, an edge runs backwards over itself and the
  // quads fold (spikes and bow-ties): pin the edge where it stops moving forward (below). The offset curve
  // there really is a cusp. A check that sets globalThis.__ribbonFolds = [] before the build (scripts/road-folds.mjs,
  // #146) gets one entry per ribbon that had folds: the quads found, and those still folded after the repair.
  const diag = count >= 4 ? globalThis.__ribbonFolds : null;
  const before = diag ? foldedQuads(positions, normals, indices.slice()) : null;
  const pinned = count >= 4 ? ratchetEdges(positions, normals, count) : 0;
  fixWinding(positions, normals, indices);
  const geo = makeGeometry({ positions, normals, uvs, indices });
  if (diag && (before.quads || pinned) && diag.length < 5000) {
    const left = foldedQuads(positions, normals, indices.slice()).quads;
    const caller = (new Error().stack ?? '').split('\n').slice(2, 5).map((l) => /at (?:new )?([\w.<>]+)/.exec(l)?.[1] ?? '?').join(' < ');
    const row = Math.max(0, before.first);
    diag.push({ quads: before.quads, pinned, left, rows: count, first: before.first, at: [positions[row * 6], positions[row * 6 + 1], positions[row * 6 + 2]], caller });
  }
  return geo;
}

/**
 * Quads of a ribbon whose triangles wind against the ribbon's majority (judged on a copy of the indices, and
 * after the ratchet). { quads, first row }.
 */
function foldedQuads(positions, normals, indices) {
  const flipped = fixWinding(positions, normals, indices);
  if (flipped.length < 4) return { quads: 0, first: -1 };
  const flips = flipped.reduce((a, f) => a + (f ? 1 : 0), 0), majority = flips * 2 > flipped.length;
  let quads = 0, first = -1;
  for (let t = 0; t < flipped.length; t++) if (flipped[t] !== majority) { quads++; if (first < 0) first = t >> 1; }
  return { quads, first };
}

/**
 * Never let a ribbon's edge move backwards along the ribbon. The direction along is perpendicular to the
 * quad's own cross vector (b - a) and the surface normal; the edge's next vertex is held at the previous
 * one when it would step against it. Rows that don't fold are untouched.
 */
function ratchetEdges(positions, normals, count) {
  const v = (k, e) => (k * 2 + e) * 3;
  const along = (k) => {
    const i = v(k, 0), j = v(k, 1);
    const n = [positions[j] - positions[i], positions[j + 1] - positions[i + 1], positions[j + 2] - positions[i + 2]];
    const u = [normals[i], normals[i + 1], normals[i + 2]];
    const t = [u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0]];
    const l = Math.hypot(...t);
    return l < 1e-9 ? null : [t[0] / l, t[1] / l, t[2] / l];
  };
  const ts = Array.from({ length: count }, (_, k) => along(k));
  // the ribbon's direction: which way the middle of the ribbon mostly goes against t
  let sum = 0;
  for (let k = 0; k < count - 1; k++) {
    const t = ts[k];
    if (!t) continue;
    for (let c = 0; c < 3; c++) sum += ((positions[v(k + 1, 0) + c] + positions[v(k + 1, 1) + c]) - (positions[v(k, 0) + c] + positions[v(k, 1) + c])) * t[c];
  }
  const sign = sum < 0 ? -1 : 1;
  let pinned = 0;
  for (const e of [0, 1]) {
    for (let k = 0; k < count - 1; k++) {
      const t = ts[k];
      if (!t) continue;
      const i = v(k, e), j = v(k + 1, e);
      const step = (positions[j] - positions[i]) * t[0] + (positions[j + 1] - positions[i + 1]) * t[1] + (positions[j + 2] - positions[i + 2]) * t[2];
      if (step * sign < 0) { pinned++; for (let c = 0; c < 3; c++) positions[j + c] = positions[i + c]; }
    }
  }
  return pinned;
}

/** Height of triangle abc at (x, z), or null where (x, z) is outside it. */
function triangleHeight(a, b, c, x, z) {
  const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(d) < 1e-12) return null;
  const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
  const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
  const l3 = 1 - l1 - l2, e = -1e-5;
  return l1 >= e && l2 >= e && l3 >= e ? l1 * a[1] + l2 * b[1] + l3 * c[1] : null;
}

/**
 * Height at (x, z) of one quad of a ribbonGeometry (rows a0-b0 and a1-b1), cut into
 * triangles as ribbonGeometry cuts it, or null where (x, z) is outside the quad.
 */
export function ribbonQuadHeight(a0, b0, a1, b1, x, z) {
  return triangleHeight(a0, a1, b0, x, z) ?? triangleHeight(b0, a1, b1, x, z);
}

/**
 * A flat marking laid over a surface that isn't flat (paint on a cambered road): the
 * rectangle minX..maxX by minZ..maxZ of a local frame, cut into cells of at most `cell` m,
 * every vertex `lift` above the surface. place(x, z) gives the world [x, z] of a local point,
 * heightAt(x, z) the surface height there. Built in world space; uvs as planeXZ.
 */
export function drapedPlane(minX, minZ, maxX, maxZ, place, heightAt, lift, cell = 0.5) {
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell)), nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const positions = [], normals = [], uvs = [], indices = [];
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const u = i / nx, v = j / nz;
      const [x, z] = place(minX + (maxX - minX) * u, minZ + (maxZ - minZ) * v);
      positions.push(x, heightAt(x, z) + lift, z);
      normals.push(0, 1, 0);
      uvs.push(u, v);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      indices.push(a, d, b, a, c, d);
    }
  }
  fixWinding(positions, normals, indices);
  const geo = makeGeometry({ positions, normals, uvs, indices });
  geo.computeVertexNormals();
  return geo;
}

/** place() for drapedPlane: local +X to the left of a pose's heading, +Z along it. */
export function poseFrame(p) {
  const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
  return (x, z) => [p.x + x * c + z * s, p.z - x * s + z * c];
}

/** Flat rectangle in the XZ plane facing +Y. */
export function planeXZ(minX, minZ, maxX, maxZ, y = 0) {
  return makeGeometry({
    positions: [minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ],
    normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 2, 1, 0, 3, 2],
  });
}
