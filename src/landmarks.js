// A circuit's landmarks (issue #188): the buildings and sights that make it recognisable, drawn
// from a hand-written file per circuit, src/tracks/landmarks/<id>.js (def.landmarks), loaded with
// the circuit like its city and land files (src/tracks/index.js, Track.create). The generated OSM
// data stays as it is; this file says what to change in it and what to add.
//
// The file, in map metres (+x east, +y north, origin on the start line, as the land files) and
// heights in the track's own metres (the start line's road is 0):
//
//   export default {
//     hide: [{ at: [x, y], r: 20 }, { pts: [[x, y], ...] }],  // drop the generated buildings whose
//                                    // centroid is in the circle / polygon (what an item replaces)
//     tunnelHotel: false,            // no generic hotel block on the tunnel roof (an item builds it, or none stands there)
//     tunnelRoofs: [{ top: 'plaza', flank: 'masonry' }],  // per tunnel (def.tunnels' order): the surface of the hill it's
//                                    // buried in, its top and its sides (cityscape.js buildTunnelHills has the kinds)
//     items: [
//       // reshape the generated building whose outline contains `at`: its outline (simplified,
//       // kept off the road and the stands as any building), a new height above `base` ('road':
//       // the road beside it; a number; on a rock: its top; else the ground) and a roof
//       { name, kind: 'footprint', at: [x, y], h: 15, base: 'road', color: 0xe9dcc0,
//         style: 'masonry' | 'glass' | 'frame',             // frame: bare concrete, still being built
//         roof: { shape: 'mansard', h: 4, color }, parapet: 'crenel',
//         terraces: { toward: [dx, dy], steps: 3, drop: 3.2 } },  // stepping down toward (dx, dy)
//       // a tower (square, side w, or round, radius r), its body windowed, topped by a cap
//       { name, kind: 'tower', at: [x, y] | [[x, y], ...], w: 8, h: 26, base, color,
//         cap: 'dome' | 'pyramid' | 'crenel', capH: 6, capColor, on: 'footprint name' },
//       // a dome on a drum (drum: [from, to] above base), with a small lantern
//       { name, kind: 'dome', at, r: 7, drum: [14, 19], h: 27, base, color, capColor },
//       // a hill the terrain doesn't have (a cliff ring and a flat top at `top`): the generated
//       // buildings on it stand on its top
//       { name, kind: 'rock', pts: [[x, y], ...], top: 48, color, topColor },
//       // moored yachts (and the pontoons they lie at) in the water of `area`, stern-to along the
//       // city's piers and quays (def.city), lengths from `quay` / `pier` (m)
//       { name, kind: 'yachts', area: [[x, y], ...], quay: [30, 75], pier: [14, 40], seed: 1 },
//       // (`piers: [[x, y, x, y, ...], ...]` gives the piers inline, closed outlines or lines, in place of the city file's: for a
//       // circuit with no city file. The quays still come from the city's coast, so such a marina is moored at its piers only)
//       // a block: any outline (`pts`, map metres) as a windowed prism from the ground (or from `h0` above `base`) to `h` above
//       // `base`, with a flat roof. Unlike a footprint it needs no generated building under it, and it is cut back off the
//       // corridor where it reaches it (as a pontoon is). style: 'glass' | 'masonry' | 'frame' | 'bronze' (glass tinted bronze: its panes lighter, less mirror-like)
//       { name, kind: 'block', pts: [[x, y], ...], h: 47, base: 'road', color: 0xb9c4cc, style: 'glass',
//         shell: { rows: 3, bay: 7, crown: 5, led: 0x35c9ff } },   // optional: a steel diagrid (diamond lattice) round the top
//                              // `rows` bays tall, its crest waving up to `crown` m above the roof, LEDs in the nodes (night). High only.
//       // a link: a block that crosses the road overhead (a hotel's bridge between its wings). Its underside, `h0` above
//       // the road where it crosses, must clear LINK_CLEAR m: that is the one exemption from the corridor (a link whose
//       // underside is lower is left out, and nothing but a link may be over the road). Its ends stand clear of the
//       // corridor, with no pier in it.
//       { name, kind: 'link', pts: [[x, y], ...], h0: 9, h: 18, base: 'road', color, style: 'glass' },
//       // a Ferris wheel: its axle `hub` m above the base at `at`, radius r, its plane along map bearing `bearing` (degrees
//       // clockwise from north): a rim of two steel rings, spokes, `cabins` cabins hanging upright, an A-frame to the ground, and
//       // (night) LEDs along the rim. Kept clear of the corridor like a tower (its plane's strip, legs included)
//       { name, kind: 'wheel', at: [x, y], r: 21, hub: 24, bearing: 143, cabins: 20, base, color: 0xdfe3e6, led: 0xffe2a0 },
//       // a loft: a tapered tower over any outline (`pts`, map metres): the outline shrinks towards its centre as it rises,
//       // by 1 - (1 - tip) * t^curve (t = 0 at the ground, 1 at `h` above `base`), leaning `lean` m (map metres) by the top as
//       // t^2, in `rings` stages (High; half as many on Low), windowed walls, flat roof. Kept clear of the corridor at its widest
//       { name, kind: 'loft', pts: [[x, y], ...], h: 182, tip: 0.15, curve: 1.6, lean: [0, 0], rings: 8, base, color, style: 'glass' },
//       // (a loft or block with `solid: true` is bare stone, in the plain material and no windows; a loft's `slits: n` cuts
//       // narrow dark slots in it, on about n edges at two heights, High only)
//       // a spire: a solid of revolution (a needle tower with its pod), `profile` [[radius, height], ...] from the ground up
//       // (`low`: a cheaper profile, 8 sides, kept on Low: it is a skyline marker), built plain, unshadowed, one mesh for all
//       // spires; a red aviation lamp on its top (#148)
//       { name, kind: 'spire', at: [x, y], profile: [[18, 0], [5.5, 252], ...], low: [[14, 0], ...], base, color },
//       // fountain jets: static arcs and plumes, semi-transparent, over a pond (`pts`, map metres), on a jittered grid every `spacing`
//       // m; heights `h` [min, max] m, up to `lean` m out, `vertical` of them straight up (guesses, seeded); lit at night; High only
//       { name, kind: 'jets', pts: [[x, y], ...], spacing: 18, h: [10, 42], lean: 14, vertical: 0.3, seed: 1 },
//       // a sphere cut off at the ground (`d` across, `h` tall): its whole skin is a screen of LEDs, an abstract colour sweep
//       // (day: dark; night: lit, kept dim enough not to flood the bloom). 32 x 14 panels on High, 16 x 7 on Low
//       { name, kind: 'sphere', at: [x, y], d: 157, h: 112, base },
//       // a lattice tower: four legs curving in from `w` across at the ground to `top` across at `h`, braced, with decks
//       // (y above the base, half-size m) lit at night; its square turned to map bearing `yaw`. Diagonal bracing and the
//       // arches between the legs on High only
//       { name, kind: 'lattice', at: [x, y], w: 62, top: 3, h: 165, decks: [[57, 9], [115, 5]], yaw: 12, base, color: 0x8a8478 },
//       // a skyline: far towers (a city's CBD past the generated city's range), `towers: [[h, outline, colour, id], ...]` (outlines in map
//       // metres, h above the ground at the outline's centre), plain prisms: windowed on High (style), bare unwindowed prisms on Low. Not
//       // kept out of the corridor (they stand km away), no shadows, no lamps
//       { name, kind: 'skyline', style: 'glass', towers: [[h, [[x, y], ...], 0xb9c4cc, 'w123'], ...] },
//       // a geodesic dome (a ball of radius r, its centre `cy` m above the base, cut off at the base: a 3/4 sphere when cy = r / 2),
//       // thin struts only (frequency 3) on High, see-through; on Low a plain half-ball solid. No skin, no lamps
//       { name, kind: 'geodesic', at: [x, y], r: 38, cy: 24, base, color: 0xdfe3e6 },
//       // a truss bridge: a deck `w` m wide along the polyline `pts` (map metres), `clear` m over the water in the middle of each wet run
//       // (`edge` m, default 12, at its ends); ramps down to the ground at `grade` over land, on piers every `pier` m; High adds Warren truss walls over the water
//       // (and 30 m beyond), their top chord rising to `peak` m over the deck mid-span. Far (one shared tile), not kept out of the corridor
//       // but checked clear of it. Low: deck and piers only
//       // (inside the generated land's range, 880 m of the lap, the land's own water says where it is wet; beyond it `over: [[from, to], ...]`
//       // gives the metres along the line that are over water and `level` the water / ground level there)
//       { name, kind: 'truss', pts: [[x, y], ...], w: 23.1, clear: 36.6, grade: 0.05, pier: 60, peak: 40, color: 0x7d8a8d },
//       // a banked road (the old Monza banking): each polyline of `lines` (map metres, along the road's middle; cut where its edges reach the corridor, the runs of 40 m or more kept) is a ribbon `w` m wide whose outer
//       // side (away from the bend's centre) climbs `rise` m, in a parabola (steepest at the outer edge: 2 rise / w), with a concrete wall under it down
//       // to the ground, a low lip along the top, and its ends faired down to the ground over 40 m. Far (one shared tile)
//       { name, kind: 'banking', lines: [[[x, y], ...], ...], w: 15.5, rise: 6.2, color: 0xa9a69f },
//       // a canopy: a curved roof sheet over the outline `pts` (a stand's canopy), above the ground at its height h(u) with u = 0 at the map point `low`,
//       // 1 at `high` (taken along the line between them): h0 + (h1 - h0) * u^curve, or with `v: true` (a stand that faces two ways: `low` and `high`
//       // are its two fronts) h0 + (h1 - h0) * |2u - 1|^curve, low along the spine. The outline is cut into `bands` strips along u (12 on High, 6
//       // on Low) by clipping its triangulation, so its edge stays exact; a strip piece, or a post, that reaches the corridor is dropped. The sheet is `t` m
//       // thick (High: a top and an underside), with `posts` m between columns round the outline. Far (one shared tile)
//       { name, kind: 'canopy', pts: [[x, y], ...], low: [x, y], high: [x, y], h0: 13, h1: 22, curve: 1.3, v: true, t: 0.5, posts: 30, color: 0xd9dcdf, underColor: 0xf2f2f0 },
//       // a tower crane on a footprint's top (`on`), its jib toward map bearing `yaw` (degrees)
//       { name, kind: 'crane', at, on: 'footprint name', h: 24, jib: 42, yaw: 90 },
//     ],
//   };
//
// Every item also carries `src` (where its shape and size come from) and, where a size is a
// guess, `guess` (what is). Every part is kept clear of the road, run-off, barriers and the pit
// lane (the corridor the buildings keep out of, src/cityscape.js): planLandmarks drops a part
// that isn't and reports it; scripts/landmark-check.mjs fails on any.
//
// Drawing: windowed walls share the city's facade material and attribute layout, so mergeStatic
// (src/staticScene.js) folds them into the city's own draw calls; everything else (domes, caps,
// rock, yachts, pontoons) is one plain material with vertex colours (uv = roughness, metalness),
// built per tile: one more draw call per 1 km tile. Night (#148): only real light sources glow:
// windows (the facade's own rule, never a bare frame's) and lamps (the `lamp` material, a crane's
// aviation light); stone, roofs, domes and hulls are lit, never emissive. Low (MOBILE): every
// other yacht, each yacht's decks a single box, no merlons on parapets and caps.
//
// Map coordinates: +x east, +y north; world.x = x, world.z = -y.
import * as THREE from 'three/webgpu';
import { attribute, float, mix, positionWorld, mx_noise_float, color, uv } from 'three/tsl';
import { MOBILE } from './quality.js';
import { nightU, glowU } from './night.js';
import { Builder, Corridor, hex, densify, inPoly, polyArea, clipHalf, rng, nameSeed, segDist, bbox } from './cityscape.js';
import { OCC } from './terrainCore.js';
import { KERB_WIDTH } from './trackPath.js';

const TILE = 350; // as the city's tiles
const CLEAR = 1.0; // parts keep this far back from the walls (m), as the buildings do
/** The height of the road (or pit lane) at a corridor probe. */
export function groundAt(P, pr) {
  return pr.i >= 0 ? P.py[pr.i] : P.pit.py[pr.j];
}
/** A canopy's underside above the ground at u (0..1 across its axis; the V's spine low). */
export function canopyUnder(it, u) {
  const h0 = it.h0 ?? 13, h1 = it.h1 ?? 22;
  return h0 + (h1 - h0) * Math.pow(it.v ? Math.abs(2 * u - 1) : u, it.curve ?? 1.3) - (it.t ?? 0.5);
}
export const LINK_CLEAR = 6; // m: the least a link's underside may be above the road where it crosses the corridor (#188)
const w = ([x, y]) => [x, -y]; // map -> world (x, z)
const ats = (at) => (Array.isArray(at?.[0]) ? at : [at]);

// ---------------------------------------------------------------- planning (pure data)

/** A circle as an outline (world xz). */
const circle = (x, z, r, n = 12) => Array.from({ length: n }, (_, k) => [x + Math.cos((k / n) * Math.PI * 2) * r, z + Math.sin((k / n) * Math.PI * 2) * r]);

/** A CCW ring (world xz) moved outward by d metres at every vertex (along the mean of its two edges' normals). */
function offsetRing(ring, d) {
  const n = ring.length;
  return ring.map((a, k) => {
    const p = ring[(k + n - 1) % n], q = ring[(k + 1) % n];
    const [ax, az] = dir(p, a), [bx, bz] = dir(a, q);
    let nx = az + bz, nz = -(ax + bx);
    const l = Math.hypot(nx, nz) || 1;
    return [a[0] + (nx / l) * d, a[1] + (nz / l) * d];
  });
}

/** Unit vector and length of a - b. */
function dir(a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l, l];
}

/**
 * Where every part of def.landmarks goes: { parts, yachts, pontoons, dropped }. parts: towers,
 * domes, cranes and rocks as { it, kind, x, z, outline (world xz, for the clearance check), ... };
 * yachts: { x, z (stern centre), fx, fz (towards the bow), L, B, level, outline }; pontoons:
 * { pts, level }. dropped: [{ name, why }] parts left out (in the corridor, or nowhere to go).
 * `land` (src/land.js) has the water; without it no yachts. Pure data, so scripts can check it.
 */
export function planLandmarks(P, def, land = null, low = false) {
  const items = def.landmarks?.items ?? [];
  const corridor = new Corridor(P, CLEAR);
  const clear = (outline) => densify(outline, 1).every(([x, z]) => !corridor.probe(x, z));
  const out = { parts: [], yachts: [], pontoons: [], dropped: [], corridor };
  for (const it of items) {
    if (it.kind === 'tower' || it.kind === 'dome' || it.kind === 'geodesic') {
      for (const at of ats(it.at)) {
        const [x, z] = w(at);
        // (its cornice or parapet reaches 0.5 m beyond the walls)
        const r = (it.r ?? it.w / 2) + 0.6;
        const outline = it.r ? circle(x, z, r, 16) : [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];
        if (clear(outline)) out.parts.push({ it, kind: it.kind, x, z, outline });
        else out.dropped.push({ name: it.name, why: `in the corridor at [${at}]` });
      }
    } else if (it.kind === 'truss') {
      const line = it.pts.map(w);
      const bad = densify(line, 4).filter(([x, z]) => corridor.probe(x, z)).length;
      if (bad) out.dropped.push({ name: it.name, why: `${bad} points of its line are in the corridor` });
      else out.parts.push({ it, kind: 'truss', x: line[0][0], z: line[0][1], line, outline: line, far: true });
    } else if (it.kind === 'banking') {
      // each line is cut where its edges reach the corridor (the banking meets or crosses the road: Monza's oval and the circuit): the runs between that
      // are clear for 40 m or more are kept, each its own ribbon (its ends faired down to the ground)
      const half = (it.w ?? 15.5) / 2 + 1;
      for (const ln of it.lines) {
        const dl = densify(ln.map(w), 4);
        const ok = dl.map(([x, z], i) => {
          const [tx, tz] = dir(dl[Math.max(0, i - 1)], dl[Math.min(dl.length - 1, i + 1)]);
          return ![[0, 0], [-tz * half, tx * half], [tz * half, -tx * half]].some(([dx, dz]) => corridor.probe(x + dx, z + dz));
        });
        for (let i = 0; i < dl.length;) {
          if (!ok[i]) { i++; continue; }
          let j = i;
          while (j + 1 < dl.length && ok[j + 1]) j++;
          const line = dl.slice(i, j + 1);
          if (line.length >= 11) {
            const edges = [[], []];
            line.forEach((q, k) => {
              const [tx, tz] = dir(line[Math.max(0, k - 1)], line[Math.min(line.length - 1, k + 1)]);
              edges[0].push([q[0] - tz * half, q[1] + tx * half]); edges[1].push([q[0] + tz * half, q[1] - tx * half]);
            });
            out.parts.push({ it, kind: 'banking', x: line[0][0], z: line[0][1], line, outline: [...edges[0], ...edges[1].reverse()], far: true });
          }
          i = j + 1;
        }
      }
    } else if (it.kind === 'canopy') {
      const ring = it.pts.map(w);
      if (polyArea(ring) < 0) ring.reverse();
      const a = w(it.low), b = w(it.high), L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L;
      const u = ([x, z]) => Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / L));
      const SLICE = low ? 24 : 12;
      let N = low ? 6 : it.bands ?? 12;
      if (it.v && N % 2) N++; // (a band edge on the spine)
      const hit = (q) => corridor.probe(q[0], q[1]);
      const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), []);
      const pieces = [];
      let least = Infinity; // the lowest underside over the corridor (m above the ground)
      const roadLim = (i, side) => P.hwI[i] + KERB_WIDTH;
      for (const [i0, i1, i2] of tris) {
        const tri = [ring[i0], ring[i1], ring[i2]], us = tri.map(u), lo = Math.floor(Math.min(...us) * N), hi = Math.min(N - 1, Math.floor(Math.max(...us) * N));
        for (let k = lo; k <= hi; k++) {
          let q = clipHalf(tri, a[0], a[1], dx, dz, (k / N) * L);
          if (q.length >= 3) q = clipHalf(q, a[0], a[1], -dx, -dz, -((k + 1) / N) * L);
          if (q.length < 3 || Math.abs(polyArea(q)) < 0.05) continue;
          // along the stand too, in SLICE m slices (the height depends on u alone, so it only lets the corridor take pieces off in small bites)
          const ws = q.map((r) => (r[0] - a[0]) * -dz + (r[1] - a[1]) * dx), w0 = Math.floor(Math.min(...ws) / SLICE), w1 = Math.floor(Math.max(...ws) / SLICE);
          for (let m = w0; m <= w1; m++) {
            let r2 = clipHalf(q, a[0], a[1], -dz, dx, m * SLICE);
            if (r2.length >= 3) r2 = clipHalf(r2, a[0], a[1], dz, -dx, -(m + 1) * SLICE);
            if (r2.length < 3 || Math.abs(polyArea(r2)) < 0.05) continue;
            const c = [r2.reduce((s2, r) => s2 + r[0], 0) / r2.length, r2.reduce((s2, r) => s2 + r[1], 0) / r2.length];
            const smp = [...r2, c, ...r2.map((r, n2) => [(r[0] + r2[(n2 + 1) % r2.length][0]) / 2, (r[1] + r2[(n2 + 1) % r2.length][1]) / 2])];
            // over the road surface (+ kerbs) or the pit lane: never. Over the run-off (the rest of the corridor): only as a link may, its underside at least LINK_CLEAR above it
            if (smp.some((q2) => corridor.probe(q2[0], q2[1], roadLim, false) || corridor.probe(q2[0], q2[1], () => 0, true))) continue;
            const over = smp.filter(hit);
            if (over.length) {
              const lowest = Math.min(...over.map((q2) => canopyUnder(it, u(q2))));
              if (lowest < LINK_CLEAR) continue;
              least = Math.min(least, lowest);
            }
            pieces.push(r2);
          }
        }
      }
      const posts = it.posts ? densify(ring, it.posts).filter(([x, z]) => ![[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oz]) => hit([x + ox, z + oz]))) : [];
      if (pieces.length) out.parts.push({ it, kind: 'canopy', x: ring[0][0], z: ring[0][1], pieces, posts, u, least, far: true });
      else out.dropped.push({ name: it.name, why: 'no piece clear of the corridor' });
    } else if (it.kind === 'skyline') {
      for (const [h, pts, col, id] of it.towers) {
        const ring = pts.map(w);
        if (polyArea(ring) < 0) ring.reverse();
        const cx = ring.reduce((a, q) => a + q[0], 0) / ring.length, cz = ring.reduce((a, q) => a + q[1], 0) / ring.length;
        out.parts.push({ it: { ...it, name: `${it.name} ${id}`, h, color: col, base: null }, kind: 'block', x: cx, z: cz, ring, outline: ring, shell: null, far: true, skyline: it });
      }
    } else if (it.kind === 'block' || it.kind === 'link') {
      let ring = it.pts.map(w);
      if (polyArea(ring) < 0) ring.reverse();
      const cx = ring.reduce((a, q) => a + q[0], 0) / ring.length, cz = ring.reduce((a, q) => a + q[1], 0) / ring.length;
      const base = it.base === 'road' ? P.py[P.query(cx, cz).i] : typeof it.base === 'number' ? it.base : null;
      if (it.kind === 'link') {
        // over the road, never in it: the underside clears LINK_CLEAR m above the road at every corridor point it covers
        const under = (base ?? 0) + (it.h0 ?? 0);
        // (the pit lane and its garage block count as road: the lane's own height is the ground there)
        const low = densify(ring, 1).map(([x, z]) => corridor.probe(x, z)).filter((pr) => pr && under - groundAt(P, pr) < LINK_CLEAR);
        if (base === null) out.dropped.push({ name: it.name, why: 'a link needs a numeric or road base' });
        else if (low.length) out.dropped.push({ name: it.name, why: `its underside is under ${LINK_CLEAR} m above the road or pit lane where it crosses` });
        else out.parts.push({ it, kind: 'link', x: cx, z: cz, ring, outline: ring, under, base });
      } else {
        // a block: cut back off the corridor where it reaches it
        for (let n = 0; n < 12 && ring.length >= 3; n++) {
          let worst = null;
          for (const [x, z] of densify(ring, 1)) {
            const pr = corridor.probe(x, z);
            if (pr && (!worst || pr.pen > worst.pen)) worst = pr;
          }
          if (!worst) break;
          ring = clipHalf(ring, worst.ox, worst.oz, worst.nx, worst.nz, worst.lim + 0.15);
        }
        if (ring.length >= 3 && polyArea(ring) > 20 && clear(ring)) {
          // (its diagrid stands 0.6 m proud of the walls: left off where that would reach into the corridor)
          const shell = it.shell ? offsetRing(ring, 0.6) : null;
          out.parts.push({ it, kind: 'block', x: cx, z: cz, ring, outline: ring, shell: shell && clear(shell) ? shell : null });
        }
        else out.dropped.push({ name: it.name, why: 'nothing of it is left outside the corridor' });
      }
    } else if (it.kind === 'wheel') {
      const [x, z] = w(it.at);
      const a = ((it.bearing ?? 0) * Math.PI) / 180, ux = Math.sin(a), uz = -Math.cos(a); // the plane's direction, map bearing -> world
      const { L, D } = wheelReach(it); // (the rim, the legs and the cabins: a strip along the plane)
      const outline = [[x - ux * L - uz * D, z - uz * L + ux * D], [x + ux * L - uz * D, z + uz * L + ux * D], [x + ux * L + uz * D, z + uz * L - ux * D], [x - ux * L + uz * D, z - uz * L - ux * D]];
      if (clear(outline)) out.parts.push({ it, kind: 'wheel', x, z, ux, uz, outline });
      else out.dropped.push({ name: it.name, why: 'its rim or legs reach into the corridor' });
    } else if (it.kind === 'loft') {
      const ring = it.pts.map(w);
      if (polyArea(ring) < 0) ring.reverse();
      const cx = ring.reduce((a, q) => a + q[0], 0) / ring.length, cz = ring.reduce((a, q) => a + q[1], 0) / ring.length;
      if (clear(ring)) out.parts.push({ it, kind: 'loft', x: cx, z: cz, ring, outline: ring });
      else out.dropped.push({ name: it.name, why: 'its foot reaches into the corridor' });
    } else if (it.kind === 'jets') {
      const ring = it.pts.map(w), xs = ring.map((q) => q[0]), zs = ring.map((q) => q[1]), rand = rng(Math.floor((it.seed ?? 1) * 7919 + nameSeed(it.name) * 1e6));
      const sp = it.spacing ?? 18, lean = it.lean ?? 12, jets = [];
      for (let gx = Math.min(...xs) + sp / 2; gx < Math.max(...xs); gx += sp) {
        for (let gz = Math.min(...zs) + sp / 2; gz < Math.max(...zs); gz += sp) {
          const x = gx + (rand() - 0.5) * sp * 0.5, z = gz + (rand() - 0.5) * sp * 0.5;
          const edge = Math.min(...ring.map((a, k) => segDist(x, z, a, ring[(k + 1) % ring.length])));
          const vert = rand() < (it.vertical ?? 0.3), a = rand() * Math.PI * 2, h = it.h[0] + (it.h[1] - it.h[0]) * rand(), l = vert ? 0 : lean * (0.4 + 0.6 * rand());
          if (!inPoly(ring, x, z) || edge < 2.5 + l * 0.2) continue;
          const m = l + 8, reach = [[x - m, z - m], [x + m, z - m], [x + m, z + m], [x - m, z + m]]; // (the arc and 8 m more: cameras)
          if (clear(reach)) jets.push({ x, z, h, dx: Math.cos(a) * l, dz: Math.sin(a) * l });
        }
      }
      if (jets.length) out.parts.push({ it, kind: 'jets', x: ring.reduce((a, q) => a + q[0], 0) / ring.length, z: ring.reduce((a, q) => a + q[1], 0) / ring.length, jets, outline: jets.flatMap((j) => [[j.x - 1, j.z - 1], [j.x + 1, j.z - 1], [j.x + 1, j.z + 1], [j.x - 1, j.z + 1]]).filter((_, k) => k % 4 === 0) });
      else out.dropped.push({ name: it.name, why: 'no jet clear of the corridor' });
    } else if (it.kind === 'spire') {
      const [x, z] = w(it.at), r = Math.max(...it.profile.map((q) => q[0]), it.veil?.ring ?? 0) + 0.5; // (a veil's ground ring counts: it is kept clear too)
      const outline = circle(x, z, r, 16);
      if (clear(outline)) out.parts.push({ it, kind: 'spire', x, z, outline });
      else out.dropped.push({ name: it.name, why: 'in the corridor' });
    } else if (it.kind === 'sphere' || it.kind === 'lattice') {
      const [x, z] = w(it.at);
      let outline, ux = 0, uz = 0;
      if (it.kind === 'sphere') outline = circle(x, z, it.d / 2 + 0.5, 32);
      else {
        const a = ((it.yaw ?? 0) * Math.PI) / 180, r = it.w / 2 + 2;
        ux = Math.sin(a); uz = -Math.cos(a);
        const c = (s, t) => [x + ux * s - uz * t, z + uz * s + ux * t];
        outline = [c(-r, -r), c(r, -r), c(r, r), c(-r, r)];
      }
      if (clear(outline)) out.parts.push({ it, kind: it.kind, x, z, ux, uz, outline });
      else out.dropped.push({ name: it.name, why: 'in the corridor' });
    } else if (it.kind === 'crane') {
      const [x, z] = w(it.at);
      const a = ((it.yaw ?? 0) * Math.PI) / 180, fx = Math.sin(a), fz = -Math.cos(a); // map bearing -> world
      const jib = it.jib ?? 40, back = jib * 0.3;
      const outline = [[x - fx * back - fz * 2, z - fz * back + fx * 2], [x + fx * jib - fz * 2, z + fz * jib + fx * 2], [x + fx * jib + fz * 2, z + fz * jib - fx * 2], [x - fx * back + fz * 2, z - fz * back - fx * 2]];
      if (clear(outline)) out.parts.push({ it, kind: 'crane', x, z, fx, fz, outline });
      else out.dropped.push({ name: it.name, why: 'its jib reaches over the corridor' });
    } else if (it.kind === 'rock') {
      const rock = planRock(it, corridor);
      if (rock) out.parts.push(rock);
      else out.dropped.push({ name: it.name, why: 'its cliff reaches into the corridor' });
    } else if (it.kind === 'yachts' && land) {
      const n0 = out.yachts.length;
      planYachts(it, def, land, corridor, out);
      if (out.yachts.length === n0) out.dropped.push({ name: it.name, why: 'no berth found' });
    }
  }
  return out;
}

/**
 * A rock: the top ring is the outline as given; the foot of the cliff spreads out (a batter
 * of ~20% of its height) where the corridor leaves room, and stands straight where it doesn't.
 */
function planRock(it, corridor) {
  let top = it.pts.map(w);
  if (polyArea(top) < 0) top = top.reverse();
  const n = top.length, batter = it.batter ?? 10;
  const foot = top.map((a, k) => {
    const p = top[(k + n - 1) % n], q = top[(k + 1) % n];
    const [ax, az] = dir(p, a), [bx, bz] = dir(a, q);
    // outward normal of a CCW (x, z) outline: (dz, -dx)
    let nx = az + bz, nz = -(ax + bx);
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    for (const d of [batter, batter / 2, 0]) {
      const f = [a[0] + nx * d, a[1] + nz * d];
      if (!corridor.probe(f[0], f[1])) return f;
    }
    return null;
  });
  if (foot.some((f) => !f) || densify(top, 1).some(([x, z]) => corridor.probe(x, z))) return null;
  // (a foot point pulled in may still leave its edge crossing the corridor)
  if (densify(foot, 1).some(([x, z]) => corridor.probe(x, z))) return null;
  return { it, kind: 'rock', top, foot, outline: foot };
}

/**
 * Berths: along every pier outline edge and quay (coast) segment in the area, yachts moored
 * stern-to, side by side, wherever the whole hull lies on open water, clear of the corridor,
 * the piers and the other yachts.
 */
function planYachts(it, def, land, corridor, out) {
  const area = it.area.map(w);
  const rand = rng(it.seed ?? 1);
  const inArea = ([x, z]) => inPoly(area, x, z);
  const lines = (list) => (list ?? []).map((f) => {
    const pts = [];
    for (let k = 0; k + 1 < f.length; k += 2) pts.push([f[k], -f[k + 1]]);
    return pts;
  });
  // pontoons: the city's piers in the area (outlines, or lines given a 3 m deck), mostly over water
  const piers = [];
  for (const pts of lines(it.piers ?? def.city?.piers)) {
    let ring = pts;
    const closed = pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.5;
    if (closed) ring = pts.slice(0, -1);
    else {
      const [dx, dz] = dir(pts[0], pts[pts.length - 1]);
      ring = [...pts.map(([x, z]) => [x - dz * 1.5, z + dx * 1.5]), ...pts.reverse().map(([x, z]) => [x + dz * 1.5, z - dx * 1.5])];
    }
    if (polyArea(ring) < 0) ring.reverse();
    if (!densify(ring, 2).some(inArea)) continue;
    // cut back off the corridor where it reaches the quay by the track, as a building is
    for (let it2 = 0; it2 < 8 && ring.length >= 3; it2++) {
      let worst = null;
      for (const [x, z] of densify(ring, 1)) {
        const pr = corridor.probe(x, z);
        if (pr && (!worst || pr.pen > worst.pen)) worst = pr;
      }
      if (!worst) break;
      ring = clipHalf(ring, worst.ox, worst.oz, worst.nx, worst.nz, worst.lim + 0.15);
    }
    if (ring.length < 3 || polyArea(ring) < 6) continue;
    const samples = densify(ring, 2);
    const wet = samples.filter(([x, z]) => land.waterAt(x, z)?.w > 0.5).length;
    if (wet < samples.length * 0.5 || samples.some(([x, z]) => corridor.probe(x, z))) continue;
    const lv = samples.map(([x, z]) => land.waterAt(x, z)).find(Boolean)?.level ?? 0;
    piers.push({ pts: ring, level: lv });
  }
  out.pontoons.push(...piers);
  // (each pier's bounding box first: most samples are nowhere near most piers)
  const pierBoxes = piers.map((p) => ({ pts: p.pts, bb: bbox(p.pts) }));
  const nearPier = (x, z, gap) => pierBoxes.some(({ pts, bb }) => x > bb[0] - gap && x < bb[2] + gap && z > bb[1] - gap && z < bb[3] + gap
    && (inPoly(pts, x, z) || pts.some((a, k) => segDist(x, z, a, pts[(k + 1) % pts.length]) < gap)));
  // placed hulls, on a 1.5 m grid
  const occ = new Set(), CELL = 1.5, key = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  const edges = [];
  for (const p of piers) {
    for (let k = 0; k < p.pts.length; k++) edges.push({ a: p.pts[k], b: p.pts[(k + 1) % p.pts.length], len: it.pier ?? [14, 40] });
  }
  for (const pts of lines(def.city?.coast)) {
    for (let k = 0; k + 1 < pts.length; k++) if (inArea(pts[k]) && inArea(pts[k + 1])) edges.push({ a: pts[k], b: pts[k + 1], len: it.quay ?? [28, 70] });
  }
  for (const e of edges) {
    const [tx, tz, len] = dir(e.a, e.b);
    if (len < 10) continue;
    for (const side of [1, -1]) {
      const nx = -tz * side, nz = tx * side; // across, one side then the other
      // open water off this side?
      const mx = (e.a[0] + e.b[0]) / 2 + nx * 10, mz = (e.a[1] + e.b[1]) / 2 + nz * 10;
      if (!(land.waterAt(mx, mz)?.w > 0.5) || nearPier(mx, mz, 1)) continue;
      let t = 2 + rand() * 3;
      while (t < len - 3) {
        const L = e.len[0] + (e.len[1] - e.len[0]) * rand() ** 1.6;
        const B = 3.2 + 0.17 * L;
        const s = t + B / 2;
        if (s + B / 2 > len - 1) break;
        // the stern 1.2 m off the edge, or further out where the quay reaches past the mapped coast
        let off = 1.2;
        const sx = e.a[0] + tx * s, sz = e.a[1] + tz * s;
        while (off < 10 && ![-0.5, 0.5].every((u) => land.waterAt(sx + nx * off + tx * u * B, sz + nz * off + tz * u * B)?.w > 0.5)) off += 1;
        const x = sx + nx * off, z = sz + nz * off;
        const outline = [[x - tx * B / 2, z - tz * B / 2], [x + tx * B / 2, z + tz * B / 2], [x + tx * B / 2 + nx * L, z + tz * B / 2 + nz * L], [x - tx * B / 2 + nx * L, z - tz * B / 2 + nz * L]];
        const hull = densify(outline, 1);
        for (let v = 2; v < L; v += 2) hull.push([x + nx * v, z + nz * v]);
        // (the stern lies 1.2 m off its own pier)
        const ok = hull.every(([hx, hz]) => land.waterAt(hx, hz)?.w > 0.5 && !corridor.probe(hx, hz) && !occ.has(key(hx, hz))
          && ((hx - x) * nx + (hz - z) * nz < 0.5 || !nearPier(hx, hz, 0.8)));
        if (!ok) {
          t += 2.5;
          continue;
        }
        // its cells (every cell the hull covers, so the next one can't overlap it)
        for (let v = 0; v <= L; v += 0.75) for (let u = -B / 2; u <= B / 2; u += 0.75) occ.add(key(x + nx * v + tx * u, z + nz * v + tz * u));
        out.yachts.push({ x, z, fx: nx, fz: nz, L, B, level: land.waterAt(x + nx * L / 2, z + nz * L / 2).level, outline, seed: rand() });
        t += B + 1.2 + rand() * 2.5;
      }
    }
  }
}

// ---------------------------------------------------------------- materials

/** Stone, domes, caps, hulls, pontoons: vertex colours, uv = (roughness, metalness), a little grain. */
function plainMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const grain = mx_noise_float(positionWorld.mul(0.35)).mul(0.07).add(mx_noise_float(positionWorld.mul(2.3)).mul(0.03));
  m.colorNode = attribute('color', 'vec3').mul(float(1).add(grain));
  m.roughnessNode = uv().x;
  m.metalnessNode = uv().y;
  return m;
}

/** Real lamps (#148): dark by day, glowing at night. */
export function lampMaterial(hexCol) {
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = mix(color(hexCol).mul(0.25), color(hexCol).mul(float(2.2).add(glowU.mul(1.2))), nightU);
  m.userData.noFlood = m.userData.noTunnelShade = true;
  return m;
}

/** A lamp whose colour comes from the vertices, so strips and dim screens can share one mesh (#148, #338). */
export function lampVertexMaterial() {
  const m = new THREE.MeshBasicNodeMaterial(), c = attribute('color', 'vec3');
  m.colorNode = mix(c.mul(0.25), c.mul(float(2.2).add(glowU.mul(1.2))), nightU);
  m.userData.noFlood = m.userData.noTunnelShade = true;
  return m;
}

/** The LED sphere's skin (#148): its panels' own colours; dim by day, lit at night (held down, a 157 m emissive dome floods the bloom). */
function skinMaterial() {
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = attribute('color', 'vec3').mul(mix(float(0.12), float(SKIN_NIGHT).add(glowU.mul(0.15)), nightU));
  m.userData.noFlood = m.userData.noTunnelShade = true;
  return m;
}
const SKIN_NIGHT = 0.55;

/** Fountain plumes: soft white-blue water, see-through, fading towards the top (uv.y 0..1); lit at night (a fountain's own lights). */
function plumeMaterial() {
  const m = new THREE.MeshBasicNodeMaterial();
  m.transparent = true;
  m.depthWrite = false;
  m.colorNode = mix(color(0xe8f2fa).mul(0.85), color(0x8fc4ff).mul(float(1.0).add(glowU.mul(0.4))), nightU);
  m.opacityNode = float(0.4).mul(float(1).sub(uv().y.mul(0.55)));
  m.userData.noFlood = m.userData.noTunnelShade = true;
  return m;
}

// ---------------------------------------------------------------- geometry helpers

/** Plain-part writer: each vertex coloured, uv = (roughness, metalness). */
class Plain {
  constructor(B) {
    this.B = B;
  }

  quad(ps, n, col, rm = [0.75, 0]) {
    this.B.quad(ps.map((p) => [p, rm]), n, col);
  }

  tri(a, b, c, n, col, rm = [0.75, 0]) {
    const B = this.B, i = B.v(a, n, rm, col), j = B.v(b, n, rm, col), k = B.v(c, n, rm, col);
    B.tri(i, j, k, n);
  }

  /** Box centred on (x, z), standing on y, `len` along (tx, tz), `dep` across. */
  box(x, y, z, tx, tz, len, h, dep, col, rm) {
    const nx = -tz, nz = tx;
    const c = (a, b, yy) => [x + tx * a + nx * b, yy, z + tz * a + nz * b];
    const L = len / 2, D = dep / 2;
    this.quad([c(-L, D, y), c(L, D, y), c(L, D, y + h), c(-L, D, y + h)], [nx, 0, nz], col, rm);
    this.quad([c(L, -D, y), c(-L, -D, y), c(-L, -D, y + h), c(L, -D, y + h)], [-nx, 0, -nz], col, rm);
    this.quad([c(L, D, y), c(L, -D, y), c(L, -D, y + h), c(L, D, y + h)], [tx, 0, tz], col, rm);
    this.quad([c(-L, -D, y), c(-L, D, y), c(-L, D, y + h), c(-L, -D, y + h)], [-tx, 0, -tz], col, rm);
    this.quad([c(-L, -D, y + h), c(L, -D, y + h), c(L, D, y + h), c(-L, D, y + h)], [0, 1, 0], col, rm);
  }

  /** A square bar of half-thickness r between two points. */
  bar(a, b, r, col, rm = [0.45, 0.6]) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz) || 1;
    const d = [dx / l, dy / l, dz / l];
    // u: horizontal and across (or x when the bar is vertical), v: across both
    let u = [-d[2], 0, d[0]];
    const ul = Math.hypot(u[0], u[2]);
    u = ul < 1e-3 ? [1, 0, 0] : [u[0] / ul, 0, u[2] / ul];
    const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    const c = (p, su, sv) => [p[0] + (u[0] * su + v[0] * sv) * r, p[1] + (u[1] * su + v[1] * sv) * r, p[2] + (u[2] * su + v[2] * sv) * r];
    const sides = [[1, 1, 1, -1, u], [1, -1, -1, -1, v], [-1, -1, -1, 1, u.map((q) => -q)], [-1, 1, 1, 1, v.map((q) => -q)]];
    for (const [su0, sv0, su1, sv1, n] of sides) {
      this.quad([c(a, su0, sv0), c(b, su0, sv0), c(b, su1, sv1), c(a, su1, sv1)], n, col, rm);
    }
  }

  /** Solid of revolution about (x, z): profile [[radius, y], ...] bottom to top, S sides from angle `phase`. */
  lathe(x, z, profile, S, col, rm, phase = 0) {
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0] = profile[k], [r1, y1] = profile[k + 1];
      const slope = Math.atan2(r0 - r1, y1 - y0); // outward tilt of the normal
      for (let s = 0; s < S; s++) {
        const a0 = phase + (s / S) * Math.PI * 2, a1 = phase + ((s + 1) / S) * Math.PI * 2, am = (a0 + a1) / 2;
        const p = (a, r, y) => [x + Math.cos(a) * r, y, z + Math.sin(a) * r];
        const n = [Math.cos(am) * Math.cos(slope), Math.sin(slope), Math.sin(am) * Math.cos(slope)];
        if (r1 < 0.01) this.tri(p(a0, r0, y0), p(a1, r0, y0), p(am, 0, y1), n, col, rm);
        else this.quad([p(a0, r0, y0), p(a1, r0, y0), p(a1, r1, y1), p(a0, r1, y1)], n, col, rm);
      }
    }
  }
}

/** Windowed walls (the city's facade layout): a prism over `ring` (world xz, CCW) from y0 to y1. */
function facadePrism(B, ring, y0, y1, col, seed, bay = 3, kind = 0) {
  const fac = [kind, seed, y1 - y0];
  let u = 0;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], c = ring[(k + 1) % ring.length];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len < 0.05) continue;
    const nb = len < 1.6 ? 0 : Math.max(1, Math.round(len / bay));
    const n = [(c[1] - a[1]) / len, 0, -(c[0] - a[0]) / len];
    const u0 = nb ? u : u + 0.5, u1 = nb ? u + nb : u + 0.5;
    B.quad([[[a[0], y0, a[1]], [u0, 0]], [[c[0], y0, c[1]], [u1, 0]], [[c[0], y1, c[1]], [u1, y1 - y0]], [[a[0], y1, a[1]], [u0, y1 - y0]]], n, col, fac);
    u += nb;
  }
}

/** A flat polygon (world xz ring, CCW) at y, facing up (or down). */
function cap(pl, ring, y, col, rm, down = false) {
  const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), []);
  const n = [0, down ? -1 : 1, 0];
  for (const [a, b, c] of tris) pl.tri([ring[a][0], y, ring[a][1]], [ring[b][0], y, ring[b][1]], [ring[c][0], y, ring[c][1]], n, col, rm);
}

/** Merlons along a ring (world xz) at y: 1.1 m blocks every 2.4 m on its outer edge. */
function merlons(pl, ring, y, col) {
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], c = ring[(k + 1) % ring.length];
    const [tx, tz, len] = dir(a, c);
    const nx = tz, nz = -tx; // outward
    for (let d = 1.2; d + 0.6 < len; d += 2.4) pl.box(a[0] + tx * d - nx * 0.35, y, a[1] + tz * d - nz * 0.35, tx, tz, 1.2, 1.1, 0.7, col);
  }
}

// ---------------------------------------------------------------- the builders

/**
 * A tower: windowed body from the ground to h above its base, then its cap. A square tower's
 * caps are four-sided (a pavilion dome, a pyramid), a round one's round.
 */
function buildTower(F, pl, p, y0, base, low) {
  const it = p.it, col = hex(it.color ?? 0xe9dcc0), capCol = hex(it.capColor ?? 0x5f9b84);
  const top = base + it.h, R = it.r ?? it.w / 2, capH = it.capH ?? R * 1.2;
  // counter-clockwise in (x, z) maths terms, as the facade wants
  const square = (r) => [[p.x - r, p.z - r], [p.x + r, p.z - r], [p.x + r, p.z + r], [p.x - r, p.z + r]];
  facadePrism(F, it.r ? circle(p.x, p.z, R, 16) : square(R), y0, top, col, nameSeed(it.name), 2.6);
  const lathe = (profile, colr, rm) => (it.r ? pl.lathe(p.x, p.z, profile, 16, colr, rm)
    : pl.lathe(p.x, p.z, profile.map(([r, y]) => [r * Math.SQRT2, y]), 4, colr, rm, Math.PI / 4));
  if (it.cap === 'crenel') {
    // a corbelled parapet a little proud of the walls, with merlons
    lathe([[R, top], [R + 0.5, top + 0.6], [R + 0.5, top + 1.2], [0, top + 1.2]], col, [0.85, 0]);
    if (!low) merlons(pl, it.r ? circle(p.x, p.z, R + 0.5, 16) : square(R + 0.5), top + 1.2, col);
  } else if (it.cap === 'pyramid') {
    lathe([[R + 0.3, top], [0, top + capH]], capCol, [0.6, 0.2]);
  } else {
    // a dome: a cornice, the cupola and a finial
    lathe([[R + 0.4, top], [R + 0.4, top + 0.5], [R * 0.95, top + 0.5]], col, [0.85, 0]);
    const prof = [];
    for (let k = 0; k <= 6; k++) {
      const a = (k / 6) * (Math.PI / 2);
      prof.push([k === 6 ? 0 : R * 0.95 * Math.cos(a), top + 0.5 + capH * Math.sin(a)]);
    }
    lathe(prof, capCol, [0.45, 0.35]);
    pl.lathe(p.x, p.z, [[0.35, top + 0.4 + capH], [0.12, top + 0.5 + capH + 2.2], [0, top + 0.5 + capH + 2.4]], 6, capCol, [0.4, 0.5]);
  }
}

const STYLE_KIND = { masonry: 0, glass: 1, frame: 2, bronze: 3 }; // (bronze: tinted glass, lighter and less mirror-like)

/** A block or a link: a windowed prism over its outline, a flat roof and (a link, off the ground) a soffit. */
function buildBlock(F, pl, p, base, groundY) {
  const it = p.it, col = hex(it.color ?? 0xcfd6da), roof = hex(it.roofColor ?? 0x8f8a82);
  const kind = STYLE_KIND[it.style ?? 'glass'] ?? 1, top = base + it.h;
  const y0 = it.kind === 'link' ? p.under : Math.min(base, groundY) - 1.2;
  if (it.solid) solidPrism(pl, p.ring, y0, top, col);
  else facadePrism(F, p.ring, y0, top, col, nameSeed(it.name), it.bay ?? (kind === 1 || kind === 3 ? 1.6 : 3.2), kind);
  cap(pl, p.ring, top, roof, [0.85, 0]);
  if (it.kind === 'link') for (const r of [p.ring, [...p.ring].reverse()]) cap(pl, r, y0, hex(0xb4afa6), [0.9, 0], true); // (both windings: whichever faces down shows)
}

/**
 * A loft (the `loft` kind): its outline shrinking towards its centroid as it rises (and leaning), in `rings` stages (half as
 * many on Low), windowed walls on sloped quads (one bay count per edge, from the foot, so the windows stay in line), a flat roof.
 */
function buildLoft(F, pl, p, base, groundY, low) {
  const it = p.it, col = hex(it.color ?? 0xcfd6da), roof = hex(it.roofColor ?? 0x8f8a82);
  const kind = STYLE_KIND[it.style ?? 'glass'] ?? 1, bay = it.bay ?? (kind === 1 || kind === 3 ? 1.6 : 3.2);
  const y0 = Math.min(base, groundY) - 1.2, top = base + it.h, S = Math.max(2, low ? Math.round((it.rings ?? 8) / 2) : it.rings ?? 8);
  const tip = it.tip ?? 0.2, curve = it.curve ?? 1.5, [lx, ly] = it.lean ?? [0, 0], seed = nameSeed(it.name);
  const rings = [], ys = [];
  for (let i = 0; i <= S; i++) {
    const t = i / S, f = 1 - (1 - tip) * Math.pow(t, curve), sx = lx * t * t, sz = -ly * t * t;
    rings.push(p.ring.map(([x, z]) => [p.x + (x - p.x) * f + sx, p.z + (z - p.z) * f + sz]));
    ys.push(y0 + (top - y0) * t);
  }
  const fac = [kind, seed, top - y0];
  let u = 0;
  for (let k = 0; k < p.ring.length; k++) {
    const k2 = (k + 1) % p.ring.length, a = p.ring[k], c = p.ring[k2], len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len < 0.05) continue;
    const nb = len < 1.6 ? 0 : Math.max(1, Math.round(len / bay)), u0 = nb ? u : u + 0.5, u1 = nb ? u + nb : u + 0.5;
    for (let i = 0; i < S; i++) {
      const A = [rings[i][k][0], ys[i], rings[i][k][1]], C = [rings[i][k2][0], ys[i], rings[i][k2][1]];
      const A2 = [rings[i + 1][k][0], ys[i + 1], rings[i + 1][k][1]], C2 = [rings[i + 1][k2][0], ys[i + 1], rings[i + 1][k2][1]];
      const e = [C[0] - A[0], 0, C[2] - A[2]], up = [A2[0] - A[0], A2[1] - A[1], A2[2] - A[2]];
      let n = [up[1] * e[2] - up[2] * e[1], up[2] * e[0] - up[0] * e[2], up[0] * e[1] - up[1] * e[0]];
      const l = Math.hypot(...n) || 1; n = n.map((v) => v / l);
      if (it.solid) pl.quad([A, C, C2, A2], n, col, [0.92, 0]);
      else F.quad([[A, [u0, ys[i] - y0]], [C, [u1, ys[i] - y0]], [C2, [u1, ys[i + 1] - y0]], [A2, [u0, ys[i + 1] - y0]]], n, col, fac);
    }
    u += nb;
  }
  cap(pl, rings[S], top, roof, [0.85, 0]);
  // a few narrow slits in a solid wall: dark slots set a hair proud of it, on every few edges at two heights
  if (it.solid && it.slits && !low) {
    const dark = hex(0x2a2620);
    for (let k = 0; k < p.ring.length; k += Math.max(1, Math.round(p.ring.length / it.slits))) {
      const k2 = (k + 1) % p.ring.length;
      for (const t of [0.35, 0.7]) {
        const i = Math.round(t * S), tt = i / S, f = 1 - (1 - tip) * Math.pow(tt, curve);
        const a = rings[i][k], c = rings[i][k2], len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (len < 1.2) continue;
        const tx = (c[0] - a[0]) / len, tz = (c[1] - a[1]) / len, nx = tz, nz = -tx;
        pl.box((a[0] + c[0]) / 2 + nx * 0.08, ys[i], (a[1] + c[1]) / 2 + nz * 0.08, tx, tz, 0.3, 1.7, 0.16, dark, [0.95, 0]);
      }
    }
  }
}

/** The walls of a solid block: plain quads over its outline (no windows). */
function solidPrism(pl, ring, y0, y1, col) {
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], c = ring[(k + 1) % ring.length], len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len < 0.05) continue;
    pl.quad([[a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], y1, c[1]], [a[0], y1, a[1]]], [(c[1] - a[1]) / len, 0, -(c[0] - a[0]) / len], col, [0.92, 0]);
  }
}

/**
 * A block's steel diagrid (High only): a diamond lattice of bars round the top `rows` bays of its walls, 0.6 m proud of them,
 * its upper edge waving up to `crown` m above the roof, with an LED at each top node (lit at night: #148). `ring` is the
 * outline pushed out 0.6 m (planLandmarks); `top` the roof's height.
 */
function buildShell(pl, leds, ring, top, cfg) {
  const rows = cfg.rows ?? 2, bay = cfg.bay ?? 8, crown = cfg.crown ?? 5, rowH = cfg.rowH ?? 4.5, r = 0.16;
  // nodes every `bay` m of the outline, evenly, round the loop
  const edges = ring.map((a, k) => ({ a, b: ring[(k + 1) % ring.length], len: dir(a, ring[(k + 1) % ring.length])[2] }));
  const total = edges.reduce((sum, e) => sum + e.len, 0), N = Math.max(6, Math.round(total / bay));
  const at = (d) => {
    let t = ((d % total) + total) % total;
    for (const e of edges) {
      if (t <= e.len) return [e.a[0] + ((e.b[0] - e.a[0]) * t) / (e.len || 1), e.a[1] + ((e.b[1] - e.a[1]) * t) / (e.len || 1)];
      t -= e.len;
    }
    return edges[0].a;
  };
  const steel = hex(0xb7bcc2), yb = top - rows * rowH;
  const node = [];
  for (let k = 0; k < N; k++) {
    const [x, z] = at((k / N) * total), wave = 0.5 + 0.5 * Math.sin((k / N) * Math.PI * 2 * 3);
    node.push(Array.from({ length: rows + 1 }, (_, j) => [x, yb + j * rowH + (j / rows) ** 2 * crown * wave, z]));
  }
  for (let k = 0; k < N; k++) {
    const A = node[k], B = node[(k + 1) % N];
    for (let j = 0; j < rows; j++) {
      pl.bar(A[j], B[j + 1], r, steel);
      pl.bar(B[j], A[j + 1], r, steel);
    }
    pl.bar(A[0], B[0], r * 1.3, steel);
    pl.bar(A[rows], B[rows], r * 1.3, steel);
    const [x, y, z] = A[rows];
    leds.box(x, y - 0.25, z, 1, 0, 0.5, 0.5, 0.5, [1, 1, 1]);
  }
}

function wheelDims(it) {
  const R = it.r, tube = Math.max(0.14, R * 0.012), half = Math.max(0.7, R * 0.03), cb = Math.max(1.4, R * 0.075);
  return { R, tube, half, cb, foot: R * 0.5, led: Math.max(0.5, R * 0.012) };
}

/** How far a wheel reaches: along its plane (the rim and its cabins, the feet of the legs) and across it (the legs, the cabins). */
function wheelReach(it) {
  const { R, tube, half, cb, foot } = wheelDims(it);
  return { L: Math.max(R + cb, foot + tube * 1.6) + 0.5, D: Math.max(half * 2.2 + tube * 1.6, half + 0.7) + 0.5 };
}

/**
 * A Ferris wheel (the `wheel` kind): two steel rim rings 1.4 m apart, spokes to each cabin, the cabins hanging upright, a hub, an
 * A-frame to the ground and LEDs along the rim (a real light source at night: #148). Low (`low`): a rim of 16 segments, spokes to every
 * other cabin and no LEDs.
 */
function buildWheel(pl, leds, p, base, low) {
  const it = p.it, { R, tube, half, cb, foot, led } = wheelDims(it), hubY = base + (it.hub ?? R + 3), cabins = it.cabins ?? 20, M = low ? 16 : Math.max(24, cabins * 2);
  const steel = hex(it.color ?? 0xdfe3e6), cabCol = hex(it.cabinColor ?? 0xc9d3d9);
  const { ux, uz } = p, nx = -uz, nz = ux;
  const at = (a, rr, side) => [p.x + ux * Math.cos(a) * rr + nx * half * side, hubY + Math.sin(a) * rr, p.z + uz * Math.cos(a) * rr + nz * half * side];
  for (const side of [-1, 1]) {
    for (let k = 0; k < M; k++) pl.bar(at((k / M) * Math.PI * 2, R, side), at(((k + 1) / M) * Math.PI * 2, R, side), tube * 1.2, steel);
    for (let k = 0; k < cabins; k += low ? 2 : 1) pl.bar(at(0, 0, side), at((k / cabins) * Math.PI * 2, R, side), tube * 0.7, steel);
  }
  for (let k = 0; k < M; k += 4) pl.bar(at((k / M) * Math.PI * 2, R, -1), at((k / M) * Math.PI * 2, R, 1), tube * 0.7, steel); // (cross ties)
  for (let k = 0; k < cabins; k++) {
    const a = (k / cabins) * Math.PI * 2, [cx, cy, cz] = at(a, R, 0);
    pl.box(cx, cy - cb * 1.5, cz, ux, uz, cb * 1.3, cb, half * 2 + 1.4, cabCol, [0.3, 0.2]);
    // (lit at night, in the LED material: a band round the capsule, so a wheel too far off for its rim LEDs to show still reads)
    if (!low) leds.box(cx, cy - cb * 1.3, cz, ux, uz, cb * 1.34, cb * 0.5, half * 2 + 1.44, [1, 1, 1]);
  }
  pl.box(p.x, hubY - 1.2, p.z, ux, uz, 2.4, 2.4, half * 2 + 2.4, steel, [0.5, 0.5]);
  // the A-frame: two legs a side from the axle to the ground, splayed along the plane
  for (const side of [-1, 1]) for (const f of [-1, 1]) pl.bar([p.x + nx * half * side * 1.2, hubY, p.z + nz * half * side * 1.2], [p.x + ux * foot * f + nx * half * side * 2.2, base, p.z + uz * foot * f + nz * half * side * 2.2], tube * 1.6, steel);
  if (!low) {
    for (let k = 0; k < M; k += 2) {
      const [x, y, z] = at((k / M) * Math.PI * 2, R, 0);
      leds.box(x, y - led / 2, z, 1, 0, led, led, led, [1, 1, 1]);
    }
  }
}

/**
 * The LED sphere (the `sphere` kind): a sphere of radius d/2 whose lowest part is cut off by the ground (it stands h tall),
 * in panels (rings x segments) coloured by an abstract sweep of hue across and up it, with a darker band every third ring.
 */
function buildSphere(B, p, base, low) {
  const it = p.it, R = it.d / 2, cy = it.h - R, S = low ? 16 : 32, N = low ? 7 : 14;
  const a0 = cy > 0 ? -Math.asin(Math.min(1, cy / R)) : -Math.PI / 2; // (lowest ring: where the ground cuts it)
  const pt = (lon, lat) => [p.x + Math.cos(lon) * Math.cos(lat) * R, base + cy + Math.sin(lat) * R, p.z + Math.sin(lon) * Math.cos(lat) * R];
  for (let r = 0; r < N; r++) {
    const l0 = a0 + ((Math.PI / 2 - a0) * r) / N, l1 = a0 + ((Math.PI / 2 - a0) * (r + 1)) / N;
    for (let k = 0; k < S; k++) {
      const o0 = (k / S) * Math.PI * 2, o1 = ((k + 1) / S) * Math.PI * 2, om = (o0 + o1) / 2, lm = (l0 + l1) / 2;
      const t = om / (Math.PI * 2) + lm * 0.35, band = r % 3 === 1 ? 0.55 : 1;
      const col = [0, 1 / 3, 2 / 3].map((q) => (0.5 + 0.5 * Math.cos(Math.PI * 2 * (t + q))) * band);
      const n = [Math.cos(om) * Math.cos(lm), Math.sin(lm), Math.sin(om) * Math.cos(lm)];
      const c = [pt(o0, l0), pt(o1, l0), pt(o1, l1), pt(o0, l1)];
      if (r === N - 1) B.tri(B.v(c[0], n, [1, 0], col), B.v(c[1], n, [1, 0], col), B.v(pt(0, Math.PI / 2), n, [1, 0], col), n);
      else B.quad(c.map((q) => [q, [1, 0]]), n, col);
    }
  }
}

/**
 * The lattice tower (the `lattice` kind): four legs on a square `w` across at the ground, curving in to `top` across at `h`
 * (the profile of a wrought-iron tower), cross-braced every ~11 m, with its decks; High adds diagonal bracing and an arch
 * between the legs at the foot.
 */
function buildLattice(pl, leds, p, base, low) {
  const it = p.it, H = it.h, W = it.w / 2, T = (it.top ?? 3) / 2, color = hex(it.color ?? 0x8a8478);
  const { ux, uz } = p, nx = -uz, nz = ux, K = 3.2;
  const half = (y) => T + (W - T) * Math.pow(1 - y / H, K);
  const corner = (y, i) => [p.x + ux * half(y) * (i & 1 ? 1 : -1) - nx * half(y) * (i & 2 ? 1 : -1), base + y, p.z + uz * half(y) * (i & 1 ? 1 : -1) - nz * half(y) * (i & 2 ? 1 : -1)];
  const N = Math.round(H / 11), ys = Array.from({ length: N + 1 }, (_, k) => (k / N) * H);
  const leg = Math.max(0.5, H * 0.006);
  for (let k = 0; k < N; k++) {
    for (let i = 0; i < 4; i++) pl.bar(corner(ys[k], i), corner(ys[k + 1], i), leg * (1.6 - k / N), color);
    for (const [i, j] of [[0, 1], [1, 3], [3, 2], [2, 0]]) {
      pl.bar(corner(ys[k + 1], i), corner(ys[k + 1], j), leg * 0.5, color);
      if (!low) { pl.bar(corner(ys[k], i), corner(ys[k + 1], j), leg * 0.3, color); pl.bar(corner(ys[k], j), corner(ys[k + 1], i), leg * 0.3, color); }
    }
  }
  if (!low) {
    // the arches at the foot, one on each face: a half ellipse between two legs
    for (const [i, j] of [[0, 1], [1, 3], [3, 2], [2, 0]]) {
      const A = corner(0, i), B = corner(0, j), M = 10;
      for (let k = 0; k < M; k++) {
        const pt = (u) => [A[0] + (B[0] - A[0]) * u, A[1] + Math.sin(u * Math.PI) * H * 0.18, A[2] + (B[2] - A[2]) * u];
        pl.bar(pt(0.12 + (k / M) * 0.76), pt(0.12 + ((k + 1) / M) * 0.76), leg * 0.6, color);
      }
    }
  }
  // the decks: a slab a leg-width wider than the tower there, a lit band round its edge
  for (const [y, hh] of it.decks ?? []) {
    const e = half(y) * 2 + 3.5;
    pl.box(p.x, base + y - 1.2, p.z, ux, uz, e, 2.4, e, color, [0.6, 0.3]);
    if (!low) {
      for (const s of [-1, 1]) {
        leds.box(p.x + nx * s * (e / 2 + 0.05), base + y - 0.5, p.z + nz * s * (e / 2 + 0.05), ux, uz, e, 0.6, 0.2, [1, 1, 1]);
        leds.box(p.x + ux * s * (e / 2 + 0.05), base + y - 0.5, p.z + uz * s * (e / 2 + 0.05), ux, uz, 0.2, 0.6, e, [1, 1, 1]);
      }
    }
  }
  pl.bar([p.x, base + H - 1, p.z], [p.x, base + H + H * 0.06, p.z], leg * 0.5, color); // the mast
}

/** The fountain jets (the `jets` kind): each an arc (or a straight plume) of thin bars, thinning and fading as it rises. */
function buildJets(B, p, field) {
  const pl = new Plain(B), col = [1, 1, 1];
  for (const j of p.jets) {
    const y0 = field.sample(j.x, j.z).y, lean = Math.hypot(j.dx, j.dz), S = lean < 0.5 ? 3 : 6;
    const at = (t) => [j.x + j.dx * t, y0 + (lean < 0.5 ? j.h * t : j.h * 4 * t * (1 - t)), j.z + j.dz * t];
    for (let k = 0; k < S; k++) {
      const t0 = k / S, t1 = (k + 1) / S;
      pl.bar(at(t0), at(t1), 1.0 - 0.55 * t0, col, [0, Math.min(1, (at(t0)[1] - y0) / j.h)]);
    }
  }
}

/** The spire (the `spire` kind): a lathe over its profile (16 sides; Low: its `low` profile, 8 sides), a red lamp on top. */
function buildSpire(B, lamps, p, base, low) {
  const it = p.it, prof = (low && it.low ? it.low : it.profile).map(([r, y]) => [r, base + y]), col = hex(it.color ?? 0xb9b4aa);
  new Plain(B).lathe(p.x, p.z, prof, low ? 8 : 16, col, [0.7, 0.1]);
  const top = prof[prof.length - 1][1];
  new Plain(lamps).box(p.x, top - 2, p.z, 1, 0, 4.5, 4.5, 4.5, [1, 0, 0]); // (big enough for bloom to catch from kilometres off)
  if (it.veil && !low) buildVeil(new Plain(B), p, it.veil, base);
}

/** A spire's veil (a `veil` on the item; High only): `n` thin tubes from the deck rim (radius `rim`, `y` above the base) down to a ground ring of radius `ring`, curving out, each
 *  `seg` struts, twisting `twist` rad round on the way. `t` m thick. */
function buildVeil(pl, p, v, base) {
  const col = hex(v.color ?? 0xb02a2a), n = v.n ?? 18, seg = v.seg ?? 5;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    let prev = null;
    for (let k = 0; k <= seg; k++) {
      const s = k / seg, rad = v.rim + (v.ring - v.rim) * s ** (v.curve ?? 2), a = a0 + (v.twist ?? 0) * s;
      const pt = [p.x + rad * Math.cos(a), base + v.y * (1 - s), p.z + rad * Math.sin(a)];
      if (prev) strut(pl, prev, pt, v.t ?? 0.5, col);
      prev = pt;
    }
  }
}

/** A thin prism from a to b (world xyz), `t` m square, its four long sides only. */
function strut(pl, a, b, t, col) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz) || 1, d = [dx / l, dy / l, dz / l];
  const cross = (m, n) => [m[1] * n[2] - m[2] * n[1], m[2] * n[0] - m[0] * n[2], m[0] * n[1] - m[1] * n[0]];
  const unit = (m) => { const q = Math.hypot(...m) || 1; return m.map((c) => c / q); };
  const u = unit(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), v = unit(cross(d, u)), h = t / 2;
  const ring = [[1, 1], [-1, 1], [-1, -1], [1, -1]]; // corners round the axis, anticlockwise seen from a looking at b
  const at = (o, [s1, s2]) => [o[0] + (u[0] * s1 + v[0] * s2) * h, o[1] + (u[1] * s1 + v[1] * s2) * h, o[2] + (u[2] * s1 + v[2] * s2) * h];
  for (let k = 0; k < 4; k++) {
    const c = ring[k], e = ring[(k + 1) % 4], n = unit([0, 1, 2].map((q) => u[q] * (c[0] + e[0]) + v[q] * (c[1] + e[1])));
    pl.quad([at(a, c), at(b, c), at(b, e), at(a, e)], n, col);
  }
}

/**
 * The geodesic dome (the `geodesic` kind): an icosahedron with every face cut into 9 (frequency 3), projected on the sphere: its edges
 * as thin struts above the base, see-through. Low: a plain half-ball lathe instead.
 */
function buildGeodesic(pl, p, base, low) {
  const it = p.it, r = it.r, cy = it.cy ?? r * 0.63, col = hex(it.color ?? 0xdfe3e6), cyw = base + cy;
  if (low) {
    const prof = [];
    for (let k = 0; k <= 6; k++) { const y = (k / 6) * (cy + r); const rr = Math.sqrt(Math.max(0, r * r - (y - cy) ** 2)); prof.push([Math.max(rr, 1.5), base + y]); }
    pl.lathe(p.x, p.z, prof, 8, col, [0.5, 0.1]);
    return;
  }
  const g = (1 + Math.sqrt(5)) / 2, V = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const nrm = (v) => { const l = Math.hypot(...v); return v.map((c) => c / l); };
  const key = (v) => v.map((c) => Math.round(c * 1e4)).join(',');
  const verts = new Map(), edges = new Map();
  const N = 3;
  for (const [ia, ib, ic] of F) {
    const A = V[ia], B = V[ib], C = V[ic], idx = (i, j) => {
      const q = nrm([0, 1, 2].map((c) => A[c] + ((B[c] - A[c]) * i) / N + ((C[c] - A[c]) * j) / N));
      const k = key(q); if (!verts.has(k)) verts.set(k, q); return k;
    };
    for (let i = 0; i <= N; i++) for (let j = 0; i + j <= N; j++) {
      const a = idx(i, j);
      for (const [di, dj] of [[1, 0], [0, 1], [-1, 1]]) {
        if (i + di < 0 || j + dj < 0 || i + di + j + dj > N) continue;
        const b = idx(i + di, j + dj), ek = a < b ? a + '|' + b : b + '|' + a;
        if (!edges.has(ek)) edges.set(ek, [a, b]);
      }
    }
  }
  const world = (q) => [p.x + q[0] * r, cyw + q[1] * r, p.z + q[2] * r];
  for (const [a, b] of edges.values()) {
    const A = world(verts.get(a)), B = world(verts.get(b));
    if (A[1] < base + 0.3 || B[1] < base + 0.3) continue;
    strut(pl, A, B, 0.5, col);
  }
}

/**
 * The truss bridge (the `truss` kind). The deck's height follows the water: `clear` m over it (its level) where the line is over water, down to
 * the ground (+3 m) at `grade` over land, never under the ground. Slab 1.4 m thick, piers where it stands over 6 m up, and (High) Warren
 * truss walls on both sides over the water and 30 m past it.
 */
function buildTruss(pl, p, field, land, low, P) {
  const it = p.it, W = it.w ?? 23.1, clear = it.clear ?? 36.6, grade = it.grade ?? 0.05, col = hex(it.color ?? 0x7d8a8d), STEP = 6, T = 1.4;
  const dense = [];
  for (let k = 0; k + 1 < p.line.length; k++) {
    const a = p.line[k], b = p.line[k + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP));
    for (let m = 0; m < n; m++) dense.push([a[0] + ((b[0] - a[0]) * m) / n, a[1] + ((b[1] - a[1]) * m) / n]);
  }
  dense.push(p.line[p.line.length - 1]);
  const n = dense.length, g = [], wet = [], target = [];
  // Over water: inside the generated land's range (RANGE m of the lap) the land's own water says; beyond it `over` (metres along the line
  // that are over water, from the source named in the item) and `level` (the water / ground level out there).
  const RANGE = 880;
  let acc = 0;
  dense.forEach(([x, z], i) => {
    if (i) acc += Math.hypot(x - dense[i - 1][0], z - dense[i - 1][1]);
    const inRange = !it.over || Math.abs(P.query(x, z).lateral) < RANGE;
    const wt = inRange ? land?.waterAt(x, z) : null;
    const isWet = inRange ? wt?.w > 0.5 : it.over.some(([a, b]) => acc >= a && acc <= b);
    const gy = inRange ? field.sample(x, z).y : it.level ?? 0;
    g.push(isWet ? (wt?.level ?? it.level ?? gy) : gy); wet.push(isWet);
    target.push(isWet ? g[i] + clear : gy + 1.4);
  });
  // the clearance is the navigable span's: the middle of each wet run; its ends are lower (EDGE m over the water)
  const EDGE = it.edge ?? 12;
  for (let i = 0; i < n;) {
    if (!wet[i]) { i++; continue; }
    let j = i;
    while (j + 1 < n && wet[j + 1]) j++;
    for (let k = i; k <= j; k++) target[k] = g[k] + EDGE + (clear - EDGE) * Math.sin((Math.PI * (k - i + 0.5)) / (j - i + 1)) ** 2;
    i = j + 1;
  }
  const h = target.map((_, i) => {
    let best = -Infinity;
    for (let j = 0; j < n; j++) best = Math.max(best, target[j] - grade * Math.abs(i - j) * STEP);
    return Math.max(best, g[i] + 1.4);
  });
  const frame = dense.map(([x, z], i) => {
    const a = dense[Math.max(0, i - 1)], b = dense[Math.min(n - 1, i + 1)], [tx, tz] = dir(a, b);
    return { x, z, tx, tz, nx: -tz, nz: tx };
  });
  const edge = (i, s, y) => [frame[i].x + frame[i].nx * s * (W / 2), y, frame[i].z + frame[i].nz * s * (W / 2)];
  for (let i = 0; i + 1 < n; i++) {
    const [a, b] = [frame[i], frame[i + 1]];
    const nup = [0, 1, 0], nd = [0, -1, 0];
    pl.quad([edge(i, -1, h[i]), edge(i + 1, -1, h[i + 1]), edge(i + 1, 1, h[i + 1]), edge(i, 1, h[i])], nup, col);
    pl.quad([edge(i, 1, h[i] - T), edge(i, -1, h[i] - T), edge(i + 1, -1, h[i + 1] - T), edge(i + 1, 1, h[i + 1] - T)], nd, col);
    pl.quad([edge(i, 1, h[i] - T), edge(i + 1, 1, h[i + 1] - T), edge(i + 1, 1, h[i + 1]), edge(i, 1, h[i])], [a.nx, 0, a.nz], col);
    pl.quad([edge(i + 1, -1, h[i + 1] - T), edge(i, -1, h[i] - T), edge(i, -1, h[i]), edge(i + 1, -1, h[i + 1])], [-a.nx, 0, -a.nz], col);
  }
  // piers: a column every `pier` m where the deck stands high
  const every = Math.max(2, Math.round((it.pier ?? 60) / STEP));
  for (let i = every; i < n - 1; i += every) {
    const bottom = Math.min(g[i], field.sample(frame[i].x, frame[i].z).y) - 3;
    if (h[i] - T - bottom < 6) continue;
    pl.box(frame[i].x, bottom, frame[i].z, frame[i].tx, frame[i].tz, 6, h[i] - T - bottom, W * 0.5, col, [0.8, 0]);
  }
  if (low) return;
  // truss walls over the water (and 30 m past it)
  const near = Math.round(30 / STEP), on = wet.map((_, i) => wet.slice(Math.max(0, i - near), i + near + 1).some(Boolean));
  const peak = it.peak ?? 40, TS = 1.0;
  for (let i = 0; i < n;) {
    if (!on[i]) { i++; continue; }
    let j = i;
    while (j + 1 < n && on[j + 1]) j++;
    const len = j - i;
    if (len >= 4) {
      for (let k = i; k + 2 <= j; k += 2) {
        for (const sd of [-1, 1]) {
          const u0 = (k - i) / len, u1 = (k + 2 - i) / len, ht = (u) => 7 + (peak - 7) * Math.sin(Math.PI * u) ** 2;
          const b0 = edge(k, sd, h[k]), b1 = edge(k + 2, sd, h[k + 2]);
          const t0 = [b0[0], b0[1] + ht(u0), b0[2]], t1 = [b1[0], b1[1] + ht(u1), b1[2]];
          strut(pl, b0, b1, TS, col); strut(pl, t0, t1, TS, col); strut(pl, b0, t0, TS, col);
          if ((k - i) / 2 % 2 === 0) strut(pl, b0, t1, TS * 0.8, col); else strut(pl, t0, b1, TS * 0.8, col);
        }
      }
    }
    i = j + 1;
  }
}

/** A dome on a drum, a lantern on top. */
function buildDome(F, pl, p, base) {
  const it = p.it, col = hex(it.color ?? 0xe9dcc0), capCol = hex(it.capColor ?? 0x5f9b84);
  const [d0, d1] = it.drum ?? [it.h * 0.55, it.h * 0.7];
  const R = it.r, y0 = base + d0, y1 = base + d1, top = base + it.h;
  facadePrism(F, circle(p.x, p.z, R, 16), y0, y1, col, nameSeed(it.name), 2.4);
  pl.lathe(p.x, p.z, [[R + 0.5, y1], [R + 0.5, y1 + 0.6], [R * 0.96, y1 + 0.6]], 16, col, [0.85, 0]);
  const prof = [];
  const hd = top - y1 - 0.6 - 2.5; // the dome, then a 2.5 m lantern
  for (let k = 0; k <= 7; k++) {
    const a = (k / 7) * (Math.PI / 2);
    prof.push([Math.max(R * 0.18, R * 0.96 * Math.cos(a)), y1 + 0.6 + hd * Math.sin(a)]);
  }
  pl.lathe(p.x, p.z, prof, 16, capCol, [0.45, 0.35]);
  const lr = R * 0.18, ly = y1 + 0.6 + hd;
  pl.lathe(p.x, p.z, [[lr, ly], [lr, ly + 1.6], [lr * 1.3, ly + 1.8], [0, ly + 2.5]], 8, capCol, [0.45, 0.35]);
  // (the drum's top, under the dome, never shows)
}

/**
 * A rock: the cliff from its spread foot below the ground to the top ring, in columns every
 * ~12 m and rows whose inner corners are pushed in and out a little (no flat walls), each corner
 * coloured bare limestone, a darker stratum or (low down) pine scrub, blended across the faces;
 * and its flat top.
 */
function buildRock(pl, p, field) {
  const it = p.it, stone = hex(it.color ?? 0xa89a7f), topCol = hex(it.topColor ?? 0x8f8c78);
  const pine = hex(0x46552f), dark = stone.map((v) => v * 0.62), pale = stone.map((v) => Math.min(1, v * 1.12));
  const Y = it.top, ROWS = 8, seed = Math.floor(nameSeed(it.name) * 1e6);
  // columns: the top and foot rings, both cut at every ~12 m of the top edge
  const cols = [];
  for (let k = 0; k < p.top.length; k++) {
    const a = p.top[k], b = p.top[(k + 1) % p.top.length], fa = p.foot[k], fb = p.foot[(k + 1) % p.top.length];
    const m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12));
    for (let j = 0; j < m; j++) {
      const t = j / m, f = [fa[0] + (fb[0] - fa[0]) * t, fa[1] + (fb[1] - fa[1]) * t];
      cols.push({ top: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], foot: f, fy: field.sample(f[0], f[1]).y - 3 });
    }
  }
  const n = cols.length;
  const rnd = (k, r, salt) => rng(seed + k * 7919 + r * 104729 + salt * 15485863)();
  const at = (k, r) => {
    const c = cols[k % n], t = r / ROWS;
    const x = c.foot[0] + (c.top[0] - c.foot[0]) * t, z = c.foot[1] + (c.top[1] - c.foot[1]) * t;
    if (r === 0 || r === ROWS) return [x, c.fy + (Y - c.fy) * t, z];
    // in or out along the column's own run (foot to top), by up to ~3 m
    const dx = c.foot[0] - c.top[0], dz = c.foot[1] - c.top[1], l = Math.hypot(dx, dz) || 1;
    const push = Math.min((rnd(k % n, r, 1) - 0.4) * 7, l * t * 0.9); // (never out past the foot's line)
    const nx = l > 0.5 ? dx / l : 0, nz = l > 0.5 ? dz / l : 0;
    return [x + nx * push, c.fy + (Y - c.fy) * t + (rnd(k % n, r, 2) - 0.5) * 3, z + nz * push];
  };
  const colAt = (k, r) => {
    if (r === ROWS) return pale;
    // strata: a tone per row (bands of limestone), a tone per column (streaks), a little noise
    const h = rnd(k, r, 3), g = rnd(k, r, 4), band = 0.86 + 0.2 * rnd(0, r, 5), streak = 0.92 + 0.14 * rnd(k, 0, 6);
    const base = h < 0.25 ? dark : h > 0.75 ? pale : stone.map((v) => v * (0.9 + h * 0.15));
    // pine scrub only low down and in patches (the face above is bare stone)
    const green = r === 0 ? (g < 0.6 ? 0.7 : 0.25) : r === 1 && g < 0.35 ? 0.55 : r === 2 && g < 0.12 ? 0.4 : 0;
    return base.map((v, c) => (v * band * streak) + (pine[c] - v * band * streak) * green);
  };
  const B = pl.B, rm = [0.95, 0];
  for (let k = 0; k < n; k++) {
    for (let r = 0; r < ROWS; r++) {
      const q = [at(k, r), at(k + 1, r), at(k + 1, r + 1), at(k, r + 1)];
      // the face's normal, turned outward (toward the foot)
      const ux = q[1][0] - q[0][0], uy = q[1][1] - q[0][1], uz = q[1][2] - q[0][2];
      const vx = q[3][0] - q[0][0], vy = q[3][1] - q[0][1], vz = q[3][2] - q[0][2];
      let nrm = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const c = cols[k], ox = c.foot[0] - c.top[0], oz = c.foot[1] - c.top[1];
      const tx = cols[(k + 1) % n].top[0] - c.top[0], tz = cols[(k + 1) % n].top[1] - c.top[1];
      const out = Math.hypot(ox, oz) > 0.5 ? [ox, oz] : [tz, -tx]; // (CCW outline: outward is (dz, -dx))
      if (nrm[0] * out[0] + nrm[2] * out[1] < 0) nrm = nrm.map((v) => -v);
      const l = Math.hypot(...nrm) || 1;
      nrm = nrm.map((v) => v / l);
      const v = [[k, r], [k + 1, r], [k + 1, r + 1], [k, r + 1]].map(([kk, rr], i) => B.v(q[i], nrm, rm, colAt(kk % n, rr)));
      B.tri(v[0], v[1], v[2], nrm);
      B.tri(v[0], v[2], v[3], nrm);
    }
  }
  cap(pl, p.top, Y, topCol, [0.9, 0]);
}

/** A moored yacht: hull, deck, decks of glazing under white slabs (Low: one box a deck), a mast. */
function buildYacht(pl, y, low) {
  const { x, z, fx, fz, L, B } = y;
  const rand = rng(Math.floor(y.seed * 1e6) + 1);
  const rx = fz, rz = -fx; // to starboard (with the bow ahead)
  const P = (v, u, h) => [x + fx * v + rx * u, y.level + h, z + fz * v + rz * u];
  const dark = rand() < 0.14;
  const hullCol = dark ? hex([0x1d2a3e, 0x3a4048, 0x0f1418][Math.floor(rand() * 3)]) : hex(0xf1f1ee);
  const deckCol = rand() < 0.5 ? hex(0xb58a5a) : hex(0xd9d7d0);
  const white = hex(0xf4f4f1), glass = hex(0x1c2530);
  const free = 1.0 + 0.035 * L, under = -0.6;
  // hull sections from the stern (v = 0) to the bow: [v, half-width, deck height]
  const sec = [[0, 0.47, free], [0.5, 0.5, free], [0.78, 0.4, free + 0.15], [0.93, 0.17, free + 0.35], [1, 0.02, free + 0.45]].map(([t, hw, h]) => [t * L, hw * B, h]);
  for (let k = 0; k + 1 < sec.length; k++) {
    const [v0, w0, h0] = sec[k], [v1, w1, h1] = sec[k + 1];
    for (const sd of [1, -1]) {
      const n = [rx * sd, 0, rz * sd];
      pl.quad([P(v0, w0 * sd, under), P(v1, w1 * sd * 0.92, under), P(v1, w1 * sd, h1), P(v0, w0 * sd, h0)], n, hullCol, [0.3, 0]);
    }
    pl.quad([P(v0, -w0, h0), P(v1, -w1, h1), P(v1, w1, h1), P(v0, w0, h0)], [0, 1, 0], deckCol, [0.7, 0]);
  }
  pl.quad([P(0, -sec[0][1], under), P(0, sec[0][1], under), P(0, sec[0][1], free), P(0, -sec[0][1], free)], [-fx, 0, -fz], hullCol, [0.3, 0]);
  // superstructure: decks set back and narrowing
  const decks = L < 22 ? 1 : L < 38 ? 2 : L < 56 ? 3 : 4;
  for (let d = 0; d < decks; d++) {
    const len = L * (0.5 - 0.075 * d), dw = B * (0.8 - 0.08 * d), v0 = L * (0.16 + 0.05 * d), y0 = free + d * 2.7;
    const cv = v0 + len / 2;
    const [cx, , cz] = P(cv, 0, 0);
    if (low) {
      pl.box(cx, y.level + y0, cz, fx, fz, len, 2.5, dw, white, [0.4, 0]);
      continue;
    }
    pl.box(cx, y.level + y0, cz, fx, fz, len - 0.8, 2.1, dw - 0.6, glass, [0.12, 0.4]);
    pl.box(cx - fx * 0.3, y.level + y0 + 2.1, cz - fz * 0.3, fx, fz, len + 0.6, 0.45, dw, white, [0.4, 0]);
  }
  if (L > 30) {
    const [mx, , mz] = P(L * (0.36 + 0.05 * decks), 0, 0);
    pl.box(mx, y.level + free + decks * 2.7, mz, fx, fz, 0.8, 3.5, 0.8, white, [0.4, 0]);
  }
}

/** A pontoon deck over the water, its sides down into it. */
function buildPontoon(pl, p) {
  const col = hex(0xb9b4a8), y = p.level + 0.55, yb = p.level - 0.6;
  for (let k = 0; k < p.pts.length; k++) {
    const a = p.pts[k], b = p.pts[(k + 1) % p.pts.length];
    const [tx, tz] = dir(a, b);
    pl.quad([[a[0], yb, a[1]], [b[0], yb, b[1]], [b[0], y, b[1]], [a[0], y, a[1]]], [tz, 0, -tx], col, [0.9, 0]);
  }
  cap(pl, p.pts, y, col, [0.9, 0]);
}

/**
 * The banked road (the `banking` kind): along the line every STEP m, a ribbon whose height rises across it as rise * u^2 (u = 0 at the inner edge, 1 at the
 * outer, so the outer edge is the steepest: 2 rise / w), a concrete wall down from the outer edge to the ground, a lip on the top, and a cap at each end
 * (the ribbon faired to the ground over 40 m there). The outer side is away from the centre of the line's bend (its net turn).
 */
function buildBanking(pl, p, field, low) {
  const it = p.it, W = it.w ?? 15.5, RISE = it.rise ?? 6.2, col = hex(it.color ?? 0xa9a69f), lipCol = hex(0xc4c1ba), STEP = low ? 12 : 6, FAIR = 40, LIP = 0.9, NU = low ? 3 : 5;
  const dense = [];
  for (let k = 0; k + 1 < p.line.length; k++) {
    const a = p.line[k], b = p.line[k + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP));
    for (let m = 0; m < n; m++) dense.push([a[0] + ((b[0] - a[0]) * m) / n, a[1] + ((b[1] - a[1]) * m) / n]);
  }
  dense.push(p.line[p.line.length - 1]);
  const n = dense.length;
  const fr = dense.map(([x, z], i) => { const [tx, tz] = dir(dense[Math.max(0, i - 1)], dense[Math.min(n - 1, i + 1)]); return { x, z, tx, tz, nx: -tz, nz: tx }; });
  let turn = 0;
  for (let i = 1; i + 1 < n; i++) turn += fr[i - 1].tx * fr[i + 1].tz - fr[i - 1].tz * fr[i + 1].tx;
  const o = turn > 0 ? -1 : 1; // which side of the normal is the outer one
  const g = fr.map((f) => field.sample(f.x, f.z).y);
  let acc = 0; const dist = [0]; for (let i = 1; i < n; i++) { acc += Math.hypot(fr[i].x - fr[i - 1].x, fr[i].z - fr[i - 1].z); dist.push(acc); }
  const rise = dist.map((d) => { const t = Math.min(1, Math.min(d, acc - d) / FAIR); return RISE * t * t * (3 - 2 * t); });
  const pt = (i, u, extra = 0) => { const s = o * (2 * u - 1) * (W / 2); return [fr[i].x + fr[i].nx * s, g[i] + rise[i] * u * u + extra, fr[i].z + fr[i].nz * s]; };
  const ground = (i, u) => { const q = pt(i, u); return [q[0], g[i] - 0.5, q[2]]; };
  const nrm = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; let m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...m) || 1; m = m.map((c2) => c2 / l); return m[1] < 0 ? m.map((c2) => -c2) : m; };
  for (let i = 0; i + 1 < n; i++) {
    for (let j = 0; j < NU; j++) {
      const u0 = j / NU, u1 = (j + 1) / NU, q = [pt(i, u0), pt(i + 1, u0), pt(i + 1, u1), pt(i, u1)];
      pl.quad(o > 0 ? q : [q[3], q[2], q[1], q[0]], nrm(q[0], q[1], q[2]), col, [0.85, 0]);
    }
    // the outer wall, from the ground to the edge, and the lip on top (its top and its inner face)
    const w0 = ground(i, 1), w1 = ground(i + 1, 1), t0 = pt(i, 1), t1 = pt(i + 1, 1);
    const sgn = o, wn = [sgn * fr[i].nx, 0, sgn * fr[i].nz];
    pl.quad(sgn > 0 ? [w0, w1, t1, t0] : [w1, w0, t0, t1], wn, col, [0.9, 0]);
    const l0 = pt(i, 1, LIP), l1 = pt(i + 1, 1, LIP), m0 = pt(i, 1 - 0.5 / W, LIP), m1 = pt(i + 1, 1 - 0.5 / W, LIP), r0 = pt(i, 1 - 0.5 / W), r1 = pt(i + 1, 1 - 0.5 / W);
    pl.quad(o > 0 ? [m0, m1, l1, l0] : [m1, m0, l0, l1], [0, 1, 0], lipCol, [0.8, 0]);
    pl.quad(o > 0 ? [r1, r0, m0, m1] : [r0, r1, m1, m0], [-wn[0], 0, -wn[2]], lipCol, [0.8, 0]);
    pl.quad(o > 0 ? [t0, t1, l1, l0] : [t1, t0, l0, l1], wn, lipCol, [0.8, 0]);
  }
  // the caps: the ribbon's profile down to the ground at each end
  for (const [i, sg] of [[0, -1], [n - 1, 1]]) {
    for (let j = 0; j < NU; j++) {
      const u0 = j / NU, u1 = (j + 1) / NU, q = [ground(i, u0), ground(i, u1), pt(i, u1), pt(i, u0)];
      const nn = [sg * fr[i].tx, 0, sg * fr[i].tz];
      pl.quad(sg * o > 0 ? q : [q[1], q[0], q[3], q[2]], nn, col, [0.9, 0]);
    }
  }
}

/**
 * The shell (the `canopy` kind): the planned strip pieces as a sheet at ground + h(u) per vertex (High also an underside t m lower, in the lighter
 * colour), and a slim column at each post from the ground up to the underside.
 */
function buildCanopy(pl, p, field, low) {
  const it = p.it, h0 = it.h0 ?? 13, h1 = it.h1 ?? 22, curve = it.curve ?? 1.3, T = it.t ?? 0.5, col = hex(it.color ?? 0xd9dcdf), under = hex(it.underColor ?? 0xf2f2f0);
  const hOf = (u) => canopyUnder(it, u) + T;
  const vert = ([x, z], dy = 0) => [x, field.sample(x, z).y + hOf(p.u([x, z])) + dy, z];
  const nrm = (a, b, c) => { const u1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const m = [u1[1] * v1[2] - u1[2] * v1[1], u1[2] * v1[0] - u1[0] * v1[2], u1[0] * v1[1] - u1[1] * v1[0]]; const l = Math.hypot(...m) || 1; return m.map((c2) => c2 / l); };
  for (const q of p.pieces) {
    const top = q.map((r) => vert(r));
    for (let k = 1; k + 1 < top.length; k++) {
      let n = nrm(top[0], top[k], top[k + 1]), tri = [top[0], top[k], top[k + 1]];
      if (n[1] < 0) { tri = [top[0], top[k + 1], top[k]]; n = n.map((c2) => -c2); }
      pl.tri(tri[0], tri[1], tri[2], n, col, [0.7, 0.1]);
      if (low) continue;
      const dn = tri.map((v) => [v[0], v[1] - T, v[2]]);
      pl.tri(dn[0], dn[2], dn[1], n.map((c2) => -c2), under, [0.8, 0]);
    }
  }
  for (const [x, z] of p.posts) {
    const g = field.sample(x, z).y, y = g + hOf(p.u([x, z])) - T;
    if (y - g > 2) pl.box(x, g, z, 1, 0, 0.7, y - g, 0.7, hex(0xb9bcbf), [0.6, 0.3]);
  }
}

/** A tower crane on a roof: lattice mast (a slim box), slewing jib and counter-jib, cab, and its aviation lamp. */
function buildCrane(pl, lamps, p, base) {
  const it = p.it, yel = hex(0xe0b020), grey = hex(0x8a8d90);
  const H = it.h ?? 24, jib = it.jib ?? 40, back = jib * 0.3, top = base + H;
  pl.box(p.x, base, p.z, p.fx, p.fz, 1.8, H, 1.8, yel, [0.6, 0.3]);
  pl.box(p.x + (p.fx * (jib - back)) / 2, top, p.z + (p.fz * (jib - back)) / 2, p.fx, p.fz, jib + back, 1.4, 1.4, yel, [0.6, 0.3]);
  pl.box(p.x - p.fx * (back - 2.5), top - 1.2, p.z - p.fz * (back - 2.5), p.fx, p.fz, 5, 1.6, 2.4, grey, [0.8, 0]); // counterweight
  pl.box(p.x, top + 1.4, p.z, p.fx, p.fz, 1.2, 5, 1.2, yel, [0.6, 0.3]); // the peak
  pl.box(p.x + p.fx * 1.6, top - 2.4, p.z + p.fz * 1.6, p.fx, p.fz, 2, 2.2, 2, grey, [0.5, 0.2]); // cab
  // the red aviation lamp on the peak: a real light (#148)
  new Plain(lamps).box(p.x, top + 6.4, p.z, p.fx, p.fz, 0.7, 0.7, 0.7, [1, 0, 0]);
}

/**
 * Build def.landmarks into `group`: the parts planLandmarks places, and the parapets of the
 * landmark footprints buildCityscape built (city.landmarks). `city` is buildCityscape's result
 * (its facade material is shared). Returns the plan (for the perf overlay and checks) or null.
 */
export function buildLandmarks(P, field, land, group, def, city) {
  if (!def.landmarks?.items?.length) return null;
  const plan = planLandmarks(P, def, land, MOBILE);
  for (const d of plan.dropped) console.warn(`landmarks ${def.id}: ${d.name} left out (${d.why})`);
  const facade = new Map(), plain = new Map(), lamps = new Builder(), skins = new Builder(), spires = new Builder(), plumes = new Builder(), leds = new Map(); // (leds: LED colour -> builder)
  const tile = (map, x, z, far = false) => {
    const k = far ? 'far' : `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`; // (far towers all in one tile)
    if (!map.has(k)) map.set(k, new Builder());
    return map.get(k);
  };
  const marks = city?.landmarks ?? [];
  const markTop = (name) => Math.max(...marks.filter((m) => m.it.name === name).map((m) => m.roofTop));
  const rocks = plan.parts.filter((p) => p.kind === 'rock');
  const baseAt = (it, x, z) => {
    if (it.on) return markTop(it.on);
    if (typeof it.base === 'number') return it.base;
    if (it.base === 'road') return P.py[P.query(x, z).i];
    if (it.base === 'rock') {
      const r = rocks.find((r) => inPoly(r.top, x, z));
      if (r) return r.it.top;
    }
    return field.sample(x, z).y;
  };
  // the rocks first: trees keep off them (the city's occupancy cells, before the trees are placed)
  for (const p of rocks) {
    buildRock(new Plain(tile(plain, p.top[0][0], p.top[0][1])), p, field);
    const xs = p.foot.map((q) => q[0]), zs = p.foot.map((q) => q[1]);
    for (let gx = Math.floor(Math.min(...xs) / OCC); gx <= Math.floor(Math.max(...xs) / OCC); gx++) {
      for (let gz = Math.floor(Math.min(...zs) / OCC); gz <= Math.floor(Math.max(...zs) / OCC); gz++) {
        if (inPoly(p.foot, (gx + 0.5) * OCC, (gz + 0.5) * OCC)) city?.occCells?.add(gx * 100003 + gz);
      }
    }
  }
  // the banked roads: trees keep off them too
  for (const p of plan.parts.filter((q) => q.kind === 'banking')) {
    const r = (p.it.w ?? 15.5) / 2 + 2;
    for (const [x, z] of densify(p.line, 3)) {
      for (let gx = Math.floor((x - r) / OCC); gx <= Math.floor((x + r) / OCC); gx++) {
        for (let gz = Math.floor((z - r) / OCC); gz <= Math.floor((z + r) / OCC); gz++) city?.occCells?.add(gx * 100003 + gz);
      }
    }
  }
  for (const p of plan.parts) {
    const pl = new Plain(tile(plain, p.x ?? 0, p.z ?? 0, p.far)); // (far towers, the skyline: one shared tile)
    if (p.kind === 'tower') {
      const base = baseAt(p.it, p.x, p.z);
      buildTower(tile(facade, p.x, p.z), pl, p, Math.min(base, field.sample(p.x, p.z).y) - 1, base, MOBILE);
    } else if (p.kind === 'dome') buildDome(tile(facade, p.x, p.z), pl, p, baseAt(p.it, p.x, p.z));
    else if (p.kind === 'truss') buildTruss(pl, p, field, land, MOBILE, P);
    else if (p.kind === 'banking') buildBanking(pl, p, field, MOBILE);
    else if (p.kind === 'canopy') buildCanopy(pl, p, field, MOBILE);
    else if (p.kind === 'geodesic') buildGeodesic(pl, p, baseAt(p.it, p.x, p.z), MOBILE);
    else if (p.kind === 'crane') buildCrane(pl, lamps, p, baseAt(p.it, p.x, p.z));
    else if (p.kind === 'loft') buildLoft(tile(facade, p.x, p.z), pl, p, baseAt(p.it, p.x, p.z), Math.min(...p.ring.map(([x, z]) => field.sample(x, z).y)), MOBILE);
    else if (p.kind === 'jets') { if (!MOBILE) buildJets(plumes, p, field); }
    else if (p.kind === 'spire') buildSpire(spires, lamps, p, baseAt(p.it, p.x, p.z), MOBILE);
    else if (p.kind === 'sphere') buildSphere(skins, p, baseAt(p.it, p.x, p.z), MOBILE);
    else if (p.kind === 'lattice') {
      const led = p.it.led ?? 0xffe2a0;
      if (!leds.has(led)) leds.set(led, new Builder());
      buildLattice(pl, new Plain(leds.get(led)), p, baseAt(p.it, p.x, p.z), MOBILE);
    }
    else if (p.kind === 'wheel') {
      const led = p.it.led ?? 0xffe2a0;
      if (!leds.has(led)) leds.set(led, new Builder());
      buildWheel(pl, new Plain(leds.get(led)), p, baseAt(p.it, p.x, p.z), MOBILE);
    }
    else if (p.kind === 'block') {
      const base = baseAt(p.it, p.x, p.z);
      const ground = Math.min(...p.ring.map(([x, z]) => field.sample(x, z).y));
      if (p.far && MOBILE) { solidPrism(pl, p.ring, ground - 1, base + p.it.h, hex(p.it.color ?? 0xb9c4cc)); cap(pl, p.ring, base + p.it.h, hex(0x8f8a82), [0.85, 0]); } // Low: a plain prism
      else buildBlock(tile(facade, p.x, p.z, p.far), pl, p, base, ground);
      if (p.shell && !MOBILE) {
        const led = p.it.shell.led ?? 0x35c9ff;
        if (!leds.has(led)) leds.set(led, new Builder());
        buildShell(pl, new Plain(leds.get(led)), p.shell, base + p.it.h, p.it.shell);
      }
    }
    else if (p.kind === 'link') buildBlock(tile(facade, p.x, p.z), pl, p, p.base, 0);
  }
  // parapets on the landmark footprints
  for (const m of marks) {
    if (m.it.parapet !== 'crenel') continue;
    const pl = new Plain(tile(plain, m.pts[0][0], m.pts[0][1]));
    const col = hex(m.it.color ?? 0xe9dcc0);
    for (let k = 0; k < m.pts.length; k++) {
      const a = m.pts[k], c = m.pts[(k + 1) % m.pts.length];
      const [tx, tz, len] = dir(a, c);
      // a parapet wall round the roof's edge, merlons on it
      pl.box((a[0] + c[0]) / 2 - tz * 0.3, m.top, (a[1] + c[1]) / 2 + tx * 0.3, tx, tz, len, 1.0, 0.6, col, [0.85, 0]);
    }
    if (!MOBILE) merlons(pl, m.pts, m.top + 1.0, col);
  }
  plan.yachts.forEach((y, k) => {
    if (MOBILE && k % 2) return;
    buildYacht(new Plain(tile(plain, y.x, y.z)), y, MOBILE);
  });
  for (const p of plan.pontoons) buildPontoon(new Plain(tile(plain, p.pts[0][0], p.pts[0][1])), p);

  const plainMat = plainMaterial();
  const add = (B, mat, cast = true) => {
    if (!B.count) return;
    const mesh = new THREE.Mesh(B.geometry(), mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  for (const B of facade.values()) add(B, city.material);
  for (const B of plain.values()) add(B, plainMat);
  add(lamps, lampMaterial(0xff2a18), false);
  add(skins, skinMaterial(), false);
  add(spires, plainMat, false);
  add(plumes, plumeMaterial(), false);
  for (const [led, B] of leds) add(B, lampMaterial(led), false);
  if (import.meta.env?.DEV) console.info(`landmarks ${def.id}: ${plan.parts.length} parts, ${plan.yachts.length} yachts, ${plan.pontoons.length} pontoons, ${plan.dropped.length} left out`);
  return plan;
}
