// The car body from a model file (issue #364, stage 1): public/models/car-2026.glb, built by
// tools/car-asset/build.mjs from "F1 2025 McLaren MCL39" by shunqi (CC BY 4.0; the credit is in
// the README, the settings' Controls tab and the file's own metadata).
//
// The default since stage 5; ?car=code keeps the code-built car (nothing here runs then). Every
// Car (car.js) asks for the file when it's built; until the file has loaded, and for good if it
// fails to, the car keeps its code-built body. Once loaded, each car's code-built meshes are swapped for the
// file's, part by part: the file's nodes are named after car.parts ids (src/carParts.js) and
// each goes inside that part's group, so the pivots, the damage poses, the debris, the active
// aero and the wheel spin and steer all stay the code's. Body nodes keep their vertices in the
// car frame, which the liveries and sponsor decals paint by (positionLocal); wheel nodes have
// their origin on the hub.
//
// Since stage 3 the wings and the floor come in their parts too (the front wing's centre,
// halves, flaps and endplates; the rear wing's swan neck, main plane, flaps and endplates; the
// floor, its edges and the diffuser), so each comes away on its own in a crash and the active
// aero opens the file's flaps. Where a file node still stands in for another part (the nose for
// its cameras, the cockpit for the T-cam), that part's code meshes are hidden too.
//
// Since stage 4 the wheels are the file's too: its tyres (their markings recoloured to the
// compound fitted, tyrePaint) and rims, with no covers on the front ones (2026 has none on the
// front axle) but spokes the build adds. An AI car keeps its coarse code tyres for its far levels
// of detail, and the front wheels their code brake drums, which show between the spokes. Parts
// the file has nothing for (radiators, power unit, uprights, rain light) keep their code-built
// meshes.
//
// Since stage 6 (performance): AI cars draw the file's far levels of detail (car-2026-lod1.glb and
// -lod2.glb, the same nodes simplified by the build) from 60 m and 150 m (car.js setLod), the tyres
// included, so the coarse code tyres are gone. The bodywork that doesn't move on its own is drawn
// merged per material at each level while the car is undamaged (car.setMergedBody), ~12 meshes for
// ~40; each part keeps its own meshes for when it's hit, so it bends and comes off as before. A
// level's meshes are swapped into the scene rather than hidden, as every object in it costs each
// frame, and the code meshes the file replaces are taken out of the car.
import * as THREE from 'three/webgpu';
import { positionLocal, normalLocal, smoothstep, abs, sign, mix, max, step, vec2, texture, uniform, length, attribute, uv } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyDecals } from './decals.js';
import { withAroundFromNormal, withRaceNumber, withNumberLayers, noseNumber, RACE_NUMBER } from './teams/livery.js';
import { MOBILE } from './quality.js';
import { SOURCE_LIVERY, sourceLiveryFile } from './sourceLivery.js';
import { liveryMaterial, tint, CARBON_FINISH, HALO_FINISH, carbonColor } from './materials.js';

const query = () => new URLSearchParams(typeof location === 'undefined' ? '' : location.search);

/**
 * The model-file body: on, unless ?car=code (the code-built car). Off where there's no page to
 * load it in (the Node scripts: their cars have no bodies to show).
 */
export const carAssetWanted = () => typeof document !== 'undefined' && query().get('car') !== 'code';

const BASE = (typeof import.meta.env !== 'undefined' && import.meta.env.BASE_URL) || '/';
/** The file; ?carurl= points at another (a dev check: a missing one shows the fallback). */
const assetUrl = () => query().get('carurl') ?? `${BASE}models/car-2026.glb`;
// Its far levels of detail (built beside it, the same nodes simplified), for AI cars 60 m and
// 150 m away (car.js LOD_NEAR, LOD_MID); none with ?carurl= or ?carlods=0 (the near file at every distance)
const lodUrls = () => (query().has('carurl') || query().get('carlods') === '0' ? [] : [1, 2].map((i) => `${BASE}models/car-2026-lod${i}.glb`));

// The file's nodes that aren't parts themselves, and the part they ride on
const HOME = { cockpit: 'survivalCell', headrest: 'survivalCell' };
// The parts whose code-built meshes a file node stands in for (besides its own id)
const COVERS = {
  nose: ['noseCams'],
  cockpit: ['tcam'],
};
// The flaps the active aero swings (car.setActiveAero turns their parts about x). The code puts
// each pivot on its own flap's leading edge; the file's flaps sit elsewhere, so the pivot moves
// to the file's first flap's leading edge, at the code pivot's span station.
export const HINGED = ['frontFlapL', 'frontFlapR', 'rearFlap'];
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
// The mirror glass in the file's housings (measured off its mirrorL node; the right one mirrors
// it): the left glass's centre, size, and the toe of the housing's back face (outer end aft)
const GLASS = { x: 0.56, y: 0.672, z: 0.616, w: 0.18, h: 0.048, toe: 0.235 };

let asset = null; // { scene } once loaded
let loading = null; // the load's promise (resolves to the asset or null)
const waiting = new Set(); // cars built before the file was in

/**
 * Start loading the file (once). Resolves to the asset, or null if it failed: the cars then
 * keep their code-built bodies.
 */
export function loadCarAsset() {
  loading ??= (async () => {
    const url = assetUrl();
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      // decode the textures through <img> rather than fetch() + createImageBitmap: the Pages
      // build's Content Security Policy lets images (img-src) but not fetch (connect-src) read
      // the blob: URLs the loader makes of the file's embedded images
      loader.register((parser) => {
        parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
        return { name: 'vgp_imageTextures' };
      });
      const [main, ...far] = await Promise.allSettled([url, ...lodUrls()].map((u) => loader.loadAsync(u)));
      if (main.status === 'rejected') throw main.reason;
      asset = prepare(main.value.scene);
      asset.levels = [asset.scene];
      for (const [i, l] of far.entries()) {
        if (l.status === 'rejected') {
          console.warn(`car model level ${i + 1} didn't load: the cars draw the levels before it further out`, l.reason);
          break;
        }
        asset.levels.push(prepareLevel(l.value.scene, asset.scene));
      }
    } catch (e) {
      console.warn(`car model ${url} didn't load: the cars keep their code-built bodies`, e);
      asset = null;
    }
    return asset;
  })();
  return loading;
}

/**
 * Wait for the file, at most `ms` (the loading screen gives it a moment so a race starts on
 * the new body; a slower load is applied when it comes in).
 */
export function carAssetSettled(ms = 3000) {
  if (!carAssetWanted()) return Promise.resolve(null);
  const skinned = loadCarAsset().then(async (a) => {
    await Promise.all([...pending]);
    return a;
  });
  return Promise.race([skinned, new Promise((r) => setTimeout(() => r(null), ms))]);
}

const pending = new Set(); // the skins waiting for the file or a livery texture

/** Car calls this when it's built: skins it once the file and its team's livery texture are in. */
export function useCarAsset(car) {
  if (!carAssetWanted()) return;
  waiting.add(car);
  const p = Promise.all([loadCarAsset(), liveryOf(car).ready, ...Object.values(sourceLiveryOf(car) ?? {}).map((l) => l.ready)]).then(([a]) => {
    if (waiting.delete(car) && a) skin(car, a);
  });
  pending.add(p);
  p.finally(() => pending.delete(p));
}

// The painted shell's livery: a texture per team in the source model's uv layout (the file's
// main body paint keeps its uvs for it), painted from the team's livery by
// tools/car-asset/bake-liveries.mjs: crisp edges and the sponsor logos baked in, without the
// race number (the team's two cars share it; each draws its own over it, painter's bodywork).
// 1024 px, the player's car 2048; on Low 512, the player's 1024 (the 1024 one, scaled down as it
// loads for the 512). The far levels share it. Shared by the team's cars, kept for the session.
const LIVERY_LOW = 512;
const liveryUrl = (id, big) => `${BASE}models/liveries/${id}${big ? '-2k' : ''}.webp`;
const liveries = new Map(); // 'file size' -> { tex, ready (resolves to tex, or null if it failed), ok }

/** The livery texture for `car`'s team (loading it once). */
export function liveryOf(car) {
  return liveryTexture(liveryUrl(car.team.id, !car.ai && !MOBILE), MOBILE && car.ai ? LIVERY_LOW : Infinity,
    'the car paints its livery in the shader');
}

/**
 * For a team with the source model's own livery (src/sourceLivery.js), its textures for the
 * file's other painted parts: { [source material name]: livery texture } (as liveryOf's, the same
 * sizes on Low), or null for the rest. The main body's is liveryOf's.
 */
export function sourceLiveryOf(car) {
  const parts = SOURCE_LIVERY[car.team.id]?.parts;
  if (!parts) return null;
  const size = MOBILE && car.ai ? LIVERY_LOW : Infinity;
  return Object.fromEntries(Object.keys(parts).filter((name) => name !== 'main_body').map((name) => [name,
    liveryTexture(`${BASE}models/liveries/${sourceLiveryFile(car.team.id, name)}`, size, 'the part is painted in the team colours')]));
}

/** A livery texture file (loaded once at most `size` px): { tex, ready (resolves to tex, or null), ok }. */
function liveryTexture(url, size, fallback) {
  let l = liveries.get(`${url} ${size}`);
  if (!l) {
    const tex = new THREE.Texture();
    tex.flipY = false; // glTF uvs: v down from the image's top
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = MOBILE ? 4 : 8;
    tex.userData.shared = true;
    l = { tex, ok: null };
    l.ready = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.width > size) {
          const c = document.createElement('canvas');
          c.width = c.height = size;
          const g = c.getContext('2d');
          g.imageSmoothingQuality = 'high';
          g.drawImage(img, 0, 0, size, size);
          tex.image = c;
        } else tex.image = img;
        tex.needsUpdate = true;
        l.ok = true;
        resolve(tex);
      };
      img.onerror = () => {
        console.warn(`car model livery ${url} didn't load: ${fallback}`);
        l.ok = false;
        resolve(null);
      };
      img.src = url;
    });
    liveries.set(`${url} ${size}`, l);
  }
  return l;
}

/** A disposed car stops waiting for the file. */
export function forgetCarAsset(car) {
  waiting.delete(car);
}

/**
 * Once per file: undo gltfpack's position quantization (it puts a dequantizing transform on a
 * child of each named node) so each mesh's own positions are metres in the car frame again, as
 * the livery paint and the decals need; mark what every car shares. A node with more than one
 * material loads as a group of meshes with the transform on the group, so each mesh takes the
 * whole transform from its named node down, and the groups between are reset.
 */
function prepare(scene) {
  scene.updateMatrixWorld(true);
  const unquantized = new Set(), maps = new Set();
  const m = new THREE.Matrix4();
  const groups = [];
  for (const top of scene.children) {
    const inv = top.matrixWorld.clone().invert();
    top.traverse((o) => {
      if (o === top) return;
      if (o.isMesh) o.userData.fromTop = inv.clone().multiply(o.matrixWorld); // mesh -> named node
      else groups.push(o);
    });
  }
  for (const g of groups) {
    g.position.set(0, 0, 0);
    g.quaternion.identity();
    g.scale.set(1, 1, 1);
    g.updateMatrix();
  }
  scene.traverse((o) => {
    if (!o.isMesh) return;
    // the file's vertex data is quantized (KHR_mesh_quantization: integer positions, normals
    // and uvs): all of it to plain floats, which the WebGPU backend's pipelines expect
    const g = o.geometry;
    for (const [name, a] of Object.entries(g.attributes)) {
      if (a.array instanceof Float32Array && !a.normalized && !a.isInterleavedBufferAttribute) continue;
      const f = new THREE.Float32BufferAttribute(a.count * a.itemSize, a.itemSize);
      const get = [a.getX, a.getY, a.getZ, a.getW];
      for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f.array[i * a.itemSize + c] = get[c].call(a, i);
      g.setAttribute(name, f);
    }
    // its uvs' dequantizing offset and scale is on the material's texture (KHR_texture_transform),
    // and differs from file to file: into the uvs, so a far level's take the near file's materials
    // and the livery texture (liveryOf) reads them as they are
    const map = o.material.map;
    if (map && g.attributes.uv && !unquantized.has(g)) {
      unquantized.add(g);
      map.updateMatrix();
      g.attributes.uv.applyMatrix3(map.matrix);
    }
    if (map) maps.add(map);
    o.matrix.copy(o.userData.fromTop ?? o.matrix);
    delete o.userData.fromTop;
    if (!o.matrix.equals(m.identity())) {
      const pos = o.geometry.attributes.position;
      const f = new THREE.Float32BufferAttribute(pos.count * 3, 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrix);
        f.setXYZ(i, v.x, v.y, v.z);
      }
      o.geometry.setAttribute('position', f);
      o.geometry.computeBoundingSphere();
      o.geometry.computeBoundingBox();
      o.position.set(0, 0, 0);
      o.quaternion.identity();
      o.scale.set(1, 1, 1);
      o.updateMatrix();
    }
    o.userData.asset = true; // its geometry is shared by every car (car.dispose leaves it)
    for (const mat of Array.isArray(o.material) ? o.material : [o.material]) mat.userData.assetShared = true;
  });
  for (const map of maps) {
    map.offset.set(0, 0);
    map.repeat.set(1, 1);
    map.rotation = 0;
    map.updateMatrix();
  }
  // each named node's meshes straight under it (their transforms are all identity now): the groups
  // between go, as every object on a car costs each frame, drawn or not; and the meshes never
  // move within their node, so their matrices needn't be recomposed each frame
  for (const top of scene.children) {
    const meshes = [];
    top.traverse((o) => o.isMesh && meshes.push(o));
    top.clear();
    for (const o of meshes) {
      o.matrixAutoUpdate = false;
      top.add(o);
    }
  }
  markTopFlap(scene);
  return { scene, rainTip: rainTip(scene) };
}

/**
 * The front flaps' `topFlap` attribute (1 on the top element, 0 elsewhere), which painter paints
 * in the team's wings.frontTopFlap: the file has the two flap elements in one mesh, the code-built
 * car one mesh each. A flap mesh's loose parts (welded by position) are the elements: the top one
 * is the higher of its two largest, and every other part (a bracket) goes with the element it's
 * nearer in height. Every mesh of a flap node carries the attribute (painter's flap material reads it).
 */
function markTopFlap(scene) {
  for (const top of scene.children) {
    if (!top.name.startsWith('frontFlap')) continue;
    top.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry, pos = g.attributes.position, idx = g.index;
      const flag = new Float32Array(pos.count);
      if (idx && /front_wing$/.test(o.material.name ?? '')) {
        const weld = new Map(), id = new Int32Array(pos.count);
        for (let i = 0; i < pos.count; i++) {
          const k = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
          if (!weld.has(k)) weld.set(k, weld.size);
          id[i] = weld.get(k);
        }
        const up = Int32Array.from({ length: weld.size }, (_, i) => i);
        const find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
        for (let t = 0; t < idx.count; t += 3) {
          const a = find(id[idx.getX(t)]);
          up[find(id[idx.getX(t + 1)])] = a;
          up[find(id[idx.getX(t + 2)])] = find(a);
        }
        const parts = new Map(); // root -> [vertex count, sum of y]
        for (let i = 0; i < pos.count; i++) {
          const r = find(id[i]), p = parts.get(r) ?? [0, 0];
          p[0]++;
          p[1] += pos.getY(i);
          parts.set(r, p);
        }
        const big = [...parts.entries()].sort((a, b) => b[1][0] - a[1][0]).slice(0, 2).map(([r, [n, y]]) => [r, y / n]);
        if (big.length === 2) {
          const [hi, lo] = big[0][1] > big[1][1] ? big : [big[1], big[0]];
          for (let i = 0; i < pos.count; i++) {
            const r = find(id[i]), [n, y] = parts.get(r), m = y / n;
            flag[i] = r === hi[0] || (r !== lo[0] && Math.abs(m - hi[1]) < Math.abs(m - lo[1])) ? 1 : 0;
          }
        }
      }
      g.setAttribute('topFlap', new THREE.BufferAttribute(flag, 1));
    });
  }
}

const AROUND_R = 0.05; // m: how far the shell's normals are smoothed for its paint (aroundAttributes)

/**
 * The painted shell's `around` attribute (src/teams/livery.js around(): which way the surface
 * faces, up +1 to down -1, that the liveries' bands and edges follow): each vertex's normal y
 * averaged with those of the shell's vertices within AROUND_R (Gaussian weights, and only those
 * facing the same way, so the two faces of a thin panel don't cancel), so the livery's edges,
 * thresholds on it, run smooth over the panels' small steps and vents; and `aroundPod` on the
 * sidepods (podAround). For tools/car-asset/bake-liveries.mjs, on the shell as it is before the
 * decimation (the livery texture's source).
 */
export function aroundAttributes(meshes) {
  let n = 0;
  for (const o of meshes) n += o.geometry.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
  let k = 0;
  for (const o of meshes) {
    const { position: pos, normal: nor } = o.geometry.attributes;
    for (let i = 0; i < pos.count; i++, k++) {
      P[k * 3] = pos.getX(i); P[k * 3 + 1] = pos.getY(i); P[k * 3 + 2] = pos.getZ(i);
      N[k * 3] = nor.getX(i); N[k * 3 + 1] = nor.getY(i); N[k * 3 + 2] = nor.getZ(i);
    }
  }
  // a grid of AROUND_R cells: each vertex's neighbours are in the 27 cells round its own
  const cell = (v) => Math.floor(v / AROUND_R);
  const key = (x, y, z) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
  const grid = new Map();
  for (let i = 0; i < n; i++) {
    const h = key(cell(P[i * 3]), cell(P[i * 3 + 1]), cell(P[i * 3 + 2]));
    const list = grid.get(h);
    if (list) list.push(i);
    else grid.set(h, [i]);
  }
  const out = new Float32Array(n), r2 = AROUND_R * AROUND_R, s2 = 2 * (AROUND_R / 2) ** 2;
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], cx = cell(x), cy = cell(y), cz = cell(z);
    let sum = 0, wsum = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const list = grid.get(key(cx + a, cy + b, cz + c));
      if (!list) continue;
      for (const j of list) {
        const dx = P[j * 3] - x, dy = P[j * 3 + 1] - y, dz = P[j * 3 + 2] - z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2) continue;
        const facing = N[i * 3] * N[j * 3] + N[i * 3 + 1] * N[j * 3 + 1] + N[i * 3 + 2] * N[j * 3 + 2];
        if (facing <= 0) continue;
        const w = Math.exp(-d2 / s2) * facing;
        sum += w * N[j * 3 + 1];
        wsum += w;
      }
    }
    out[i] = wsum ? sum / wsum : N[i * 3 + 1];
  }
  const pod = podAround(P, n);
  k = 0;
  for (const o of meshes) {
    const count = o.geometry.attributes.position.count;
    o.geometry.setAttribute('around', new THREE.BufferAttribute(out.slice(k, k + count), 1));
    const a = out.slice(k, k + count), b = pod.slice(k, k + count);
    for (let i = 0; i < count; i++) a[i] = Math.max(-1, Math.min(1, a[i] + POD.k * b[i]));
    o.geometry.setAttribute('aroundPod', new THREE.BufferAttribute(a, 1));
    k += count;
  }
}

// the sidepods' sections (podAround): outboard of POD.x, between POD.y; POD.bin m along z
const POD = { x: 0.25, y: [0.1, 0.7], bin: 0.02, smooth: 8, k: 0.35 };

/**
 * around() on the sidepods (the `aroundPod` attribute) from where a point is on the sidepod's
 * section at its z, as the code-built sidepod's loft has it: 0 at the section's widest point,
 * rising to +1 at its top and falling to -1 at its foot, in proportion to height. The
 * pods' flanks are near vertical over most of their height, so their normals (around) hardly
 * change there, and a livery edge drawn across a flank came out wherever the normal happened to
 * cross it. Sections per side, in POD.bin slices smoothed over POD.smooth slices either way.
 */
function podAround(P, n) {
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    z0 = Math.min(z0, P[i * 3 + 2]);
    z1 = Math.max(z1, P[i * 3 + 2]);
  }
  const nb = Math.ceil((z1 - z0) / POD.bin) + 1;
  const bin = (z) => Math.min(nb - 1, Math.floor((z - z0) / POD.bin));
  const out = new Float32Array(n);
  for (const side of [1, -1]) {
    const top = new Float32Array(nb).fill(-Infinity), foot = new Float32Array(nb).fill(Infinity), wide = new Float32Array(nb).fill(0);
    const inSection = (i) => P[i * 3] * side > POD.x && P[i * 3 + 1] > POD.y[0] && P[i * 3 + 1] < POD.y[1];
    for (let i = 0; i < n; i++) {
      if (!inSection(i)) continue;
      const b = bin(P[i * 3 + 2]), y = P[i * 3 + 1];
      top[b] = Math.max(top[b], y);
      foot[b] = Math.min(foot[b], y);
      wide[b] = Math.max(wide[b], P[i * 3] * side);
    }
    // the widest point's height: the vertices within 1 cm of the slice's widest
    const wy = new Float32Array(nb), wc = new Float32Array(nb);
    for (let i = 0; i < n; i++) {
      if (!inSection(i)) continue;
      const b = bin(P[i * 3 + 2]);
      if (P[i * 3] * side > wide[b] - 0.01) { wy[b] += P[i * 3 + 1]; wc[b]++; }
    }
    // slices with nothing take the nearest that has; then each is smoothed along z
    const have = [...Array(nb).keys()].filter((b) => wc[b] > 0);
    if (!have.length) continue;
    const raw = [...Array(nb)].map((_, b) => {
      const h = have.reduce((a, c) => (Math.abs(c - b) < Math.abs(a - b) ? c : a));
      return [top[h], foot[h], wy[h] / wc[h]];
    });
    const sm = raw.map((_, b) => {
      const acc = [0, 0, 0];
      let c = 0;
      for (let d = -POD.smooth; d <= POD.smooth; d++) {
        const r = raw[Math.max(0, Math.min(nb - 1, b + d))];
        acc[0] += r[0]; acc[1] += r[1]; acc[2] += r[2]; c++;
      }
      return acc.map((v) => v / c);
    });
    for (let i = 0; i < n; i++) {
      if (P[i * 3] * side < 0) continue;
      const [t, f, w] = sm[bin(P[i * 3 + 2])], y = P[i * 3 + 1];
      const a = y >= w ? (y - w) / Math.max(0.01, t - w) : -(w - y) / Math.max(0.01, w - f);
      out[i] = Math.max(-1, Math.min(1, a));
    }
  }
  return out;
}

/**
 * A far level's file, prepared as the near one, with the near file's materials (the same names):
 * the same textures and shaders, and the same paint (painter goes by the source material).
 */
function prepareLevel(scene, near) {
  prepare(scene);
  const byName = new Map();
  near.traverse((o) => o.isMesh && byName.set(o.material.name, o.material));
  scene.traverse((o) => {
    if (o.isMesh) o.material = byName.get(o.material.name) ?? o.material;
  });
  return scene;
}

/** Where the model's crash structure ends: the centre of its rear-most 3 cm on the centre line. */
function rainTip(scene) {
  // (the crash structure is in the diffuser node; the floor's in files from before stage 3)
  const floor = scene.getObjectByName('diffuser') ?? scene.getObjectByName('floor');
  if (!floor) return null;
  const v = new THREE.Vector3();
  const pts = [];
  floor.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) if (Math.abs(v.fromBufferAttribute(pos, i).x) < 0.07) pts.push(v.clone());
  });
  if (!pts.length) return null;
  const zMin = Math.min(...pts.map((p) => p.z));
  const tip = pts.filter((p) => p.z < zMin + 0.03);
  const ys = tip.map((p) => p.y);
  return new THREE.Vector3(0, (Math.min(...ys) + Math.max(...ys)) / 2, zMin);
}

/** Swap `car`'s code-built meshes for the file's, painted in its team's livery. */
function skin(car, { scene, rainTip, levels }) {
  if (car.assetSkinned) return;
  car.assetSkinned = true;
  const paint = painter(car, scene);
  // the far levels: an AI car's (the player's car is always near the camera)
  const far = car.lodMeshes ? levels.slice(1) : [];
  // the code's meshes that stay: the helmet, the mirror glass, the brake drums inside the front
  // wheels (2026: no covers on the front rims, so the drum shows between the spokes), and an AI
  // car's coarse far tyres if the file's far levels didn't load
  const codeTyres = car.tyreMeshes.slice();
  for (const t of codeTyres) t.userData.tyre = 'code';
  const keep = new Set([...(car.helmet ?? []), ...car.mirrors.map((m) => m.glass), ...car.wheels.filter((w) => w.front).map((w) => w.drum),
    ...(far.length ? [] : codeTyres.filter((t) => t.userData.lodFrom))]);
  // a part's own code-built meshes (not those of the parts it carries) go: out of the scene, not
  // just hidden, since every object in it costs each frame (its matrix, and a visit in each pass's
  // scene walk) drawn or not; with 22 cars that was ~1600 hidden meshes
  const gone = new Set();
  const hide = (o) => {
    for (const c of o.children) {
      if (c.userData.part) continue;
      if (c.isMesh && !keep.has(c) && !c.userData.asset) gone.add(c);
      hide(c);
    }
  };
  // node `src`'s meshes (of level `level`), painted for this car: copies sharing the file's geometry
  const meshesOf = (src, level) => {
    const out = [];
    const livery = src.userData.livery ?? null;
    src.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.clone();
      m.name = src.name;
      if (/_tire$/.test(o.material.name ?? '')) {
        // the file's tyre, its markings in the compound's colour (car.setCompound); with no far
        // levels, an AI car draws it up close only and its coarse code tyre beyond
        m.material = tyrePaint(car, o.material, o.geometry);
        m.userData.tyre = 'file';
        if (!far.length) m.userData.lod = 0;
        car.tyreMeshes.push(m);
        if (car.ai && car.compound) m.userData.tyreColor = new THREE.Color(car.compound.hex);
      } else m.material = paint(livery, o.material, src.name);
      m.userData.level = level;
      out.push(m);
    });
    return out;
  };
  const added = [], swaps = [], statics = [], lastExtras = [];
  for (const src of scene.children) {
    const name = src.name;
    const corner = name.startsWith('wheel') ? CORNERS.indexOf(name.slice(5)) : -1;
    const id = HOME[name] ?? name;
    let holder;
    if (corner >= 0) {
      // the wheel: into the spinning group of that corner, whose origin is the hub (as the node's)
      hide(car.parts[name]);
      holder = car.wheels[corner].spin;
    } else {
      const part = car.parts[id];
      if (!part) {
        console.warn(`car model: no part ${id} for node ${name}`);
        continue;
      }
      for (const covered of [...(HOME[name] ? [] : [id]), ...(COVERS[name] ?? [])]) {
        const p = car.parts[covered];
        if (p) hide(p.children[0] ?? p);
      }
      holder = part.children[0]; // the part's inner group: car-frame coordinates
    }
    // each level's meshes, straight in the holder (no group for the node: every object costs)
    // (the far levels without the bits too small to see from 60 m: a flap's brackets)
    const lv = [meshesOf(src, 0), ...far.map((f, i) => meshesOf(f.children.find((c) => c.name === name) ?? new THREE.Group(), i + 1).filter((o) => radius(o) >= 0.05))];
    holder.add(...lv[0]);
    if (HINGED.includes(id)) rehinge(car.parts[id], name, lv[0]);
    // what moves on its own (the wheels, the suspension, the active aero's flaps) swaps its levels
    // in place; the rest of the bodywork merges, but each part keeps its meshes for when it's hit.
    // At the last level (150 m and more away, where a flap opening or a wheel turning is a pixel
    // or less) the suspension and the flaps merge into the body too, and each wheel is one mesh.
    const last = far.length >= 2 ? lv.length - 1 : -1;
    if (corner >= 0) {
      // the file's tyres blur with the wheel's spin (car.update sets userData.spinBlur), and a
      // front wheel's open spokes fade behind a disc that comes in with it (spinDisc), up close
      // only (no shadow: it's a see-through stand-in, so not with the meshes adopted below)
      const w = car.wheels[corner];
      if (w.front) {
        const disc = spinDisc(w.sx);
        holder.add(disc);
        lv[0].push(disc);
        if (!far.length && car.lodMeshes) car.lodMeshes.push({ o: disc, upTo: 0, from: 0 });
      }
      if (last > 0) lv[last] = oneWheel(car, name, lv[last]);
      w.blurMeshes = lv.flat().filter((o) => o.userData.tyre === 'file' || o.userData.spinDisc);
      if (far.length) swaps.push({ holder, levels: lv });
    } else if (HINGED.includes(id) || id.startsWith('suspension')) {
      if (far.length) swaps.push({ holder, levels: lv, ...(last > 0 && { whenMerged: [...lv.slice(0, last), NONE] }) });
      if (last > 0) lastExtras.push(...lv[last]);
    } else statics.push({ holder, levels: lv });
    added.push(...lv.flat().filter((o) => !o.userData.spinDisc));
  }
  // the code's mirror glass and its camera, moved into the file's housings
  car.mirrors.forEach((m, i) => {
    const s = i === 0 ? 1 : -1;
    m.glass.position.set(s * GLASS.x, GLASS.y, GLASS.z);
    m.glass.rotation.set(0, Math.PI + s * GLASS.toe, 0);
    m.glass.geometry.computeBoundingBox();
    const size = m.glass.geometry.boundingBox.getSize(new THREE.Vector3());
    m.glass.scale.set(GLASS.w / size.x, GLASS.h / size.y, 1);
    if (m.camera) {
      m.camera.position.set(s * GLASS.x, GLASS.y, GLASS.z - 0.01);
      m.camera.aspect = GLASS.w / GLASS.h;
      m.camera.updateProjectionMatrix();
    }
  });
  // the code-built rain light sat on the old crash structure, behind this one: move it onto the tip
  const rain = car.parts.rainLight;
  const lamp = rain?.children[0]?.children.find((c) => c.isMesh);
  if (rainTip && lamp) {
    if (!lamp.geometry.boundingBox) lamp.geometry.computeBoundingBox();
    const at = lamp.geometry.boundingBox.getCenter(new THREE.Vector3());
    rain.position.add(rainTip.clone().setZ(rainTip.z + 0.004).sub(at));
  }
  car.retireMeshes(gone);
  const body = mergedBody(car, statics, far.length + 1, swaps, lastExtras);
  for (const s of [...swaps, ...(body ? [body] : [])]) for (const l of s.levels) for (const o of l) o.userData.swapped = true;
  car.setAssetLods(swaps, body);
  car.adoptAssetMeshes([...added.filter((o) => o.userData.swapped || o.userData.level === 0), ...(body?.levels.flat() ?? [])]);
}

const merges = new Map(); // `${level} ${geometry ids}` -> the merged geometry (shared by every car)
const NONE = [];

/** A mesh's bounding radius (m). */
function radius(o) {
  if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
  return o.geometry.boundingSphere.radius;
}

const wheels = new Map(); // wheel node name -> its one-mesh geometry at the last level (shared)

/**
 * A wheel's meshes (its last level) as one, in its tyre's material: the rim, its cover and spokes
 * take the uv of a plain bit of the tyre (the middle of its tread), so they're dark rubber
 * grey from where it's drawn (150 m and more), and the wheel costs one draw call, not three.
 */
function oneWheel(car, name, meshes) {
  const tyre = meshes.find((o) => o.userData.tyre === 'file');
  if (!tyre) return meshes;
  if (!wheels.has(name)) {
    // (the tread's middle: the vertex furthest from the hub nearest the wheel's centre plane)
    const pos = tyre.geometry.attributes.position, v = new THREE.Vector3();
    let best = 0, score = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const k = Math.hypot(v.y, v.z) - 4 * Math.abs(v.x);
      if (k > score) [best, score] = [i, k];
    }
    const plain = new THREE.Vector2().fromBufferAttribute(tyre.geometry.attributes.uv, best);
    const geos = meshes.map((o) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', o.geometry.attributes.position);
      g.setAttribute('normal', o.geometry.attributes.normal);
      let uv = o.geometry.attributes.uv;
      if (o !== tyre) {
        uv = new THREE.Float32BufferAttribute(o.geometry.attributes.position.count * 2, 2);
        for (let i = 0; i < uv.count; i++) uv.setXY(i, plain.x, plain.y);
      }
      g.setAttribute('uv', uv);
      g.setIndex(o.geometry.index);
      return g;
    });
    wheels.set(name, mergeGeometries(geos));
  }
  const m = new THREE.Mesh(wheels.get(name), tyre.material);
  m.name = name;
  m.matrixAutoUpdate = false;
  m.userData = { ...tyre.userData, asset: true, level: tyre.userData.level };
  car.tyreMeshes.push(m);
  return [m];
}

/**
 * The static bodywork's meshes (statics: [{ holder, levels }], each holder a part's inner group)
 * merged per material at each level, in a group for car.body: ~12 meshes for ~40, and one object
 * per material rather than one per node and material. A part not in car.body's frame as built
 * isn't merged (it swaps its levels as a moving part does, into `swaps`). Null if nothing merges.
 */
function mergedBody(car, statics, nLevels, swaps, lastExtras) {
  car.group.updateMatrixWorld(true);
  const toBody = car.body.matrixWorld.clone().invert();
  const rel = new THREE.Matrix4(), I = new THREE.Matrix4();
  const merge = [];
  for (const s of statics) {
    rel.multiplyMatrices(toBody, s.holder.matrixWorld);
    if (rel.elements.every((e, i) => Math.abs(e - I.elements[i]) < 1e-6)) merge.push(s);
    else {
      console.warn(`car model: ${s.levels[0][0]?.name} isn't in the car frame as built; not merged`);
      swaps.push(s);
    }
  }
  if (!merge.length) return null;
  // each merged part's own meshes: swapped in at its level while the merged body is off
  for (const s of merge) swaps.push({ ...s, whenMerged: s.levels.map(() => NONE) });
  const levels = [];
  for (let level = 0; level < nLevels; level++) {
    const byMat = new Map(); // material and attribute set -> meshes
    const extras = nLevels > 2 && level === nLevels - 1 ? lastExtras : NONE;
    for (const s of [...merge, { levels: { [level]: extras } }]) {
      for (const o of s.levels[level]) {
        const key = `${o.material.uuid} ${Object.keys(o.geometry.attributes).sort().join()} ${!!o.geometry.index}`;
        if (!byMat.has(key)) byMat.set(key, []);
        byMat.get(key).push(o);
      }
    }
    levels.push([...byMat.values()].map((list) => {
      const key = `${level} ${list.map((o) => o.geometry.uuid).sort().join()}`;
      if (!merges.has(key)) merges.set(key, list.length > 1 ? mergeGeometries(list.map((o) => o.geometry)) : list[0].geometry);
      const m = new THREE.Mesh(merges.get(key), list[0].material);
      m.name = 'body';
      m.matrixAutoUpdate = false;
      m.userData = { asset: true, level, merged: list.map((o) => o.name) };
      return m;
    }).filter((m) => level < 2 || radius(m) >= 0.4)); // (from 150 m only the bigger shapes, as the code car)
  }
  const holder = new THREE.Group();
  holder.name = 'assetBody';
  holder.matrixAutoUpdate = false;
  holder.add(...levels[0]);
  return { holder, levels };
}

// Speed blur for the file's wheels. Turning faster than ~5 rev/s (about 40 km/h on the fronts)
// a wheel's ten open spokes and its tyres' markings alias against the frame rate (the spokes seem
// to stand still, crawl backwards or wobble), so with the spin rate (car.update: userData.spinBlur,
// 0 below BLUR_REVS[0] rev/s, 1 above BLUR_REVS[1]) the spokes fade behind a translucent disc and
// the markings smear into rings, as a camera's exposure would show them.
export const BLUR_REVS = [4, 8];
const discGeos = new Map(); // side -> the disc's geometry (every car's)
let discMat = null;

/**
 * The disc over a front wheel's spokes (wheel frame: x across, outwards for side `s` 1 left, -1
 * right): a shallow cone just outside the spokes' dished outer faces (tools/car-asset build: from
 * r 0.055 m, x 0.052, out to r 0.19 m, x 0.076), in the spokes' dark metal, as see-through as the
 * wheel turns slowly (hidden while still).
 */
function spinDisc(s) {
  if (!discGeos.has(s)) {
    const g = new THREE.LatheGeometry([new THREE.Vector2(0.058, 0), new THREE.Vector2(0.188, 0.024)], 40);
    // the lathe turns about y: lay it about x (across), out at x = s * (0.056 .. 0.080)
    g.rotateZ(s > 0 ? -Math.PI / 2 : Math.PI / 2);
    g.translate(s * 0.056, 0, 0);
    discGeos.set(s, g);
  }
  if (!discMat) {
    discMat = new THREE.MeshStandardNodeMaterial({ color: 0x26272a, metalness: 0.6, roughness: 0.45, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    discMat.opacityNode = uniform(0).onObjectUpdate(({ object }) => 0.75 * (object.userData.spinBlur ?? 0));
    discMat.userData.assetShared = true;
  }
  const disc = new THREE.Mesh(discGeos.get(s), discMat);
  disc.name = 'spinDisc';
  disc.userData = { asset: true, spinDisc: true, spinBlur: 0 };
  disc.visible = false;
  disc.castShadow = false;
  disc.renderOrder = 1;
  return disc;
}

const profiles = new Map(); // source tyre material name -> its smeared-markings texture

/**
 * What a tyre's texture looks like spinning fast: its colour (linear) and how much compound red
 * it has (as tyrePaint measures it), averaged round the wheel at each radius, on the outward faces
 * (row 0) and the rest (row 1). Sampled over the tyre's triangles, through their uvs; a texture of
 * PROFILE_N radii from PROFILE_R[0] to PROFILE_R[1] m. Null if the texture can't be read.
 */
const PROFILE_N = 64, PROFILE_R = [0.15, 0.4];
function tyreProfile(src, geo) {
  if (profiles.has(src.name)) return profiles.get(src.name);
  let tex = null;
  try {
    const img = src.map?.image;
    const W = img.width, H = img.height;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    const px = cx.getImageData(0, 0, W, H).data;
    const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const sum = new Float64Array(PROFILE_N * 2 * 5); // r, g, b, red, count per bin
    const pos = geo.attributes.position, uv = geo.attributes.uv, nor = geo.attributes.normal, idx = geo.index;
    const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], U = [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()];
    const N = new THREE.Vector3(), p = new THREE.Vector3(), u = new THREE.Vector2();
    // (the file's uvs are quantized: their offset and scale are the texture's transform)
    src.map.updateMatrix();
    const uvm = src.map.matrix;
    const B = [[1 / 3, 1 / 3], [0.7, 0.15], [0.15, 0.7], [0.15, 0.15], [0.45, 0.45], [0.45, 0.1], [0.1, 0.45]];
    const tris = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < tris; t++) {
      const ids = [0, 1, 2].map((k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k));
      ids.forEach((i, k) => { P[k].fromBufferAttribute(pos, i); U[k].fromBufferAttribute(uv, i); });
      N.fromBufferAttribute(nor, ids[0]);
      for (const [a, b] of B) {
        const c = 1 - a - b;
        p.set(0, 0, 0).addScaledVector(P[0], a).addScaledVector(P[1], b).addScaledVector(P[2], c);
        u.set(0, 0).addScaledVector(U[0], a).addScaledVector(U[1], b).addScaledVector(U[2], c).applyMatrix3(uvm);
        const bin = Math.round(((Math.hypot(p.y, p.z) - PROFILE_R[0]) / (PROFILE_R[1] - PROFILE_R[0])) * (PROFILE_N - 1));
        if (bin < 0 || bin >= PROFILE_N) continue;
        const row = N.x * Math.sign(p.x) > 0.3 ? 0 : 1;
        const x = Math.min(W - 1, Math.max(0, Math.floor((u.x - Math.floor(u.x)) * W)));
        const y = Math.min(H - 1, Math.max(0, Math.floor((u.y - Math.floor(u.y)) * H)));
        const o = (y * W + x) * 4, r = lin(px[o]), g = lin(px[o + 1]), bl = lin(px[o + 2]);
        const s = (row * PROFILE_N + bin) * 5;
        sum[s] += r; sum[s + 1] += g; sum[s + 2] += bl; sum[s + 3] += Math.min(1, Math.max(0, (r - Math.max(g, bl)) / 0.84)); sum[s + 4]++;
      }
    }
    const data = new Float32Array(PROFILE_N * 2 * 4);
    for (let row = 0; row < 2; row++) {
      let last = null;
      const fill = [];
      for (let i = 0; i < PROFILE_N; i++) {
        const s = (row * PROFILE_N + i) * 5;
        if (sum[s + 4]) last = [0, 1, 2, 3].map((k) => sum[s + k] / sum[s + 4]);
        fill.push(last);
      }
      // (radii with no samples take the nearest that has them)
      const first = fill.find(Boolean) ?? [0.03, 0.03, 0.03, 0];
      fill.forEach((v, i) => data.set(v ?? first, (row * PROFILE_N + i) * 4));
    }
    tex = new THREE.DataTexture(data, PROFILE_N, 2, THREE.RGBAFormat, THREE.FloatType);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
  } catch (e) {
    console.warn('car model: no speed blur for the tyre markings', e);
  }
  profiles.set(src.name, tex);
  return tex;
}

// The file's tyre materials with their compound markings recoloured: one per car (the player's:
// car.setCompound sets its colour), or one per source material for every AI car (each tyre mesh
// carries its colour, userData.tyreColor, as the code's AI tyres do)
const sharedTyres = new Map();
const SOFT = 0xd8261c; // the code's default compound colour (materials.js tyreMaterial)

/**
 * The file's tyre (its texture's markings are the soft compound's pure red) with the red in the
 * compound's colour: how red a texel is (red over the other channels, 0.84 for the full red in
 * linear) blends it towards the compound.
 */
function tyrePaint(car, src, geo) {
  const profile = tyreProfile(src, geo);
  const make = (perObject) => {
    const m = new THREE.MeshStandardNodeMaterial();
    m.name = src.name;
    const c = uniform(new THREE.Color(car.compound?.hex ?? SOFT));
    if (perObject) c.onObjectUpdate(({ object }) => object.userData.tyreColor ?? c.value);
    const t = texture(src.map);
    const red = t.r.sub(max(t.g, t.b)).div(0.84).clamp(0, 1);
    m.colorNode = mix(t.rgb, c, red);
    if (profile) {
      // spinning: the markings smeared round the wheel (tyreProfile), as the wheel speeds up
      const p = positionLocal; // (the wheel's frame: its origin the hub, x across)
      const at = vec2(length(p.yz).sub(PROFILE_R[0]).div(PROFILE_R[1] - PROFILE_R[0]).clamp(0, 1).mul((PROFILE_N - 1) / PROFILE_N).add(0.5 / PROFILE_N),
        mix(0.75, 0.25, step(0.3, normalLocal.x.mul(sign(p.x)))));
      const smear = texture(profile, at);
      const blur = uniform(0).onObjectUpdate(({ object }) => object.userData.spinBlur ?? 0);
      m.colorNode = mix(m.colorNode, mix(smear.rgb, c, smear.a), blur);
    }
    m.roughnessMap = src.roughnessMap;
    m.metalnessMap = src.metalnessMap;
    m.roughness = src.roughness;
    m.metalness = src.metalness;
    m.userData.compound = c;
    m.userData.assetShared = perObject;
    return m;
  };
  if (!car.ai) {
    const m = make(false);
    car.tyreMats.push(m);
    return m;
  }
  if (!sharedTyres.has(src.name)) sharedTyres.set(src.name, make(true));
  return sharedTyres.get(src.name);
}

const hinges = new Map(); // `${node name} ${x}` -> the leading edge there (shared by every car)

/**
 * Move a flap part's pivot (see HINGED) to the leading edge of the file's flap at the code
 * pivot's span station: its foremost point within 2 cm of that x. The part keeps its pose.
 */
function rehinge(part, name, meshes) {
  const x = part.position.x; // (a part's position is in its parent's car-frame inner group)
  const key = `${name} ${x}`;
  if (!hinges.has(key)) {
    const v = new THREE.Vector3();
    let best = null;
    meshes.forEach((o) => {
      const pos = o.geometry.attributes.position; // car frame (prepare)
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (Math.abs(v.x - x) < 0.02 && (!best || v.z > best.z)) best = v.clone();
      }
    });
    hinges.set(key, best && new THREE.Vector3(x, best.y, best.z));
  }
  const hinge = hinges.get(key);
  if (!hinge) return;
  const inner = part.children[0];
  // pivot P, inner offset -old: a point v sits at P + R (v - old); keep that with the new hinge
  const shift = hinge.clone().add(inner.position); // hinge - old, in the part's frame
  // its debris box (car.setDebrisBoxes: the centre in the part's frame) stays where it was: the
  // frame moves by shift (a fresh object: the box may be shared with a copy of the part)
  const d = part.userData.debris;
  if (d) part.userData.debris = { ...d, c: [d.c[0] - shift.x, d.c[1] - shift.y, d.c[2] - shift.z] };
  part.position.add(shift.applyQuaternion(part.quaternion));
  inner.position.copy(hinge).negate();
}

/**
 * The car's materials for the file's meshes: its team's livery on the painted ones (by each
 * node's `livery` extra and the source material's name), the file's own on the rest.
 */
/**
 * Bare carbon on the file's meshes: their painted parts carry no uvs (nothing textures them),
 * so the weave is projected in the car frame along the surface's main axis, ~5.5 mm a tow.
 */
function carbon() {
  const p = positionLocal.mul(180);
  const n = abs(normalLocal);
  const side = step(max(n.y, n.z), n.x); // facing sideways: the weave in the z-y plane
  const top = step(n.z, n.y).mul(side.oneMinus()); // facing up or down: z-x
  return carbonColor(mix(mix(vec2(p.x, p.y), vec2(p.z, p.x), top), vec2(p.z, p.y), side));
}

// The wings' sponsor decals are placed on the code-built car's parts, and the file's wings sit a
// little elsewhere (its rear wing well ahead of the code one, its front endplates shorter and
// higher). Each decal on one of these parts goes to the same place within the file node's bounds
// as it had within the code part's, shrunk as much as the file's part is smaller; x (across the
// car) stays, the spans being the same. The decal parts (teams' sponsors) and the nodes of each
// (a side decal is placed by the left one: it goes on both):
const DECAL_NODES = {
  frontEndplate: ['frontEndplateL'], frontMain: ['frontWing', 'frontWingL', 'frontWingR'], frontFlaps: ['frontFlapL', 'frontFlapR'],
  rearMain: ['rearWing'], rearFlap: ['rearFlap'], rearEndplate: ['rearEndplateL'],
};
const DECAL_FIT = 0.9;
// the axes of a decal's `at` by its facing, as decals.js projects it
const AT_AXES = { side: ['z', 'y'], rear: ['x', 'y'], top: ['x', 'z'] };

/** The bounds of a group's own meshes' vertices (not those of the parts it carries), or null. */
function ownBounds(group) {
  const box = new THREE.Box3();
  const walk = (o) => {
    for (const c of o.children) {
      if (c.userData.part) continue;
      if (c.isMesh) {
        c.geometry.boundingBox ?? c.geometry.computeBoundingBox();
        box.union(c.geometry.boundingBox);
      }
      walk(c);
    }
  };
  if (group) walk(group);
  return box.isEmpty() ? null : box;
}

/** Each wing decal of `car`'s team moved onto the file's part (see DECAL_NODES). */
function placeDecals(car, scene) {
  const all = car.team.sponsors ?? [];
  return all.map((d) => {
    const ids = DECAL_NODES[d.part];
    if (!ids) return d;
    const bounds = (groups) => groups.reduce((b, g) => { const o = ownBounds(g); return o ? (b ? b.union(o) : o) : b; }, null);
    const code = bounds(ids.map((id) => car.parts[id]).filter(Boolean));
    const file = bounds(ids.map((id) => ({ children: [scene.getObjectByName(id)].filter(Boolean) })));
    if (!code || !file) return d;
    const at = d.at.slice(), axes = AT_AXES[d.facing ?? 'side'];
    let k = 1;
    axes.forEach((ax, i) => {
      if (ax === 'x') return;
      const c0 = code.min[ax], c1 = code.max[ax], f0 = file.min[ax], f1 = file.max[ax];
      at[i] = f0 + ((at[i] - c0) / (c1 - c0)) * (f1 - f0);
      k = Math.min(k, (f1 - f0) / (c1 - c0));
    });
    // a side logo (the endplates'): as large as the team's own size if that fits on the file's
    // plate, else as large as fits, slid to where it fits (sideFit): shrunk with the part's
    // bounds, the rear endplates' logos came out too small to read, and clipped by its outline
    if ((d.facing ?? 'side') === 'side') {
      // (two logos on one part: each in its own share of the part's height, the higher one above)
      const mates = all.filter((o) => o.part === d.part && (o.facing ?? 'side') === 'side').sort((a, b) => b.at[1] - a.at[1]);
      const f = sideFit(ids.map((id) => scene.getObjectByName(id)).filter(Boolean), at, d.size, [mates.indexOf(d), mates.length]);
      if (f) return { ...d, at: f.at, size: d.size.map((s) => s * f.scale), ...(f.angle && { angle: f.angle }), on: { id: ids.join(' '), box: file } };
    }
    // a wing's top logo: where the part's top shows from above, flat and whole (topFit): projected
    // down onto the file's wing, a logo over its flaps' gaps and curled leading edges came out as
    // a few coloured blobs; none if nowhere fits
    if (d.facing === 'top') {
      const f = topFit(scene, ids, at, d.size.map((s) => s * k));
      return f && { ...d, at: f.at, size: d.size.map((s) => s * k * f.scale), on: { id: ids.join(' '), box: file } };
    }
    return { ...d, at, size: d.size.map((s) => s * k), on: { id: ids.join(' '), box: file } };
  }).filter(Boolean);
}

/**
 * Where a top decal of size `size` ([across x, along z]) goes on the named nodes `ids` of the
 * file, as large as fits up to that size and as near `at` ([x, z]) as it can: every TOP_CELL
 * square under it must show the nodes' up-facing surface from above (no other node over it),
 * within TOP_STEP of height across the decal. { at, scale }, or null if nothing fits.
 */
const TOP_CELL = 0.01, TOP_STEP = 0.04, TOP_REACH = 0.4;
const topCellsOf = new Map(); // node uuids -> { x0, z0, nx, nz, h } (h: the top's height, NaN hidden)
function topFit(scene, ids, at, size) {
  const own = ids.map((id) => scene.getObjectByName(id)).filter(Boolean);
  if (!own.length) return null;
  const key = own.map((n) => n.uuid).join();
  if (!topCellsOf.has(key)) {
    const box = new THREE.Box3();
    for (const nd of own) box.union(ownBounds(nd) ?? new THREE.Box3());
    const x0 = box.min.x, z0 = box.min.z;
    const nx = Math.ceil((box.max.x - x0) / TOP_CELL) + 1, nz = Math.ceil((box.max.z - z0) / TOP_CELL) + 1;
    const top = new Float32Array(nx * nz).fill(-Infinity), over = new Float32Array(nx * nz).fill(-Infinity);
    // each triangle into the cells whose centre it covers (and the one under its centre, for the small ones)
    const raster = (nd, into, up) => nd.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const count = idx ? idx.count : pos.count;
      const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], n = new THREE.Vector3(), e = new THREE.Vector3();
      for (let t = 0; t < count; t += 3) {
        for (let k = 0; k < 3; k++) P[k].fromBufferAttribute(pos, idx ? idx.getX(t + k) : t + k);
        const [a, b, c] = P;
        if (Math.max(a.x, b.x, c.x) < x0 || Math.min(a.x, b.x, c.x) > box.max.x || Math.max(a.z, b.z, c.z) < z0 || Math.min(a.z, b.z, c.z) > box.max.z) continue;
        n.subVectors(b, a).cross(e.subVectors(c, a)).normalize();
        if (up && n.y < 0.7) continue;
        const y = Math.max(a.y, b.y, c.y);
        const mark = (i, j) => { if (i >= 0 && j >= 0 && i < nx && j < nz) into[j * nx + i] = Math.max(into[j * nx + i], y); };
        const i0 = Math.ceil((Math.min(a.x, b.x, c.x) - x0) / TOP_CELL - 0.5), i1 = Math.floor((Math.max(a.x, b.x, c.x) - x0) / TOP_CELL - 0.5);
        const j0 = Math.ceil((Math.min(a.z, b.z, c.z) - z0) / TOP_CELL - 0.5), j1 = Math.floor((Math.max(a.z, b.z, c.z) - z0) / TOP_CELL - 0.5);
        const d = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
        if (d !== 0) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * TOP_CELL, pz = z0 + (j + 0.5) * TOP_CELL;
          const u = ((px - a.x) * (c.z - a.z) - (c.x - a.x) * (pz - a.z)) / d, v = ((b.x - a.x) * (pz - a.z) - (px - a.x) * (b.z - a.z)) / d;
          if (u >= 0 && v >= 0 && u + v <= 1) mark(i, j);
        }
        mark(Math.floor(((a.x + b.x + c.x) / 3 - x0) / TOP_CELL), Math.floor(((a.z + b.z + c.z) / 3 - z0) / TOP_CELL));
      }
    });
    for (const nd of own) raster(nd, top, true);
    for (const nd of scene.children) if (!own.includes(nd)) raster(nd, over, false);
    const h = new Float32Array(nx * nz).fill(NaN);
    for (let c = 0; c < h.length; c++) if (top[c] > -Infinity && over[c] < top[c]) h[c] = top[c];
    topCellsOf.set(key, { x0, z0, nx, nz, h });
  }
  const { x0, z0, nx, nz, h } = topCellsOf.get(key);
  const fits = (i0, j0, w, l) => {
    let lo = Infinity, hi = -Infinity;
    for (let j = j0; j < j0 + l; j++) for (let i = i0; i < i0 + w; i++) {
      const y = h[j * nx + i];
      if (!(y === y)) return false;
      lo = Math.min(lo, y); hi = Math.max(hi, y);
    }
    return hi - lo <= TOP_STEP;
  };
  for (let s = 1; s > 0.45; s -= 0.05) {
    const w = Math.ceil((size[0] * s) / TOP_CELL), l = Math.ceil((size[1] * s) / TOP_CELL);
    let best = null;
    for (let j = 0; j + l <= nz; j++) for (let i = 0; i + w <= nx; i++) {
      const x = x0 + (i + w / 2) * TOP_CELL, z = z0 + (j + l / 2) * TOP_CELL;
      const dist = Math.hypot(x - at[0], z - at[1]);
      if (dist > TOP_REACH || (best && dist >= best.dist) || !fits(i, j, w, l)) continue;
      best = { dist, at: [x, z], scale: s };
    }
    if (best) return { at: best.at, scale: best.scale };
  }
  return null;
}

/**
 * Where a side decal of size `size` ([along z, up y]) goes on the nodes' surface, as large as
 * fits up to that size: over the decal's length the part must cover its height at every z (the
 * part's height cut at each DECAL_SLICE along z, of which the decal takes DECAL_FIT), sliding along
 * the part from `at` ([z, y]) to where it fits largest (the nearest such place), and as near
 * `at`'s height as the part allows there; with `strips` decals on the part, within the
 * `strip`th share of its height from the top; turned to follow the part's slant if it has one.
 * { at, scale, angle }, or null if nothing fits.
 */
const DECAL_SLICE = 0.01;
const slicesOf = new Map(); // node uuids -> { z0, lo[], hi[] } (each file's own, shared)
function sideFit(nodes, at, size, [strip, strips] = [0, 1]) {
  const key = nodes.map((n) => n.uuid).join();
  if (!slicesOf.has(key)) {
    // the part's side-facing triangles cut at the middle of each slice: the height of the cut there
    const tris = [];
    for (const nd of nodes) nd.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const at = (i) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i);
      const count = idx ? idx.count : pos.count;
      const n = new THREE.Vector3(), e = new THREE.Vector3();
      for (let t = 0; t < count; t += 3) {
        const tri = [at(t), at(t + 1), at(t + 2)];
        // (only the faces a side logo is printed on: not the plate's rolled top or its edges)
        n.subVectors(tri[1], tri[0]).cross(e.subVectors(tri[2], tri[0])).normalize();
        if (Math.abs(n.x) > 0.8) tris.push(tri);
      }
    });
    if (!tris.length) return null;
    const zs = tris.flat().map((p) => p.z);
    const z0 = Math.min(...zs), n = Math.ceil((Math.max(...zs) - z0) / DECAL_SLICE) + 1;
    const lo = new Float32Array(n).fill(Infinity), hi = new Float32Array(n).fill(-Infinity);
    for (const t of tris) {
      const tz0 = Math.min(t[0].z, t[1].z, t[2].z), tz1 = Math.max(t[0].z, t[1].z, t[2].z);
      for (let i = Math.max(0, Math.ceil((tz0 - z0) / DECAL_SLICE - 0.5)); i < n; i++) {
        const z = z0 + (i + 0.5) * DECAL_SLICE;
        if (z > tz1) break;
        for (let e = 0; e < 3; e++) {
          const a = t[e], b = t[(e + 1) % 3];
          if ((a.z - z) * (b.z - z) > 0 || a.z === b.z) continue;
          const y = a.y + ((z - a.z) / (b.z - a.z)) * (b.y - a.y);
          lo[i] = Math.min(lo[i], y);
          hi[i] = Math.max(hi[i], y);
        }
      }
    }
    slicesOf.set(key, { z0, lo, hi });
  }
  const { z0, lo, hi } = slicesOf.get(key), n = lo.length;
  // the plate's slant (dy/dz of the middle of its height, least squares; none under 0.1), which
  // the decal follows: heights are measured from that slanted line (y - g z), along which a decal
  // of height h at angle t takes h / cos t and its length l takes l cos t along z
  const zi = (i) => z0 + (i + 0.5) * DECAL_SLICE;
  let sz = 0, sy = 0, szz = 0, szy = 0, c = 0;
  for (let i = 0; i < n; i++) {
    if (lo[i] > hi[i]) continue;
    const z = zi(i), y = (lo[i] + hi[i]) / 2;
    sz += z; sy += y; szz += z * z; szy += z * y; c++;
  }
  let g = c > 2 ? (c * szy - sz * sy) / (c * szz - sz * sz) : 0;
  if (!Number.isFinite(g) || Math.abs(g) < 0.1) g = 0;
  const angle = Math.atan(-g), cos = Math.cos(angle);
  // the height the part covers at every slice of [i0, i1], from the slanted line
  const band = (i0, i1) => {
    let a = -Infinity, b = Infinity;
    for (let i = i0; i <= i1; i++) {
      if (i < 0 || i >= n || lo[i] > hi[i]) return null;
      a = Math.max(a, lo[i] - g * zi(i));
      b = Math.min(b, hi[i] - g * zi(i));
    }
    if (b <= a) return null;
    const h = (b - a) / strips; // (this decal's share of the height: strip 0 the top)
    return [b - (strip + 1) * h, b - strip * h];
  };
  let best = null;
  for (let s = 1; s > 0.2 && !best; s -= 0.05) {
    const w = Math.ceil((size[0] * s * cos + size[1] * s * Math.abs(Math.sin(angle))) / DECAL_SLICE);
    const need = (size[1] * s) / cos;
    for (let i = 0; i + w <= n; i++) {
      const b = band(i, i + w - 1);
      if (!b || need > DECAL_FIT * (b[1] - b[0])) continue;
      const z = z0 + (i + w / 2) * DECAL_SLICE;
      if (best && Math.abs(z - at[0]) >= Math.abs(best.at[0] - at[0])) continue;
      const m = ((1 - DECAL_FIT) * (b[1] - b[0])) / 2, y = Math.min(b[1] - need / 2 - m, Math.max(b[0] + need / 2 + m, at[1] - g * z));
      best = { scale: s, at: [z, y + g * z], angle };
    }
  }
  return best;
}

/**
 * How much of each moved wing decal (placeDecals) lies within its file part's bounds, in the
 * plane it's projected in (1: all of it): the studio's &decalcheck=1.
 */
export function decalCover(d) {
  const axes = AT_AXES[d.facing ?? 'side'], { box } = d.on;
  let cover = 1;
  axes.forEach((ax, i) => {
    const c = d.at[i], h = d.size[i] / 2;
    cover *= Math.max(0, Math.min(c + h, box.max[ax]) - Math.max(c - h, box.min[ax])) / (2 * h);
  });
  return cover;
}

/**
 * The painted shell's regions, soft masks in the car frame (it is one material: which livery part
 * paints a point goes by where it is, not by which node it's in, so there's no stair-stepped seam
 * where the mesh was cut into parts along its triangles): the sidepods and the engine cover (the
 * rest is the monocoque's); the bare carbon (the floor, and the cockpit's inner walls: carbon deep
 * down, as on the real car, and the tub floor below the rim); and the lip (the top of those walls
 * beside the driver's head and shoulders, which the driver view looks along: the team's paint, but
 * no decals, as the monocoque's would show through from the outside).
 */
export function shellRegions({ sharp = 1 } = {}) {
  const p = positionLocal;
  // (sharp: each edge that many times as wide, about its middle)
  const edge = (a, b, x) => { const m = (a + b) / 2, h = ((b - a) / 2) * sharp; return smoothstep(m - h, m + h, x); };
  const band = (x, a, b, s) => edge(a - s, a + s, x).mul(edge(b + s, b - s, x));
  const sidepod = edge(0.25, 0.29, abs(p.x)).mul(band(p.z, -1.2, 0.55, 0.03)).mul(band(p.y, 0.115, 0.62, 0.02));
  const engine = edge(-0.13, -0.17, p.z).mul(sidepod.oneMinus());
  const floor = edge(0.125, 0.105, p.y).max(edge(-1.58, -1.62, p.z).mul(edge(0.31, 0.29, p.y)));
  const opening = band(p.z, 0.0, 0.85, 0.03).mul(edge(0.46, 0.5, p.y)).mul(edge(0.34, 0.3, abs(p.x)));
  const inward = edge(0.05, -0.15, normalLocal.x.mul(sign(p.x)));
  const lip = opening.mul(inward);
  const inside = opening.mul(inward.mul(edge(0.67, 0.63, p.y)).max(edge(0.64, 0.6, p.y)));
  return { sidepod, engine, lip, carbon: floor.max(inside) };
}

/**
 * The painted shell's paint (without the bare carbon): the team's monocoque, sidepod and engine
 * liveries in their regions (shellRegions), with their sponsor decals (none on the lip). `number`:
 * the race number ('' none: the livery texture's, tools/car-asset/bake-liveries.mjs); `around`:
 * the vertex attribute prefix around() reads (aroundAttributes: 'around' and, on the sidepods,
 * 'aroundPod'), or null for the surface normal; `sharp`: the regions' edges that many times as
 * wide (shellRegions). { node, textures }.
 */
export function shellPaint(team, { number = '', around = 'around', sharp = 1 } = {}) {
  const r = shellRegions({ sharp });
  const nodes = withRaceNumber(number, () => ({
    mono: withAroundFromNormal(() => team.body('monocoque'), around),
    side: withAroundFromNormal(() => team.body('sidepod'), around && `${around}Pod`),
    engine: withAroundFromNormal(() => team.body('engine'), around),
  }));
  let c = mix(nodes.mono, nodes.side, r.sidepod);
  c = mix(c, nodes.engine, r.engine);
  const decals = (team.sponsors ?? []).filter((s) => ['monocoque', 'sidepod', 'engine'].includes(s.part));
  if (!decals.length) return { node: c, textures: [] };
  const { node, textures } = applyDecals(c, decals);
  return { node: mix(node, c, r.lip), textures };
}

function painter(car, scene) {
  const team = car.team, W = team.wings, kit = car.liveryKit;
  const cache = new Map();
  const once = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const sponsors = (car.assetDecals = placeDecals(car, scene));
  // paint with the decals of several of the code-built car's parts (a file mesh can span
  // what are separate parts there)
  const decorated = (base, partsOf, finish = team.finish) => {
    const decals = sponsors.filter((s) => partsOf.includes(s.part));
    if (!decals.length) return liveryMaterial(base, finish);
    const { node, textures } = applyDecals(base, decals);
    car.textures.push(...textures);
    return liveryMaterial(node, finish);
  };
  const solid = (hex, partsOf = []) => (hex == null ? decorated(carbon(), partsOf, CARBON_FINISH) : decorated(tint(hex), partsOf));
  // the car's solid paint; its bare carbon (null) with the projected weave
  const plain = (hex) => (hex == null ? once('carbon', () => liveryMaterial(carbon(), CARBON_FINISH)) : kit.paint(hex));

  // The painted shell is one material, painted from the team's livery texture (liveryOf), with
  // the car's own race number drawn over it (the team's paint layers that draw it, in their livery
  // part's region) and the bare carbon of the floor and the cockpit's inner walls. If the texture
  // didn't load, the livery is painted in the shader instead (shellPaint, by the surface normal).
  const bodywork = () => {
    const r = shellRegions();
    const l = liveryOf(car);
    if (!l.ok) {
      const { node, textures } = shellPaint(team, { number: kit.raceNumber, around: null });
      car.textures.push(...textures);
      return liveryMaterial(mix(node, carbon(), r.carbon), team.finish);
    }
    let c = texture(l.tex, uv()).rgb;
    const own = SOURCE_LIVERY[team.id]?.number;
    if (own) {
      // the source's own artwork: only the car's number over it, where the artwork leaves room
      const n = withRaceNumber(kit.raceNumber, () => withAroundFromNormal(() => noseNumber(RACE_NUMBER, own.z)));
      return liveryMaterial(mix(mix(c, tint(own.ink), n.mul(r.sidepod.oneMinus()).mul(r.engine.oneMinus())), carbon(), r.carbon), team.finish);
    }
    const weight = { monocoque: r.sidepod.oneMinus().mul(r.engine.oneMinus()), sidepod: r.sidepod.mul(r.engine.oneMinus()), engine: r.engine };
    for (const [part, w] of Object.entries(weight)) {
      const { layers } = withRaceNumber(kit.raceNumber, () => withNumberLayers(() => withAroundFromNormal(() => team.body(part))));
      for (const [hex, mask] of layers) c = mix(c, tint(hex), mask.clamp(0, 1).mul(w));
    }
    return liveryMaterial(mix(c, carbon(), r.carbon), team.finish);
  };

  // a wheel's paint (a solid colour, or the file's texture `src` for null) with the team's ring
  // (colors.wheelRing, as the code-built car's covers have) from r0 to r1 m round the hub, on
  // the outward faces (a wheel node's origin is its hub, x across)
  const wheelPaint = (hex, r0, r1, src = null) => {
    const ring = team.colors.wheelRing;
    if (ring == null) return hex == null ? src : plain(hex);
    const p = positionLocal, r = vec2(p.y, p.z).length();
    const mask = smoothstep(r0 - 0.002, r0 + 0.002, r).mul(smoothstep(r1 + 0.002, r1 - 0.002, r))
      .mul(smoothstep(0.5, 0.75, normalLocal.x.mul(sign(p.x))));
    const base = hex == null ? texture(src.map).rgb : tint(hex);
    const m = liveryMaterial(mix(base, tint(ring), mask), hex == null ? { roughness: 0.4, metalness: 0.5, clearcoat: 0.3 } : team.finish);
    return m;
  };

  // a team with the source model's own livery: its parts painted from the source's textures,
  // by source material (the flaps' inboard ends are the front wing's)
  const sourced = sourceLiveryOf(car);
  const sourcePaint = (name) => {
    const key = name.replace(/^paint_/, '').replace(/_(top)?flap$/, '');
    const l = sourced?.[key];
    return l?.ok ? once(`source ${key}`, () => liveryMaterial(texture(l.tex, uv()).rgb, team.finish)) : null;
  };

  return (livery, src, node) => {
    const name = src.name ?? '';
    const fromSource = sourced && livery !== 'monocoque' && livery !== 'sidepod' && livery !== 'engine' && livery !== 'floor' && sourcePaint(name);
    if (fromSource) {
      if (src.side === THREE.DoubleSide) fromSource.side = THREE.DoubleSide;
      return fromSource;
    }
    switch (livery) {
      case 'monocoque': case 'sidepod': case 'engine': case 'floor':
        return once('bodywork', bodywork);
      case 'halo': return once('halo', () => (team.colors.halo == null ? plain(null) : liveryMaterial(tint(team.colors.halo), HALO_FINISH)));
      case 'mirror': return car.mirrorPaint;
      case 'headrest': return once('headrest', () => plain(0x17181a));
      case 'frontWing':
        // by part, as the code-built car paints them: the main plane, the flaps and the endplates,
        // each with the small brackets on it (the file's own flap material is only those)
        if (node.startsWith('frontEndplate')) return once('frontEndplate', () => solid(W.frontEndplate, ['frontEndplate']));
        // the flaps: the top element in the team's top-flap colour (markTopFlap)
        if (node.startsWith('frontFlap')) return once('frontFlaps', () => (W.frontTopFlap === W.frontFlaps ? solid(W.frontFlaps, ['frontFlaps'])
          : decorated(mix(W.frontFlaps == null ? carbon() : tint(W.frontFlaps), W.frontTopFlap == null ? carbon() : tint(W.frontTopFlap), attribute('topFlap', 'float')),
            ['frontFlaps'], W.frontFlaps == null && W.frontTopFlap == null ? CARBON_FINISH : team.finish)));
        // the flaps' inboard ends, which the build leaves with the centre section, as the flaps
        if (name === 'paint_front_wing_topflap') return once('frontTopFlapEnd', () => solid(W.frontTopFlap, ['frontFlaps']));
        if (name === 'paint_front_wing_flap') return once('frontFlapEnd', () => solid(W.frontFlaps, ['frontFlaps']));
        return once('frontMain', () => solid(W.frontMain, ['frontMain']));
      case 'rearWing':
        if (!name.includes('rear_wing')) return src;
        // the swan neck in the main plane's colour, without the wing's sponsor decals
        if (node === 'rearWingMount') return once('rearMount', () => solid(W.rearMain));
        if (node.startsWith('rearEndplate')) return once('rearEndplate', () => solid(W.rearEndplate, ['rearEndplate']));
        if (node === 'rearFlap') return once('rearFlap', () => solid(W.rearFlap, ['rearFlap']));
        return once('rearWing', () => solid(W.rearMain, ['rearMain']));
      default:
        if (name.includes('wheel_cover')) return once('cover', () => wheelPaint(team.colors.wheelCover ?? 0x111111, 0.17, 0.195));
        // the front rims (no covers in 2026): the team's ring round the lip's outer face
        if (name === 'wheel_rim' && node.startsWith('wheelF')) return once('rim', () => wheelPaint(null, 0.192, 0.215, src));
        return src;
    }
  };
}
