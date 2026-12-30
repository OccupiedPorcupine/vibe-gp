// The garages' insides and the pit wall's team stands (#338 (b)). Visual only: no collider, nothing the sim reads.
//
// Interiors: each team's garage opening is cut in the block's front face (Track.buildPitLane) and this builds what is behind it,
// inside the block's own footprint: a floor, a back wall in the team's colour, side walls and a ceiling and (High) a car stand, tyre
// racks stacked in compound colours, a tool chest, a monitor wall and an overhead light rig, all generic and unbranded. Low: the
// floor, back and side walls only. One mesh for all of it, plus one lamp mesh (the light rig and monitors: real light sources, #148).
//
// Stands: a narrow roofed gantry with a counter and monitors on the pit wall in front of each team's garage, inside the wall's own
// footprint in plan (the wall's concrete: from its front face back), with the roof overhanging 0.4 m towards the lane only. Only
// where the wall really is a pit wall for the whole stand and 8 m either side (never at a nose), and not on the track side.
import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import { Builder, hex } from './cityscape.js';
import { lampVertexMaterial } from './landmarks.js';
import { WALL_THICKNESS, PIT } from './trackPath.js';
import { garageTeam } from './teams.js';
import { COMPOUND_LIST } from './tyres.js';
import { MOBILE } from './quality.js';

/** A dim screen picture (blue-grey); the lamp material lifts it at night. */
const SCREEN = [0.03, 0.05, 0.09];
/** Release / exit lamps: red lit, green held dim (the lamp material lifts them at night). */
const RED = [0.7, 0.05, 0.04], GREEN = [0.02, 0.12, 0.04];

export const DOOR_H = 4.6;
const IN_DEPTH = 6.5; // m behind the front face
const STAND_H = 3.0, STAND_W = 4.2, ROOF_OVER = 0.4;

const teamHex = (t) => parseInt((t.ui?.primary ?? '#888888').slice(1), 16);

/** Plain vertex-coloured material (uv unused). */
function vertexMaterial(rough = 0.8) {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = attribute('color', 'vec3');
  m.roughness = rough;
  return m;
}

/** A box on a pit-lane frame: centre (lat, y0, s-index j) ... via the `at` mapper and the along-lane tangent. */
function box(B, at, pit, j, lat, y, len, h, dep, col) {
  const o = pit.outer;
  const [x0, y0, z0] = at(j, lat, y);
  const tx = pit.tx[j], tz = pit.tz[j], nx = pit.leftX(j) * o, nz = pit.leftZ(j) * o;
  const L = len / 2, D = dep / 2;
  const c = (a, b, yy) => [x0 + tx * a + nx * b, y0 + yy, z0 + tz * a + nz * b];
  const q = (ps, n) => B.quad(ps.map((p) => [p, [0, 0]]), n, col);
  q([c(-L, D, 0), c(L, D, 0), c(L, D, h), c(-L, D, h)], [nx, 0, nz]);
  q([c(L, -D, 0), c(-L, -D, 0), c(-L, -D, h), c(L, -D, h)], [-nx, 0, -nz]);
  q([c(L, D, 0), c(L, -D, 0), c(L, -D, h), c(L, D, h)], [tx, 0, tz]);
  q([c(-L, -D, 0), c(-L, D, 0), c(-L, D, h), c(-L, -D, h)], [-tx, 0, -tz]);
  q([c(-L, -D, h), c(L, -D, h), c(L, D, h), c(-L, D, h)], [0, 1, 0]);
}

/**
 * Every team garage's opening as an index range [jA, jB] of the pit samples (snapped to them), and the shared geometry the
 * front face needs. Used by Track.buildPitLane to cut the openings and here to build behind them.
 */
export function garageOpenings(pit, j0, j1) {
  const out = [], pitch = pit.garagePitch;
  for (let k = 0; k < pit.garageCount; k++) {
    if (!garageTeam(k)) continue;
    const s = pit.garageStart + (k + 0.5) * pitch;
    const ja = Math.max(j0 + 1, Math.ceil((s - pitch * 0.36) / pit.ds)), jb = Math.min(j1 - 1, Math.floor((s + pitch * 0.36) / pit.ds));
    if (jb - ja >= 4) out.push({ k, ja, jb });
  }
  return out;
}

/** The interiors: returns { mesh (vertex colours), lamps (lit) } or null. `at(j, lat, y)` and `front(j)` are buildPitLane's. */
export function buildGarageInteriors(pit, at, front, back, j0, openings, group, L = new Builder(), B = new Builder()) {
  const o = pit.outer, low = MOBILE;
  const nIn = (j) => [-pit.leftX(j) * o, 0, -pit.leftZ(j) * o];
  const floorC = hex(0x55575c), wallC = hex(0xb9bcc0), ceilC = hex(0x9a9da3);
  const q = (Bd, ps, n, col) => Bd.quad(ps.map((p) => [p, [0, 0]]), n, col);
  for (const { k, ja, jb } of openings) {
    const team = garageTeam(k), teamC = hex(teamHex(team));
    const D = Math.min(IN_DEPTH, back[ja - j0] - 0.8);
    const P = (j, d, y) => at(j, front(j) + d, y === 0 ? 0.02 : y);
    for (let j = ja; j < jb; j++) {
      const n = nIn(j);
      q(B, [P(j, 0, 0), P(j + 1, 0, 0), P(j + 1, D, 0), P(j, D, 0)], [0, 1, 0], floorC);
      q(B, [P(j, D, 0), P(j + 1, D, 0), P(j + 1, D, DOOR_H), P(j, D, DOOR_H)], n, teamC);
      q(B, [P(j, 0, DOOR_H), P(j, D, DOOR_H), P(j + 1, D, DOOR_H), P(j + 1, 0, DOOR_H)], [0, -1, 0], ceilC);
    }
    for (const [j, sgn] of [[ja, 1], [jb, -1]]) {
      const n = [pit.tx[j] * sgn, 0, pit.tz[j] * sgn];
      q(B, [P(j, 0, 0), P(j, D, 0), P(j, D, DOOR_H), P(j, 0, DOOR_H)], n, wallC);
    }
    const jm = Math.round((ja + jb) / 2), span = (jb - ja) * pit.ds;
    // the release lights (both tiers): a dark housing flat on the front face above the name board, a red and a green pair of lamps
    // (red lit at night, green held dim). Flush with the facade: nothing in front of the outer wall line.
    {
      const dj = Math.max(1, Math.round(0.6 / pit.ds));
      box(B, at, pit, jm, front(jm) + 0.01, 6.55, 2.6, 0.7, 0.06, hex(0x1c1d21));
      for (const [jj, c] of [[jm - dj, RED], [jm + dj, GREEN]]) box(L, at, pit, jj, front(jj), 6.65, 0.5, 0.5, 0.06, c);
    }
    if (low) continue;
    // car stand: a low platform at the middle of the opening, a car's width
    box(B, at, pit, jm, front(jm) + D * 0.5, 0.02, 5.2, 0.25, 2.4, hex(0x3b3d42));
    // tyre racks along the back wall: three shelves of stacked sets in compound colours, left and right
    for (const side of [-1, 1]) {
      const jr = Math.round(jm + side * span * 0.3);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          const comp = COMPOUND_LIST[(r + c + k) % 3];
          const jj = Math.round(jr + (c - 1.5) * (span * 0.05));
          box(B, at, pit, jj, front(jj) + D - 0.55, 0.12 + r * 0.7, 0.95, 0.55, 0.95, hex(comp.hex));
        }
      }
      box(B, at, pit, jr, front(jr) + D - 0.55, 0.02, span * 0.26, 0.1, 1.1, hex(0x2a2b2f)); // the rack's frame
    }
    // tool chests and a monitor wall
    for (const side of [-1, 1]) box(B, at, pit, Math.round(jm + side * span * 0.15), front(jm) + D - 1.4, 0.02, 1.4, 1.1, 0.7, hex(0xc8202a));
    // lit: a ceiling light rig (three strips along the opening) and the monitors on the back wall
    for (let c = 0; c < 3; c++) {
      const jj = Math.round(ja + (jb - ja) * (0.2 + c * 0.3));
      box(L, at, pit, jj, front(jj) + D * 0.5, DOOR_H - 0.12, 0.5, 0.1, D * 0.7, [1, 1, 1]);
    }
    // the monitor wall: small panels, dim blue-grey (screens, not floodlights)
    for (let c = 0; c < 3; c++) for (let cc = -1; cc <= 1; cc++) for (let r = 0; r < 2; r++) {
      const jj = Math.round(jm + (c - 1) * span * 0.2) + cc;
      box(L, at, pit, jj, front(jj) + D - 0.15, 1.5 + r * 0.6, 0.8, 0.45, 0.1, SCREEN);
    }
    // tyre stacks just inside the doorway, one by each jamb: four tyres, the sidewall band in the compound colour
    for (const side of [-1, 1]) {
      const jj = Math.round(jm + side * (span * 0.36 - 1.2));
      for (let t = 0; t < 4; t++) {
        const comp = COMPOUND_LIST[(t + k + (side > 0 ? 1 : 0)) % 3];
        box(B, at, pit, jj, front(jj) + 1.1, t * 0.38, 0.72, 0.38, 0.72, hex(0x151517));
        box(B, at, pit, jj, front(jj) + 1.1, t * 0.38 + 0.12, 0.74, 0.1, 0.74, hex(comp.hex));
      }
    }
    // wheel guns on the side wall (a rack: dark body, a yellow socket end), one near each jamb
    for (const side of [-1, 1]) {
      const jj = Math.round(jm + side * (span * 0.5 - 0.7));
      box(B, at, pit, jj, front(jj) + 3.0, 1.3, 0.2, 0.22, 0.55, hex(0x26272b));
      box(B, at, pit, jj, front(jj) + 3.38, 1.3, 0.2, 0.22, 0.2, hex(0xf2c230));
    }
  }
  return {};
}

/** The solids of the interiors, the release-light housings and the exit mast, in one mesh. */
export function finishPitSolids(B, group) {
  if (!B.count) return null;
  const m = new THREE.Mesh(B.geometry(), vertexMaterial());
  m.receiveShadow = true;
  group.add(m);
  return m;
}

/**
 * The pit-exit light (#338 (c)): a mast on the lane's outer wall line just after the speed-limit end line, a red / green head
 * facing the cars leaving the lane. Within the wall's own footprint (0.6 m thick) and off the racing surface; the first spot from
 * limitEnd + 6 m onwards that clears the track's asphalt by 1.5 m. Returns { built, s } or { built: 0, why }.
 */
export function exitLightSpot(path, pit) {
  for (let s = pit.limitEnd + 6; s <= pit.limitEnd + 30; s += 4) {
    const j = Math.round(s / pit.ds);
    if (j + 2 >= pit.N) break;
    const lat = pit.outerHw(j) + PIT.wallClear + WALL_THICKNESS / 2;
    const x = pit.px[j] + pit.leftX(j) * pit.outer * lat, z = pit.pz[j] + pit.leftZ(j) * pit.outer * lat;
    const q = path.query(x, z, pit.mainI[j], 30);
    if (Math.abs(q.lateral) >= path.hwI[q.i] + 1.5) return { j, lat, s };
  }
  return null;
}

export function buildExitLight(path, pit, L, B) {
  const spot = exitLightSpot(path, pit);
  if (!spot) return { built: 0, why: 'no room clear of the racing surface within 30 m of the limit end' };
  const { j, lat } = spot, at = (jj, la, y) => [pit.px[jj] + pit.leftX(jj) * pit.outer * la, pit.py[jj] + y, pit.pz[jj] + pit.leftZ(jj) * pit.outer * la];
  const dark = hex(0x1c1d21);
  box(B, at, pit, j, lat, 0, 0.25, 3.2, 0.25, dark); // the mast
  box(B, at, pit, j, lat, 3.2, 0.5, 1.1, 0.5, dark); // the head
  box(L, at, pit, j, lat, 3.85, 0.6, 0.3, 0.3, RED); // the two lamps, standing 0.05 m proud of the head on both faces along the lane
  box(L, at, pit, j, lat, 3.4, 0.6, 0.3, 0.3, GREEN);
  return { built: 1, ...spot };
}

/** The one lamp mesh for the interiors and the stands together (the caller passes the same Builder to both). */
export function finishPitLamps(L, group) {
  if (!L.count) return null;
  const m = new THREE.Mesh(L.geometry(), lampVertexMaterial());
  group.add(m);
  return m;
}

/**
 * The team stands (High only): one per team garage, on the pit wall in front of it. `path` is the TrackPath: the wall's lateral
 * offset from the track centre is wallL / wallR on the lane's side, and `pitWall[i]` says it really is a pit wall there.
 * A stand is skipped unless the wall is a pit wall along the whole stand and 8 m either side.
 */
export function buildPitStands(path, pit, openings, group, L = new Builder()) {
  if (MOBILE) return { built: 0, skipped: 0 };
  const B = new Builder(), side = pit.side;
  const wall = side > 0 ? path.wallL : path.wallR;
  let built = 0, skipped = 0;
  for (const { k } of openings) {
    const s = pit.garageStart + (k + 0.5) * pit.garagePitch, pm = pit.poseAt(s);
    const i0 = path.query(pm.x, pm.z).i, N = path.N, per = Math.ceil((STAND_W / 2 + 8) / path.ds);
    let ok = true;
    for (let d = -per; d <= per; d++) if (!path.pitWall[(((i0 + d) % N) + N) % N]) ok = false;
    if (!ok) { skipped++; continue; }
    const col = hex(0xd8dadd), dark = hex(0x2c2e33);
    const N0 = path.N, tx = path.tx[i0], tz = path.tz[i0], nx = path.leftX(i0) * side, nz = path.leftZ(i0) * side; // nx: from the track towards the lane
    const w0 = wall[i0], half = WALL_THICKNESS / 2;
    const bx = (Bd, lat0, lat1, y0, h, len, c, along = 0) => {
      const lat = (lat0 + lat1) / 2, hl = len / 2, hd = (lat1 - lat0) / 2;
      // each corner is placed on the path sample at its own distance along, offset by the wall's lateral there, so the stand follows a curving wall
      const cc = (a, b, yy) => {
        const j = (((i0 + Math.round((along + a) / path.ds)) % N0) + N0) % N0, l = lat + b + (wall[j] - w0);
        return [path.px[j] + path.leftX(j) * side * l, path.roadY(j, side * l) + y0 + yy, path.pz[j] + path.leftZ(j) * side * l];
      };
      const qd = (ps, n) => Bd.quad(ps.map((p) => [p, [0, 0]]), n, c);
      qd([cc(-hl, hd, 0), cc(hl, hd, 0), cc(hl, hd, h), cc(-hl, hd, h)], [nx, 0, nz]);
      qd([cc(hl, -hd, 0), cc(-hl, -hd, 0), cc(-hl, -hd, h), cc(hl, -hd, h)], [-nx, 0, -nz]);
      qd([cc(hl, hd, 0), cc(hl, -hd, 0), cc(hl, -hd, h), cc(hl, hd, h)], [tx, 0, tz]);
      qd([cc(-hl, -hd, 0), cc(-hl, hd, 0), cc(-hl, hd, h), cc(-hl, -hd, h)], [-tx, 0, -tz]);
      qd([cc(-hl, -hd, h), cc(hl, -hd, h), cc(hl, hd, h), cc(-hl, hd, h)], [0, 1, 0]);
      qd([cc(-hl, hd, 0), cc(-hl, -hd, 0), cc(hl, -hd, 0), cc(hl, hd, 0)], [0, -1, 0]);
    };
    // the wall's own footprint: lateral wall - half .. wall + half; its top is about 1 m up (the wall's height), the stand stands on it
    const f0 = w0 - half, f1 = w0 + half, top = 1.0;
    for (const a of [-STAND_W / 2 + 0.15, STAND_W / 2 - 0.15]) bx(B, f0 + 0.1, f1 - 0.1, top, STAND_H - 0.2, 0.12, dark, a); // posts
    bx(B, f0 + 0.1, f1 - 0.1, top + 0.9, 0.12, STAND_W, col); // the counter
    bx(B, f0, f1 + ROOF_OVER, top + STAND_H - 0.2, 0.12, STAND_W + 0.3, col); // the roof, over the lane side only
    // two monitors on the counter, lit
    for (const a of [-STAND_W * 0.3, 0, STAND_W * 0.3]) bx(L, f0 + 0.15, f0 + 0.27, top + 1.15, 0.3, 0.45, SCREEN, a);
    built++;
  }
  if (B.count) {
    const m = new THREE.Mesh(B.geometry(), vertexMaterial(0.6));
    m.castShadow = true;
    group.add(m);
  }
  return { built, skipped };
}
