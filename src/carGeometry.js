// Geometry builders for the car's more sculpted parts. Like geometry.js, everything
// is assembled from raw vertex/index buffers (no three.js primitive geometries).
import * as THREE from 'three/webgpu';
import { makeGeometry } from './geometry.js';

/**
 * Skin a list of closed 3D rings (each an array of [x, y, z], all the same length).
 * Faces are oriented outward per ring, so curved/swept shapes (wings that sweep up
 * at the tips, sidepods that drop away) stay correct. uv.x runs around the ring
 * (0..1), uv.y along the rings (0..1). Ends are capped with a fan.
 */
export function ringLoft(rings, { caps = true } = {}) {
  const n = rings[0].length;
  const positions = [], uvs = [], indices = [];
  const centroid = (r) => r.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n], [0, 0, 0]);
  const cents = rings.map(centroid);
  rings.forEach((ring, ri) => {
    for (let j = 0; j <= n; j++) {
      positions.push(...ring[j % n]);
      uvs.push(j / n, ri / (rings.length - 1));
    }
  });
  const row = n + 1;
  const P = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const tri = (a, b, c, out) => {
    // flip so the face normal points along `out`
    const pa = P(a), pb = P(b), pc = P(c);
    const e1 = sub(pb, pa), e2 = sub(pc, pa);
    const nn = cross(e1, e2);
    if (dot(nn, out) < 0) indices.push(a, c, b);
    else indices.push(a, b, c);
  };
  for (let ri = 0; ri < rings.length - 1; ri++) {
    const mid = lerp3(cents[ri], cents[ri + 1], 0.5);
    for (let j = 0; j < n; j++) {
      const a = ri * row + j, b = a + 1, c = a + row, d = c + 1;
      const m = lerp3(lerp3(P(a), P(d), 0.5), lerp3(P(b), P(c), 0.5), 0.5);
      // direction away from the local spine, ignoring the component along the loft axis
      const axis = norm(sub(cents[ri + 1], cents[ri]));
      let out = sub(m, mid);
      out = sub(out, scale(axis, dot(out, axis)));
      tri(a, b, c, out);
      tri(b, d, c, out);
    }
  }
  if (caps) {
    for (const [ri, away] of [[0, 1], [rings.length - 1, rings.length - 2]]) {
      const base = positions.length / 3;
      const c = cents[ri];
      positions.push(...c);
      uvs.push(0.5, 0.5);
      for (const p of rings[ri]) {
        positions.push(...p);
        uvs.push(0.5, 0.5);
      }
      const out = sub(c, cents[away]);
      for (let j = 0; j < n; j++) tri(base, base + 1 + j, base + 1 + ((j + 1) % n), out);
    }
  }
  const g = makeGeometry({ positions, uvs, indices });
  return g;
}

/** Convert loftGeometry-style sections ({ z, pts: [[x, y]] }) into rings. */
export function sectionsToRings(sections) {
  return sections.map(({ z, pts }) => pts.map(([x, y]) => [x, y, z]));
}

/**
 * Rounded "superellipse" section with optional undercut: the lower half is pulled
 * toward the inboard edge (`side` = +1 left, -1 right) by `undercut` (0..1).
 * Point order matches geometry.roundedSection, so uv.x = 0.25 is still the top centre.
 */
export function podSection(w, h, n, power, cx, cy, side = 1, undercut = 0) {
  const pts = [];
  const inner = cx - (side * w) / 2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    let x = Math.sign(c) * Math.pow(Math.abs(c), 2 / power) * (w / 2) + cx;
    const y = Math.sign(s) * Math.pow(Math.abs(s), 2 / power) * (h / 2) + cy;
    if (s < 0) x = inner + (x - inner) * (1 - undercut * Math.pow(-s, 0.7));
    pts.push([x, y]);
  }
  return pts;
}

/**
 * Thin airfoil ring at span position x: chord along Z, leading edge forward (+Z).
 * `angle` pitches the trailing edge up (radians); (z, y) is the chord centre.
 */
export function airfoilRing(x, z, y, chord, thick, angle, n = 14) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const ring = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const zc = -Math.cos(t) * (chord / 2); // t=0 -> trailing edge (rear)
    // thicker towards the leading edge, plus a little camber
    const yc = Math.sin(t) * (thick / 2) * (0.6 - 0.4 * Math.cos(t)) + (1 - Math.cos(t) ** 2) * thick * 0.25;
    ring.push([x, y + yc * ca - zc * sa, z + zc * ca + yc * sa]);
  }
  return ring;
}

/**
 * Flat plate extruded from a 2D outline.
 * axis 'x': outline in (z, y), plate centred on x = `at`, `thickness` wide (endplates, fins).
 * axis 'y': outline in (x, z), plate centred on y = `at` (floor, deflector tops).
 */
export function plateGeometry(outline, thickness, axis = 'x', at = 0) {
  const pts2 = outline.map(([a, b]) => new THREE.Vector2(a, b));
  if (THREE.ShapeUtils.isClockWise(pts2)) pts2.reverse();
  const tris = THREE.ShapeUtils.triangulateShape(pts2, []);
  const h = thickness / 2;
  const to3 = (p, off) => (axis === 'x' ? [at + off, p.y, p.x] : [p.x, at + off, p.y]);
  const positions = [], uvs = [], indices = [];
  const minA = Math.min(...pts2.map((p) => p.x)), maxA = Math.max(...pts2.map((p) => p.x));
  const minB = Math.min(...pts2.map((p) => p.y)), maxB = Math.max(...pts2.map((p) => p.y));
  const uv = (p) => [(p.x - minA) / (maxA - minA || 1), (p.y - minB) / (maxB - minB || 1)];
  // two faces
  for (const side of [1, -1]) {
    const base = positions.length / 3;
    for (const p of pts2) {
      positions.push(...to3(p, side * h));
      uvs.push(...uv(p));
    }
    const faceOut = axis === 'x' ? [side, 0, 0] : [0, side, 0];
    for (const [a, b, c] of tris) {
      const pa = to3(pts2[a], 0), pb = to3(pts2[b], 0), pc = to3(pts2[c], 0);
      const nn = cross(sub(pb, pa), sub(pc, pa));
      if (dot(nn, faceOut) < 0) indices.push(base + a, base + c, base + b);
      else indices.push(base + a, base + b, base + c);
    }
  }
  // rim
  const cx = pts2.reduce((s, p) => s + p.x, 0) / pts2.length;
  const cy = pts2.reduce((s, p) => s + p.y, 0) / pts2.length;
  for (let i = 0; i < pts2.length; i++) {
    const p = pts2[i], q = pts2[(i + 1) % pts2.length];
    const base = positions.length / 3;
    positions.push(...to3(p, h), ...to3(q, h), ...to3(q, -h), ...to3(p, -h));
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    const mid = new THREE.Vector2((p.x + q.x) / 2 - cx, (p.y + q.y) / 2 - cy);
    const out = to3(mid, 0).map((v, k) => v - (axis === 'x' && k === 0 ? at : 0) - (axis === 'y' && k === 1 ? at : 0));
    const pa = positions.slice(base * 3, base * 3 + 3);
    const pb = positions.slice(base * 3 + 3, base * 3 + 6);
    const pc = positions.slice(base * 3 + 6, base * 3 + 9);
    if (dot(cross(sub(pb, pa), sub(pc, pa)), out) < 0) indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return makeGeometry({ positions, uvs, indices });
}

/**
 * Curved strip around the X axis (a section of a cylinder shell), for the
 * front wheel-wake deflectors. Angles in radians, 0 = forward (+Z), PI/2 = up.
 */
export function arcStrip(radius, width, thickness, a0, a1, seg = 10) {
  const rings = [];
  for (let i = 0; i <= seg; i++) {
    const a = a0 + ((a1 - a0) * i) / seg;
    const c = Math.cos(a), s = Math.sin(a);
    const r0 = radius, r1 = radius + thickness;
    rings.push([
      [-width / 2, s * r0, c * r0],
      [width / 2, s * r0, c * r0],
      [width / 2, s * r1, c * r1],
      [-width / 2, s * r1, c * r1],
    ]);
  }
  return ringLoft(rings);
}

/** Open ring of quads swept around the X axis from a (x, r) profile — wheel rim barrels etc. */
export function latheShell(profile, segments) {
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
  // wound so faces point away from the axle when the profile runs towards +x
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < rows - 1; j++) {
      const a = i * rows + j, b = a + 1, c = a + rows, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return makeGeometry({ positions, uvs, indices });
}

/**
 * Smooth slick tyre around the X axis: bead -> gently bulged sidewall -> rounded
 * shoulder -> slightly crowned tread -> back down the other side. `rimFrac` is the
 * bead radius as a fraction of the outer radius. uv.x runs around the tyre.
 */
export function tyreGeometry(radius, width, rimFrac = 0.63, segments = 96, rows = 1) {
  const hw = width / 2;
  const rs = radius * 0.14; // shoulder radius
  const half = [];
  // rows scales how many points the profile has (fewer for the Low profile and far away)
  const ns = Math.max(2, Math.round(7 * rows)), nh = Math.max(2, Math.round(10 * rows)), nt = Math.max(1, Math.round(5 * rows));
  // sidewall: bead up to the start of the shoulder, bulging slightly outward
  for (let i = 0; i <= ns; i++) {
    const t = i / ns;
    const r = radius * rimFrac + (radius - rs - radius * rimFrac) * t;
    half.push([-(hw * 0.92 + hw * 0.08 * Math.sin(Math.PI * Math.min(t * 1.15, 1))), r]);
  }
  // shoulder: quarter circle from the sidewall onto the tread
  for (let i = 1; i <= nh; i++) {
    const a = Math.PI - (i / nh) * (Math.PI / 2);
    half.push([-(hw - rs) + Math.cos(a) * rs, radius - rs + Math.sin(a) * rs]);
  }
  // tread to the centreline, with a little crown
  for (let i = 1; i <= nt; i++) {
    const x = -(hw - rs) * (1 - i / nt);
    half.push([x, radius + (1 - (x / (hw - rs)) ** 2) * radius * 0.006]);
  }
  const profile = [...half, ...half.slice(0, -1).reverse().map(([x, r]) => [-x, r])];
  return latheShell(profile, segments);
}

/** Single quad in the XY plane facing +Z, uv 0..1 (mirror glass). */
export function quadGeometry(w, h) {
  const x = w / 2, y = h / 2;
  return makeGeometry({
    positions: [-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
  });
}

/** Flat disc facing ±X at x = offset; uv is planar (0.5, 0.5 at the centre). */
export function discFacing(radius, offset, side, segments = 36) {
  const positions = [offset, 0, 0];
  const uvs = [0.5, 0.5];
  const indices = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(offset, Math.cos(a) * radius, Math.sin(a) * radius);
    uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
  }
  for (let i = 0; i < segments; i++) {
    if (side > 0) indices.push(0, 1 + i, 2 + i);
    else indices.push(0, 2 + i, 1 + i);
  }
  const normals = [];
  for (let i = 0; i < positions.length / 3; i++) normals.push(side, 0, 0);
  return makeGeometry({ positions, normals, uvs, indices });
}

/** Merge geometries that share position/normal/uv attributes. */
export function mergeGeometries(geos) {
  const out = new THREE.BufferGeometry();
  const data = { position: [], normal: [], uv: [] };
  const index = [];
  let offset = 0;
  for (const g of geos) {
    data.position.push(...g.attributes.position.array);
    data.normal.push(...g.attributes.normal.array);
    data.uv.push(...(g.attributes.uv?.array ?? new Float32Array(g.attributes.position.count * 2)));
    for (const i of g.index.array) index.push(i + offset);
    offset += g.attributes.position.count;
  }
  out.setAttribute('position', new THREE.Float32BufferAttribute(data.position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(data.normal, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
  out.setIndex(index);
  out.computeBoundingSphere();
  return out;
}

// ---- tiny vec3 helpers ----
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// ---- 2026 car builders: smooth lofts, bevelled plates, aerofoils, swept tubes ----
// All return indexed geometry with position, normal and uv (and nothing else), so the AI
// cars can merge them (Car.mergeStatic). uv: around a loft u runs 0..1 (the liveries'
// around(): 0.25 is the top of a body section), v is metres along it; plates and caps are
// mapped flat, in metres.

/**
 * A smooth curve through the rows of a shape table (src/car.js DEFAULT_SHAPE): each column
 * as a monotone cubic (no overshoot between rows) of column 0, z. Returns z -> row.
 */
export function tableCurve(rows) {
  const n = rows.length, cols = rows[0].length;
  const z = rows.map((r) => r[0]);
  if (n === 1) return () => rows[0].slice();
  const m = [];
  for (let c = 1; c < cols; c++) {
    const y = rows.map((r) => r[c]);
    const d = [];
    for (let k = 0; k < n - 1; k++) d.push((y[k + 1] - y[k]) / (z[k + 1] - z[k]));
    const t = new Array(n);
    t[0] = d[0];
    t[n - 1] = d[n - 2];
    for (let k = 1; k < n - 1; k++) {
      if (d[k - 1] * d[k] <= 0) t[k] = 0;
      else {
        const h0 = z[k] - z[k - 1], h1 = z[k + 1] - z[k];
        const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
        t[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k]);
      }
    }
    m[c] = t;
  }
  const down = z[0] > z[n - 1];
  return (zq) => {
    let k = 0;
    while (k < n - 2 && (down ? zq < z[k + 1] : zq > z[k + 1])) k++;
    const h = z[k + 1] - z[k];
    const t = Math.min(1, Math.max(0, (zq - z[k]) / h));
    const t2 = t * t, t3 = t2 * t;
    const out = [zq];
    for (let c = 1; c < cols; c++) {
      const y0 = rows[k][c], y1 = rows[k + 1][c];
      out.push((2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[c][k] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[c][k + 1]);
    }
    return out;
  };
}

/** z stations from z0 to z1 (either way), about `step` apart, both ends included. */
export function stations(z0, z1, step) {
  const k = Math.max(1, Math.ceil(Math.abs(z1 - z0) / step));
  return Array.from({ length: k + 1 }, (_, i) => z0 + ((z1 - z0) * i) / k);
}

/**
 * Smooth skin over closed rings (each [[x, y, z], ...], all the same length), facing out
 * of the spine through the rings' centres (or into it: inward, for ducts). Normals are
 * smooth all round, the uv seam included. capStart / capEnd close the ends flat.
 */
export function smoothLoft(rings, { capStart = true, capEnd = true, inward = false } = {}) {
  const n = rings[0].length, R = rings.length;
  const positions = [], uvs = [], indices = [];
  const cents = rings.map((r) => r.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n], [0, 0, 0]));
  let along = 0;
  rings.forEach((ring, ri) => {
    if (ri) along += Math.hypot(...sub(cents[ri], cents[ri - 1]));
    for (let j = 0; j <= n; j++) {
      positions.push(...ring[j % n]);
      uvs.push(j / n, along);
    }
  });
  const row = n + 1;
  const P = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  // one winding for the whole skin, by a vote of every quad against the spine
  let vote = 0;
  for (let ri = 0; ri < R - 1; ri++) {
    const axis = norm(sub(cents[ri + 1], cents[ri]));
    const mid = lerp3(cents[ri], cents[ri + 1], 0.5);
    for (let j = 0; j < n; j++) {
      const a = ri * row + j, b = a + 1, c = a + row;
      const nn = cross(sub(P(b), P(a)), sub(P(c), P(a)));
      let out = sub(lerp3(P(a), P(c + 1), 0.5), mid);
      out = sub(out, scale(axis, dot(out, axis)));
      vote += Math.sign(dot(nn, out));
    }
  }
  const flip = (vote < 0) !== inward;
  for (let ri = 0; ri < R - 1; ri++) {
    for (let j = 0; j < n; j++) {
      const a = ri * row + j, b = a + 1, c = a + row, d = c + 1;
      if (flip) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  const skin = indices.length;
  const caps = [];
  if (capStart) caps.push([0, 1]);
  if (capEnd) caps.push([R - 1, R - 2]);
  for (const [ri, away] of caps) {
    const base = positions.length / 3;
    const c = cents[ri];
    positions.push(...c);
    uvs.push(c[0], c[1]);
    for (const p of rings[ri]) {
      positions.push(...p);
      uvs.push(p[0], p[1]);
    }
    const out = inward ? sub(cents[away], c) : sub(c, cents[away]);
    for (let j = 0; j < n; j++) {
      const a = base, b = base + 1 + j, cc = base + 1 + ((j + 1) % n);
      if (dot(cross(sub(P(b), P(a)), sub(P(cc), P(a))), out) < 0) indices.push(a, cc, b);
      else indices.push(a, b, cc);
    }
  }
  const g = makeGeometry({ positions, uvs, indices });
  // weld the normals across the uv seam
  const nrm = g.attributes.normal;
  for (let ri = 0; ri < R; ri++) {
    const a = ri * row, b = a + n;
    const v = [nrm.getX(a) + nrm.getX(b), nrm.getY(a) + nrm.getY(b), nrm.getZ(a) + nrm.getZ(b)];
    const u = norm(v);
    nrm.setXYZ(a, ...u);
    nrm.setXYZ(b, ...u);
  }
  g.userData.skin = skin;
  return g;
}

/** Extra rings that round off the end of a loft: the last ring shrunk towards its centre, `len` further on along dir (+1 / -1 in z). */
export function domeRings(ring, dir, len, steps = 3) {
  const n = ring.length;
  const c = ring.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n], [0, 0, 0]);
  const out = [];
  for (let k = 1; k <= steps; k++) {
    const a = (k / (steps + 0.35)) * (Math.PI / 2);
    const s = Math.cos(a), dz = Math.sin(a) * len * dir;
    out.push(ring.map((p) => [c[0] + (p[0] - c[0]) * s, c[1] + (p[1] - c[1]) * s, p[2] + dz]));
  }
  return out;
}

/** A ring scaled about its centre (kx across, ky up) and moved by (dx, dy, dz). */
export function scaleRing(ring, kx, ky = kx, dx = 0, dy = 0, dz = 0) {
  const n = ring.length;
  const c = ring.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
  return ring.map(([x, y, z]) => [c[0] + (x - c[0]) * kx + dx, c[1] + (y - c[1]) * ky + dy, z + dz]);
}

/**
 * Flat plate from an outline with a rounded rim (a half-round as thick as the plate), so
 * its edges catch the light like a moulded part. axis 'x': outline in (z, y), the plate
 * centred on x = at (endplates, fins); 'y': outline in (x, z), centred on y = at (floor).
 */
export function bevelPlate(outline, thickness, axis = 'x', at = 0, segs = 3) {
  let pts = outline.map(([a, b]) => [a, b]);
  if (THREE.ShapeUtils.isClockWise(pts.map(([a, b]) => new THREE.Vector2(a, b)))) pts.reverse();
  // drop points closer than a millimetre to the next one
  pts = pts.filter((p, i) => Math.hypot(p[0] - pts[(i + 1) % pts.length][0], p[1] - pts[(i + 1) % pts.length][1]) > 1e-3);
  const N = pts.length, r = thickness / 2;
  // outward normal at each point (counter-clockwise outline: the edge's right side), mitred
  const nrm = pts.map((p, i) => {
    const a = pts[(i - 1 + N) % N], b = pts[(i + 1) % N];
    const e0 = norm([p[0] - a[0], p[1] - a[1], 0]), e1 = norm([b[0] - p[0], b[1] - p[1], 0]);
    const n0 = [e0[1], -e0[0]], n1 = [e1[1], -e1[0]];
    const m = norm([n0[0] + n1[0], n0[1] + n1[1], 0]);
    const k = Math.min(2, 1 / Math.max(0.3, m[0] * n1[0] + m[1] * n1[1]));
    return [m[0] * k, m[1] * k];
  });
  const inset = pts.map((p, i) => [p[0] - nrm[i][0] * r, p[1] - nrm[i][1] * r]);
  const to3 = (u, v, w) => (axis === 'x' ? [at + w, v, u] : [u, at + w, v]);
  const positions = [], uvs = [], indices = [];
  const tris = THREE.ShapeUtils.triangulateShape(inset.map(([a, b]) => new THREE.Vector2(a, b)), []);
  for (const side of [1, -1]) {
    const base = positions.length / 3;
    for (const [a, b] of inset) {
      positions.push(...to3(a, b, side * r));
      uvs.push(a, b);
    }
    const faceOut = axis === 'x' ? [side, 0, 0] : [0, side, 0];
    for (const [a, b, c] of tris) {
      const pa = to3(...inset[a], 0), pb = to3(...inset[b], 0), pc = to3(...inset[c], 0);
      if (dot(cross(sub(pb, pa), sub(pc, pa)), faceOut) < 0) indices.push(base + a, base + c, base + b);
      else indices.push(base + a, base + b, base + c);
    }
  }
  // the rim: rings of the outline from one face round the edge to the other
  const rim = positions.length / 3;
  let perim = 0;
  const per = pts.map((p, i) => (i ? (perim += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1])) : 0));
  for (let k = 0; k <= segs; k++) {
    const th = -Math.PI / 2 + (Math.PI * k) / segs;
    for (let i = 0; i < N; i++) {
      positions.push(...to3(inset[i][0] + nrm[i][0] * r * Math.cos(th), inset[i][1] + nrm[i][1] * r * Math.cos(th), r * Math.sin(th)));
      uvs.push(per[i], (k / segs) * thickness * 1.6);
    }
  }
  const rimOut = (i, k) => {
    const th = -Math.PI / 2 + (Math.PI * (k + 0.5)) / segs;
    return to3(nrm[i][0] * Math.cos(th), nrm[i][1] * Math.cos(th), Math.sin(th)).map((v, c) => v - (c === (axis === 'x' ? 0 : 1) ? at : 0));
  };
  for (let k = 0; k < segs; k++) {
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const a = rim + k * N + i, b = rim + k * N + j, c = a + N, d = b + N;
      const pa = positions.slice(a * 3, a * 3 + 3), pb = positions.slice(b * 3, b * 3 + 3), pc = positions.slice(c * 3, c * 3 + 3);
      if (dot(cross(sub(pb, pa), sub(pc, pa)), rimOut(i, k)) < 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  return makeGeometry({ positions, uvs, indices });
}

/**
 * Closed aerofoil section in its chord's frame: [along, up] points, leading edge at
 * +chord / 2, trailing edge at -chord / 2. A NACA 4-digit thickness (t: thickness / chord)
 * over a camber line that bulges downwards (camber: share of the chord), as on a wing
 * made for downforce. n points, packed at the nose and tail.
 */
export function aerofoil(chord, t, camber = 0.04, n = 20) {
  const half = Math.floor(n / 2);
  const pts = [];
  const at = (x, side) => {
    const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = -camber * 4 * x * (1 - x);
    return [chord / 2 - x * chord, (yc + side * Math.max(yt, 0.004)) * chord];
  };
  // trailing edge -> along the top -> leading edge -> along the bottom
  for (let i = 0; i < half; i++) pts.push(at((1 + Math.cos((Math.PI * i) / half)) / 2, 1));
  for (let i = 0; i < n - half; i++) pts.push(at((1 - Math.cos((Math.PI * i) / (n - half))) / 2, -1));
  return pts;
}

/**
 * A wing element at span position x: the aerofoil (from aerofoil()) scaled to `chord`,
 * pitched trailing edge up by `angle` and centred on (z, y). Returns a ring for smoothLoft.
 */
export function wingRing(foil, x, z, y, angle, k = 1) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  return foil.map(([u, v]) => [x, y + (v * ca - u * sa) * k, z + (u * ca + v * sa) * k]);
}

/**
 * A tube swept along a smooth curve through `path` ([x, y, z] points), with a section
 * section(t) -> [[u, v], ...] (u across, kept level where it can be; v up) at t 0..1 along
 * it. Frames are carried along without twisting. samples: rings along the curve.
 */
export function sweep(path, section, { samples = 12, caps = true } = {}) {
  const P = path.map((p) => new THREE.Vector3(...p));
  const curve = P.length > 2 ? new THREE.CatmullRomCurve3(P, false, 'centripetal') : new THREE.LineCurve3(P[0], P[1]);
  const pts = curve.getSpacedPoints(samples);
  const T = pts.map((p, i) => pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize());
  const up = new THREE.Vector3(0, 1, 0);
  let N = new THREE.Vector3().crossVectors(T[0], up);
  if (N.lengthSq() < 1e-6) N.set(1, 0, 0);
  N.normalize();
  const rings = [];
  const q = new THREE.Quaternion();
  for (let i = 0; i < pts.length; i++) {
    if (i) {
      q.setFromUnitVectors(T[i - 1], T[i]);
      N.applyQuaternion(q).normalize();
    }
    const B = new THREE.Vector3().crossVectors(N, T[i]).normalize();
    const sec = typeof section === 'function' ? section(i / (pts.length - 1)) : section;
    rings.push(sec.map(([u, v]) => [pts[i].x + N.x * u + B.x * v, pts[i].y + N.y * u + B.y * v, pts[i].z + N.z * u + B.z * v]));
  }
  return smoothLoft(rings, { capStart: caps, capEnd: caps });
}

/** An ellipse section for sweep(): w across, h up, n points. */
export function ellipse(w, h, n = 10) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [(Math.cos(a) * w) / 2, (Math.sin(a) * h) / 2];
  });
}

/** A box with rounded edges (radius r), centred on the origin; move it with .translate / .applyMatrix4. */
export function roundedBox(w, h, d, r = Math.min(w, h, d) * 0.2, n = 16) {
  r = Math.min(r, w / 2.01, h / 2.01, d / 2.01);
  const ring = (z, o) => {
    const pts = [];
    const hw = w / 2 - r, hh = h / 2 - r, rr = r - o;
    // a rounded rectangle: four quarter circles
    for (let q = 0; q < 4; q++) {
      const cx = q === 0 || q === 3 ? hw : -hw, cy = q < 2 ? hh : -hh;
      for (let k = 0; k < n / 4; k++) {
        const a = ((q + k / (n / 4 - 1)) * Math.PI) / 2;
        pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, z]);
      }
    }
    return pts;
  };
  const rings = [];
  for (const [z, a] of [[-1, 0], [-1, 1], [-1, 2], [1, 2], [1, 1], [1, 0]]) {
    const ang = (a * Math.PI) / 4; // 0, 45, 90 degrees round the edge
    const o = r * (1 - Math.sin(ang));
    rings.push(ring(z * (d / 2 - r + r * Math.cos(ang)), o));
  }
  return smoothLoft(rings);
}
