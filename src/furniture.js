// Trackside furniture (#187), drawn: the braking-distance boards, marshal posts, their fire
// extinguishers and medical points, and pit-lane signs that src/furniturePlan.js places. Everything is one merged mesh per circuit with one
// material, so the lot costs a single draw call (plus its shadow): the faces come from one
// canvas atlas, and the plain parts (legs, cabins, backs) from swatches of solid colour in it.
// The braking boards stand beside the track and break when a car hits one (src/boards.js): each
// board's triangles are a known run of the index, so a broken one is cut out of the merged mesh
// (the run made degenerate, a re-upload of the index and no extra draw), and its face and posts
// are thrown as two pieces of debris (src/debris.js), each its own mesh until it's cleared.
// Restoring them writes the runs back. The marshal posts and pit signs stand beyond the barriers.
//
// Night (#148: only real light sources glow): the boards and signs are only lit, never
// self-lit. The marshal posts' LED flag panels are lights, but blank under green running, so
// they show a faint standby glow at night and nothing by day.
import * as THREE from 'three/webgpu';
import { texture, uv, attribute, float, vec2, step, max, mix, smoothstep, length, positionWorld, cameraPosition, color } from 'three/tsl';
import { tnoise, wallAlong } from './materials.js';
import { MOBILE } from './quality.js';
import { nightU } from './night.js';
import { BOARD, POST, WALL_TOP, EXTINGUISHER, MEDICAL, PIT_WARN_DISTS } from './furniturePlan.js';
import { PIT } from './trackPath.js';
import { YELLOW } from './flags.js';

const S = 1024; // atlas size (px)
const GUTTER = 12; // px round each cell, filled with its edge colour so mipmaps don't bleed the neighbour in
// cells: [x, y, w, h] px on the canvas (boards 3:2 like BOARD, signs square, the LED panel and digits as drawn)
const CELLS = {
  300: [12, 12, 300, 200], 200: [336, 12, 300, 200], 100: [660, 12, 300, 200],
  50: [12, 236, 300, 200], pitInL: [336, 236, 300, 200], pitInR: [660, 236, 300, 200],
  pitExit: [12, 460, 300, 200], limit: [336, 460, 200, 200], limitEnd: [560, 460, 200, 200],
  panel: [12, 684, 276, 200],
};
const DIGIT = { x: 312, y: 684, w: 60, h: 90, pitch: 64 }; // post-number digits 0-9 in a row
const SWATCH = { x: 12, y: 908, size: 40, pitch: 52 };
const SOLID = { steel: 0x8a8f96, white: 0xecebe6, orange: 0xe8661a, dark: 0x25272b, back: 0x6e7278, red: 0xc4161c, green: 0x1f8a4c };
const SOLID_KEYS = Object.keys(SOLID);
const SIGN_BOTTOM = 1.5; // m: the pit-lane signs' lower edge over the road (seen over the wall: they stand behind it)
const PANEL = { w: 1.0, h: 0.75, bottom: 2.7 }; // m: the LED flag panel, and its height over the road (seen over the wall and the cabin)
const CABIN_H = 2.3; // m
const SINK = 0.6; // m: legs and cabins reach this far under the ground they stand on (never floating on a slope)
const PANEL_GLOW = 2.5; // the panel's standby glow at night, times its (dim) atlas colour
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;

// The turn boards' faces (a number and a name each, per circuit) are cells in rows under the
// fixed ones, so the same atlas serves every part of the one mesh: built per circuit, once.
// (and, first, the LED panel showing a yellow flag and the safety car, as cells the size of the blank one)
const PANEL_ROW = S + 12; // y of the yellow and safety-car panels
const PANEL_CELLS = { yellow: [12, PANEL_ROW, 276, 200], sc: [300, PANEL_ROW, 276, 200] };
// the pit-entry warning boards ("PIT 300 m" ...) in a row, the fire-extinguisher and medical signs in the next
const WARN_ROW = PANEL_ROW + 200 + 24;
for (const [k, d] of PIT_WARN_DISTS.entries()) CELLS[`pitW${d}`] = [12 + k * 324, WARN_ROW, 300, 200];
CELLS.fire = [12, WARN_ROW + 224, 200, 200];
CELLS.medical = [236, WARN_ROW + 224, 200, 200];
// the sector and timing-line markers (#187), boards like the braking ones, in the row after
const MARK_ROW = WARN_ROW + 448;
for (const [k, face] of ['sector1', 'sector2', 'timing'].entries()) CELLS[face] = [12 + k * 324, MARK_ROW, 300, 200];
const TURN_TOP = MARK_ROW + 224; // y of the first row of turn boards
const TURN = { w: 270, h: 180, px: 288, py: 198, perRow: 3 };
const turnCell = (k) => [12 + (k % TURN.perRow) * TURN.px, TURN_TOP + Math.floor(k / TURN.perRow) * TURN.py, TURN.w, TURN.h];
const atlasHeight = (turns) => TURN_TOP + (turns.length ? Math.ceil(turns.length / TURN.perRow) * TURN.py : 0);
const atlases = new Map(); // by what the turn boards say

/** The atlas texture for these turn boards ({ number, name } each): built once per set, shared. */
function furnitureAtlas(turns = []) {
  const sig = turns.map((t) => `${t.number ?? ''}:${t.name ?? ''}`).join('|');
  if (atlases.has(sig)) return atlases.get(sig);
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = atlasHeight(turns);
  const g = cv.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const font = (px, w = 900) => `${w} ${px}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  const cell = ([x, y, w, h], bg, edge = bg) => {
    g.fillStyle = edge;
    g.fillRect(x - GUTTER, y - GUTTER, w + 2 * GUTTER, h + 2 * GUTTER);
    g.fillStyle = bg;
    g.fillRect(x, y, w, h);
  };
  const fitText = (text, cx, cy, maxW, px, w) => {
    g.font = font(px, w);
    const m = g.measureText(text).width;
    if (m > maxW) g.font = font((px * maxW) / m, w);
    g.fillText(text, cx, cy);
  };
  // braking boards: black numbers on white, in a black frame (the commonest real design)
  for (const d of [300, 200, 100, 50]) {
    const [x, y, w, h] = CELLS[d];
    cell(CELLS[d], '#ffffff', '#111111');
    g.lineWidth = 14;
    g.strokeStyle = '#111111';
    g.strokeRect(x + 7, y + 7, w - 14, h - 14);
    g.fillStyle = '#111111';
    fitText(String(d), x + w / 2, y + h / 2 + 6, w - 50, 150);
  }
  // pit entry: white PIT and an arrow towards the lane on blue; pit exit the same
  const blue = '#1546a8';
  for (const [k, dir] of [['pitInL', -1], ['pitInR', 1]]) {
    const [x, y, w, h] = CELLS[k];
    cell(CELLS[k], blue, '#ffffff');
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    fitText('PIT', x + w / 2, y + 62, w - 60, 92);
    // the arrow: a shaft and a head pointing left or right
    const cy = y + 148, ax = x + w / 2;
    g.beginPath();
    g.moveTo(ax - dir * 90, cy - 14); g.lineTo(ax + dir * 30, cy - 14); g.lineTo(ax + dir * 30, cy - 34);
    g.lineTo(ax + dir * 90, cy); g.lineTo(ax + dir * 30, cy + 34); g.lineTo(ax + dir * 30, cy + 14);
    g.lineTo(ax - dir * 90, cy + 14);
    g.closePath();
    g.fill();
  }
  {
    const [x, y, w, h] = CELLS.pitExit;
    cell(CELLS.pitExit, blue, '#ffffff');
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    fitText('PIT', x + w / 2, y + 66, w - 60, 88);
    fitText('EXIT', x + w / 2, y + 148, w - 60, 76);
  }
  // the pit speed limit: a red ring round the limit in km/h; its end: grey, struck through
  const kmh = String(Math.round(PIT.speedLimit * 3.6));
  for (const k of ['limit', 'limitEnd']) {
    const [x, y, w, h] = CELLS[k];
    const end = k === 'limitEnd';
    cell(CELLS[k], '#f4f4f2', '#2a2a2a');
    g.lineWidth = 6;
    g.strokeStyle = '#2a2a2a';
    g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    const cx = x + w / 2, cy = y + h / 2;
    g.beginPath();
    g.arc(cx, cy, 82, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
    g.lineWidth = end ? 5 : 20;
    g.strokeStyle = end ? '#555555' : '#d81e1e';
    g.stroke();
    g.fillStyle = end ? '#666666' : '#111111';
    fitText(kmh, cx, cy + 4, 110, 78);
    if (end) {
      // the diagonal bars of an end-of-restriction sign
      g.save();
      g.beginPath();
      g.arc(cx, cy, 80, 0, Math.PI * 2);
      g.clip();
      g.strokeStyle = '#333333';
      g.lineWidth = 5;
      for (const o of [-14, 0, 14]) {
        g.beginPath();
        g.moveTo(cx - 80 + o, cy + 80 + o); g.lineTo(cx + 80 + o, cy - 80 + o);
        g.stroke();
      }
      g.restore();
    }
  }
  // pit-entry warning: white PIT and the distance left on blue, framed in white like the entry board
  for (const d of PIT_WARN_DISTS) {
    const k = `pitW${d}`, [x, y, w, h] = CELLS[k];
    cell(CELLS[k], blue, '#ffffff');
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    fitText('PIT', x + w / 2, y + 62, w - 60, 92);
    fitText(`${d} m`, x + w / 2, y + 148, w - 60, 76);
  }
  // fire extinguisher: a white flame-and-bottle pictogram on red; medical: a white cross on green
  {
    const [x, y, w, h] = CELLS.fire, cx = x + w / 2, cy = y + h / 2;
    cell(CELLS.fire, '#c4161c', '#ffffff');
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    g.fillRect(cx - 18, cy - 20, 36, 76); // the bottle
    g.fillRect(cx - 12, cy - 38, 24, 18);
    g.beginPath(); // the flame
    g.moveTo(cx, y + 24); g.quadraticCurveTo(cx + 40, y + 62, cx + 18, cy - 26); g.lineTo(cx - 18, cy - 26);
    g.quadraticCurveTo(cx - 40, y + 62, cx, y + 24);
    g.fill();
  }
  {
    const [x, y, w, h] = CELLS.medical, cx = x + w / 2, cy = y + h / 2;
    cell(CELLS.medical, '#1f8a4c', '#ffffff');
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    g.fillRect(cx - 18, cy - 62, 36, 124);
    g.fillRect(cx - 62, cy - 18, 124, 36);
  }
  // sector markers: a big white S1 / S2 on black in a white frame with an orange band; the timing line's a chequered band over TIMING LINE
  for (const [k, label, sub] of [['sector1', 'S1', 'SECTOR 1'], ['sector2', 'S2', 'SECTOR 2']]) {
    const [x, y, w, h] = CELLS[k];
    cell(CELLS[k], '#111111', '#ffffff');
    g.fillStyle = '#e8661a';
    g.fillRect(x, y + h - 50, w, 50);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    fitText(label, x + w / 2, y + 80, w - 60, 150);
    fitText(sub, x + w / 2, y + h - 25, w - 60, 34);
  }
  {
    const [x, y, w, h] = CELLS.timing;
    cell(CELLS.timing, '#111111', '#ffffff');
    const q = w / 12;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 12; c++) {
      g.fillStyle = (r + c) % 2 ? '#111111' : '#ffffff';
      g.fillRect(x + c * q, y + r * q, q, q);
    }
    g.fillStyle = '#ffffff';
    fitText('TIMING', x + w / 2, y + 100, w - 40, 62);
    fitText('LINE', x + w / 2, y + 160, w - 40, 62);
  }
  // the LED flag panel, blank: a grid of dark LEDs (their dim grey is what glows a little at night)
  {
    const [x, y, w, h] = CELLS.panel;
    cell(CELLS.panel, '#0c0c0d', '#0c0c0d');
    g.fillStyle = '#3c3c38';
    for (let r = 0; r < 9; r++) for (let c = 0; c < 12; c++) {
      g.beginPath();
      g.arc(x + 20 + c * 21.5, y + 18 + r * 20.5, 6, 0, Math.PI * 2);
      g.fill();
    }
  }
  // the panel under a local yellow, and under the safety car (SC): lit LEDs on yellow
  for (const [k, label] of [['yellow', null], ['sc', 'SC']]) {
    const [x, y, w, h] = PANEL_CELLS[k];
    cell(PANEL_CELLS[k], '#f0bd00', '#f0bd00');
    g.fillStyle = '#ffe980';
    for (let r = 0; r < 9; r++) for (let c = 0; c < 12; c++) {
      g.beginPath();
      g.arc(x + 20 + c * 21.5, y + 18 + r * 20.5, 7, 0, Math.PI * 2);
      g.fill();
    }
    if (label) {
      g.fillStyle = '#1a1400';
      fitText(label, x + w / 2, y + h / 2 + 4, w - 70, 150);
    }
  }
  // post numbers: black digits on white plates
  for (let d = 0; d < 10; d++) {
    const r = [DIGIT.x + d * DIGIT.pitch, DIGIT.y, DIGIT.w, DIGIT.h];
    g.fillStyle = '#ffffff';
    g.fillRect(r[0] - 2, r[1] - GUTTER, DIGIT.pitch, DIGIT.h + 2 * GUTTER);
    g.fillStyle = '#111111';
    fitText(String(d), r[0] + DIGIT.w / 2, r[1] + DIGIT.h / 2 + 4, DIGIT.w - 8, 78);
  }
  SOLID_KEYS.forEach((k, n) => {
    const x = SWATCH.x + n * SWATCH.pitch;
    cell([x, SWATCH.y, SWATCH.size, SWATCH.size], hex(SOLID[k]));
  });
  // turn boards: white on dark blue, the turn's number big and its name under it (or the name alone, on up to two lines)
  turns.forEach((t, k) => {
    const r = turnCell(k), [x, y, w, h] = r, cx = x + w / 2;
    cell(r, '#14213d', '#ffffff');
    g.lineWidth = 12;
    g.strokeStyle = '#ffffff';
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    if (t.number !== null) {
      fitText(String(t.number), cx, y + (t.name ? 66 : h / 2 + 4), w - 60, t.name ? 112 : 140);
      if (t.name) fitText(t.name.toUpperCase(), cx, y + 144, w - 40, 36, 800);
    } else {
      const text = t.name.toUpperCase(), words = text.split(' ');
      g.font = font(50);
      if (g.measureText(text).width <= w - 40 || words.length < 2) fitText(text, cx, y + h / 2 + 3, w - 40, 50);
      else {
        // two lines, split where their widths are closest
        let best = 1, gap = Infinity;
        for (let c = 1; c < words.length; c++) {
          const a = g.measureText(words.slice(0, c).join(' ')).width, b = g.measureText(words.slice(c).join(' ')).width;
          if (Math.abs(a - b) < gap) [best, gap] = [c, Math.abs(a - b)];
        }
        fitText(words.slice(0, best).join(' '), cx, y + h / 2 - 32, w - 40, 50);
        fitText(words.slice(best).join(' '), cx, y + h / 2 + 34, w - 40, 50);
      }
    }
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  atlases.set(sig, tex);
  return tex;
}

/** uv rectangle [u0, v0, u1, v1] of a canvas rect (flipY: canvas row 0 is the top, v = 1). */
const rectUv = ([x, y, w, h], H = S) => [x / S, 1 - (y + h) / H, (x + w) / S, 1 - y / H];
const solidUv = (k, H = S) => {
  const n = SOLID_KEYS.indexOf(k), c = (SWATCH.x + n * SWATCH.pitch + SWATCH.size / 2) / S, v = 1 - (SWATCH.y + SWATCH.size / 2) / H;
  return [c, v, c, v];
};
const digitUv = (d, H = S) => rectUv([DIGIT.x + d * DIGIT.pitch, DIGIT.y, DIGIT.w, DIGIT.h], H);

/** Accumulates quads and boxes in world space into one geometry. */
class Builder {
  /** H: the atlas's height (px), which the uvs are against. */
  constructor(H = S) {
    this.H = H;
    this.pos = []; this.nor = []; this.uv = []; this.glow = []; this.sec = []; this.idx = [];
    this.sectorAt = null; // (lap sample) => its marshal sector, for the panels
  }

  /** A quad: centre c, half extents along unit vectors a (uv u) and b (uv v), normal n. */
  quad(c, a, b, n, [u0, v0, u1, v1], glow = 0, sector = -1) {
    const base = this.pos.length / 3;
    for (const [sa, sb, u, v] of [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]]) {
      this.pos.push(c[0] + a[0] * sa + b[0] * sb, c[1] + a[1] * sa + b[1] * sb, c[2] + a[2] * sa + b[2] * sb);
      this.nor.push(...n);
      this.uv.push(u, v);
      this.glow.push(glow);
      this.sec.push(sector);
    }
    // wound counter-clockwise seen from the side n points to
    const cr = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  /** A box in the frame f: centre (x, y, z) in its R / U / F axes, size (w, h, d), every face one uv rect. */
  box(f, x, y, z, w, h, d, uvs) {
    const c = f.at(x, y, z);
    const R = f.R, U = f.U, F = f.F, sc = (v, k) => [v[0] * k, v[1] * k, v[2] * k], neg = (v) => sc(v, -1);
    const add = (o, k) => [c[0] + o[0] * k, c[1] + o[1] * k, c[2] + o[2] * k];
    this.quad(add(F, d / 2), sc(R, w / 2), sc(U, h / 2), F, uvs);
    this.quad(add(F, -d / 2), sc(R, w / 2), sc(U, h / 2), neg(F), uvs);
    this.quad(add(R, w / 2), sc(F, d / 2), sc(U, h / 2), R, uvs);
    this.quad(add(R, -w / 2), sc(F, d / 2), sc(U, h / 2), neg(R), uvs);
    this.quad(add(U, h / 2), sc(R, w / 2), sc(F, d / 2), U, uvs);
    this.quad(add(U, -h / 2), sc(R, w / 2), sc(F, d / 2), neg(U), uvs);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('glow', new THREE.Float32BufferAttribute(this.glow, 1));
    g.setAttribute('sector', new THREE.Float32BufferAttribute(this.sec, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * A frame at (x, y, z) facing (fx, fz): F the facing, U up, R the right of someone looking at
 * the face (so text along +R reads left to right). at(r, u, f) is a point in it.
 */
function frame(x, y, z, fx, fz) {
  const F = [fx, 0, fz], U = [0, 1, 0], R = [fz, 0, -fx];
  return { R, U, F, at: (r, u, f) => [x + R[0] * r + F[0] * f, y + u, z + R[2] * r + F[2] * f] };
}

/**
 * The shading normal of a board's face: square to it, bent FACE_TILT up. Under a night race's
 * near-vertical floodlight a truly vertical face gets almost none of it and reads black, where
 * the real boards are lit well enough to brake by; bent up it takes the light the way a matt
 * face tilted back a little would. Still only lit, never self-lit.
 */
const FACE_TILT = (25 * Math.PI) / 180;
const faceNormal = (f) => [f.F[0] * Math.cos(FACE_TILT), Math.sin(FACE_TILT), f.F[2] * Math.cos(FACE_TILT)];

/**
 * A board or sign: a face on a back plate on two legs. road: the road height it is set against,
 * ground: the ground under it. A braking board on top of a barrier (mount 'wall') stands just
 * over the wall on one post at its outer end, over the concrete. parts: 'plate', 'legs' or both.
 */
/** A face's rectangle on the atlas: a fixed cell, or a turn board's ('turn3'). */
const cellRect = (key) => (typeof key === 'string' && key.startsWith('turn') ? turnCell(+key.slice(4)) : CELLS[key]);

function addBoard(b, it, road, ground, cellKey, parts = 'both') {
  const w = it.hw * 2, h = it.h ?? BOARD.h, d = BOARD.depth;
  const f = frame(it.x, road, it.z, it.fx, it.fz);
  const onWall = it.mount === 'wall';
  const y0 = it.bottom ?? (it.kind === 'board' ? (onWall ? BOARD.wallBottom : BOARD.bottom) : SIGN_BOTTOM), yc = y0 + h / 2;
  if (parts !== 'legs') {
    b.box(f, 0, yc, 0, w, h, d, solidUv('back', b.H));
    b.quad(f.at(0, yc, d / 2 + 0.004), [f.R[0] * w / 2, 0, f.R[2] * w / 2], [0, h / 2, 0], faceNormal(f), rectUv(cellRect(cellKey), b.H));
  }
  if (parts === 'plate') return;
  const top = y0 + h * 0.8;
  if (onWall) {
    const low = WALL_TOP - 0.25; // into the wall's top
    b.box(f, it.outer * (w / 2 - 0.15), (low + top) / 2, -d / 2 - 0.04, 0.09, top - low, 0.07, solidUv('steel', b.H));
    return;
  }
  const low = ground - road - SINK;
  for (const lx of [-1, 1]) b.box(f, lx * (w / 2 - 0.22), (low + top) / 2, -d / 2 - 0.04, 0.09, top - low, 0.07, solidUv('steel', b.H));
}

/**
 * A marshal post: a white cabin with an orange band and a dark roof, its number on the side
 * facing the track, and the LED flag panel on a mast at its upstream end, facing the cars.
 * (tx, tz): the way the cars go past it.
 */
function addPost(b, it, road, ground, tx, tz) {
  const f = frame(it.x, road, it.z, it.fx, it.fz); // F: towards the track
  const w = POST.along - 0.3, d = POST.deep - 0.2, low = ground - road - SINK;
  b.box(f, 0, (low + CABIN_H) / 2, 0, w, CABIN_H - low, d, solidUv('white', b.H));
  b.box(f, 0, CABIN_H - 0.45, 0, w + 0.02, 0.28, d + 0.02, solidUv('orange', b.H));
  b.box(f, 0, CABIN_H + 0.06, 0, POST.along, 0.12, POST.deep, solidUv('dark', b.H));
  // the number, centred on the track face
  const digits = String(it.n).split('').map(Number), dw = 0.3, dh = 0.45;
  digits.forEach((dg, k) => {
    const x = (k - (digits.length - 1) / 2) * dw;
    b.quad(f.at(x, 1.1, d / 2 + 0.01), [f.R[0] * dw / 2, 0, f.R[2] * dw / 2], [0, dh / 2, 0], f.F, digitUv(dg, b.H));
  });
  // the panel: at the cabin's upstream track-side corner, square to the cars coming
  const up = f.R[0] * tx + f.R[2] * tz > 0 ? -1 : 1; // the cabin's end the cars come from, along R
  const [px, , pz] = f.at(up * (w / 2 - 0.1), 0, d / 2 - PANEL.w / 2 - 0.05); // (its width runs across, towards the track)
  const pf = frame(px, road, pz, -tx, -tz);
  const yc = PANEL.bottom + PANEL.h / 2;
  b.box(pf, 0, (CABIN_H + PANEL.bottom) / 2, -0.1, 0.1, PANEL.bottom - CABIN_H + 0.1, 0.1, solidUv('steel', b.H));
  b.box(pf, 0, yc, 0, PANEL.w + 0.1, PANEL.h + 0.1, 0.1, solidUv('dark', b.H));
  b.quad(pf.at(0, yc, 0.054), [pf.R[0] * PANEL.w / 2, 0, pf.R[2] * PANEL.w / 2], [0, PANEL.h / 2, 0], pf.F, rectUv(CELLS.panel, b.H), 1, b.sectorAt ? b.sectorAt(it.ground.i) : -1);
}

/**
 * A fire-extinguisher post (a steel post with a red cabinet and its sign on the face towards the
 * track) or a medical point (a small white shelter with a green band and the cross above its door,
 * facing the track). Standing beyond the barrier: scenery, never hit.
 */
function addAid(b, it, road, ground) {
  const f = frame(it.x, road, it.z, it.fx, it.fz), low = ground - road - SINK;
  if (it.kind === 'extinguisher') {
    const w = EXTINGUISHER.along - 0.2;
    b.box(f, 0, (low + 1.7) / 2, -0.04, 0.07, 1.7 - low, 0.07, solidUv('steel', b.H));
    b.box(f, 0, 1.15, 0, w, 0.7, EXTINGUISHER.deep - 0.15, solidUv('red', b.H));
    b.quad(f.at(0, 1.15, (EXTINGUISHER.deep - 0.15) / 2 + 0.004), [f.R[0] * 0.2, 0, f.R[2] * 0.2], [0, 0.2, 0], f.F, rectUv(CELLS.fire, b.H));
    return;
  }
  const w = MEDICAL.along - 0.2, d = MEDICAL.deep - 0.2, h = 2.0;
  b.box(f, 0, (low + h) / 2, 0, w, h - low, d, solidUv('white', b.H));
  b.box(f, 0, 0.55, 0, w + 0.02, 0.2, d + 0.02, solidUv('green', b.H));
  b.box(f, 0, h + 0.05, 0, MEDICAL.along, 0.1, MEDICAL.deep, solidUv('dark', b.H));
  b.quad(f.at(0, 1.35, d / 2 + 0.01), [f.R[0] * 0.28, 0, f.R[2] * 0.28], [0, 0.28, 0], f.F, rectUv(CELLS.medical, b.H));
}

/** The furniture's one material: the atlas, matt paint, and the panels' faint glow at night. */
function furnitureMaterial(turns, flagTex, sectors, H) {
  const m = new THREE.MeshStandardNodeMaterial();
  // a panel's face is the blank cell, or (state 1, yellow; 2, safety car) a cell further down the atlas:
  // its sector's state read from a one-row texture (src/furniture.js setFlags writes it)
  const sec = attribute('sector', 'float');
  const state = texture(flagTex, vec2(max(sec, float(0)).add(0.5).div(sectors), 0.5)).r.mul(4).add(0.5).floor().mul(step(0, sec));
  const dv = -(PANEL_ROW - CELLS.panel[1]) / H, du = (PANEL_CELLS.sc[0] - PANEL_CELLS.yellow[0]) / S;
  const at = uv().add(vec2(step(1.5, state).mul(du), step(0.5, state).mul(dv)));
  const c = texture(furnitureAtlas(turns), at).rgb;
  if (MOBILE) {
    m.colorNode = c;
    m.roughnessNode = float(0.6);
  } else {
    // (#355) boards and posts in the weather: sun-faded paint, grime and rain runs, a patchy sheen. Gentle: the
    // lettering must stay readable, so this dims it by at most ~20% and never changes a hue much. Colours only,
    // geometry and the atlas are untouched (one draw call).
    const p = positionWorld, near = smoothstep(120.0, 25.0, length(cameraPosition.sub(positionWorld)));
    const along = wallAlong();
    const blot = tnoise(p.xz, 0.15).r.mul(0.6).add(tnoise(p.xz, 0.9).g.mul(0.4));
    const run = smoothstep(0.5, 0.75, tnoise(vec2(along.mul(2.5), p.y.mul(0.35)), 1.0).g);
    const grime = run.mul(0.2).add(smoothstep(0.55, 0.75, blot).mul(0.1)).mul(near.mul(0.7).add(0.3));
    m.colorNode = mix(c, c.mul(0.55).add(color(0x2a2620).mul(0.1)), grime);
    m.roughnessNode = float(0.5).add(blot.mul(0.25)).add(grime.mul(0.3));
  }
  m.metalnessNode = float(0);
  m.emissiveNode = c.mul(attribute('glow', 'float')).mul(nightU).mul(PANEL_GLOW);
  return m;
}

/**
 * Draw a plan (planFurniture) into `group` as one mesh. heightAt(x, z): the ground's height
 * there (the terrain); the road's comes from the track. shadows: cast them (not on Low).
 * Returns { mesh, hide(board), restore(), pieces(board) } or null (nothing to draw): hide()
 * cuts a braking board (plan.boards[k]) out of the mesh, restore() puts every one back, and
 * pieces() gives it as two meshes in the world (its face on the back plate, and its posts),
 * for debris.
 */
export function buildFurniture(P, plan, group, { groundAt = () => Infinity, shadows = true } = {}) {
  const turns = plan.turns ?? [];
  const H = atlasHeight(turns);
  const b = new Builder(H);
  // the marshal sectors, as src/flags.js cuts the lap: one texel each of the state the panels show
  const sectors = Math.max(4, Math.round(P.length / YELLOW.sector));
  b.sectorAt = (i) => Math.min(sectors - 1, Math.floor((i * P.ds) / (P.length / sectors)));
  const flagData = new Uint8Array(sectors * 4);
  const flagTex = new THREE.DataTexture(flagData, sectors, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  flagTex.magFilter = flagTex.minFilter = THREE.NearestFilter;
  flagTex.generateMipmaps = false;
  flagTex.needsUpdate = true;
  const pit = P.pit;
  const heights = (it) => {
    const g = it.ground;
    const road = g.i !== undefined ? P.roadY(g.i, g.lat) : pit.py[g.j];
    return [road, Math.min(road, groundAt(it.x, it.z))];
  };
  const runs = []; // per board: [first index, count]
  for (const it of plan.boards) {
    const at = b.idx.length;
    addBoard(b, it, ...heights(it), it.face);
    runs.push([at, b.idx.length - at]);
  }
  for (const it of plan.signs) addBoard(b, it, ...heights(it), it.face);
  for (const it of plan.markers ?? []) addBoard(b, it, ...heights(it), it.face);
  for (const it of plan.aids ?? []) addAid(b, it, ...heights(it));
  for (const it of plan.posts) addPost(b, it, ...heights(it), P.tx[it.ground.i], P.tz[it.ground.i]);
  if (!b.idx.length) return null;
  const geo = b.geometry();
  const mesh = new THREE.Mesh(geo, furnitureMaterial(turns, flagTex, sectors, H));
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  mesh.userData.dynamic = true; // its index changes when a board breaks: not for mergeStatic
  group.add(mesh);
  const index = geo.index, whole = index.array.slice();
  let cut = false;
  return {
    mesh,
    hide(board) {
      const [at, n] = runs[board.id];
      index.array.fill(0, at, at + n); // degenerate: nothing drawn
      index.needsUpdate = true;
      cut = true;
    },
    /**
     * The marshal panels show the flags (src/flags.js Flags): yellow in a sector with one out, "SC"
     * everywhere under the safety car. Cheap to call every frame: a compare of one byte a sector, and
     * the texture goes up only when something changed.
     */
    setFlags(flags) {
      const sc = flags && flags.underSC;
      let changed = false;
      for (let k = 0; k < sectors; k++) {
        const st = sc ? 2 : flags && flags.until[k] > flags.time ? 1 : 0;
        const v = st * 64; // (the shader reads state = r * 4)
        if (flagData[k * 4] !== v) { flagData[k * 4] = v; changed = true; }
      }
      if (changed) flagTex.needsUpdate = true;
    },
    restore() {
      if (!cut) return;
      index.array.set(whole);
      index.needsUpdate = true;
      cut = false;
    },
    pieces(board) {
      const [road] = heights(board);
      // built square to its own axes (facing +z) and posed in the world, so its bounding box is
      // tight (debris measures its size from it); the posts from the ground up, pulled out of it
      const local = { ...board, x: 0, z: 0, fx: 0, fz: 1 };
      return ['plate', 'legs'].map((part) => {
        const pb = new Builder(b.H);
        addBoard(pb, local, 0, SINK, board.face, part);
        const m = new THREE.Mesh(pb.geometry(), mesh.material);
        m.position.set(board.x, road, board.z);
        m.rotation.y = Math.atan2(board.fx, board.fz);
        m.castShadow = shadows;
        m.receiveShadow = true;
        return m;
      });
    },
  };
}
