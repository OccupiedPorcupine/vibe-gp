// The livery bake's page (tools/car-asset/bake-liveries.mjs drives it in headless Chrome): each
// team's painted shell livery (src/carAsset.js shellPaint) drawn into the model's uv layout.
//
// The shell (the main body's paint as it is before the decimation, with its uvs: build.mjs
// --bake-mesh) is drawn with every vertex placed at its uv, so each texel gets the paint of the
// point of the car it maps to; its dense surface gives the livery smooth edges (aroundAttributes).
// Drawn at SUPER times the size and averaged down, so the edges are antialiased; then each uv
// island's colour is spread DILATE texels out past its edge, so mipmapping and filtering don't
// pull in the background at the seams.
//
// window.bake(teamId, sizes) -> { [size]: base64 WebP } once window.__bakeReady.
import * as THREE from 'three/webgpu';
import { uv, vec4 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { teamById } from '../../src/teams.js';
import { shellPaint, aroundAttributes } from '../../src/carAsset.js';
import { withSharpEdges } from '../../src/teams/livery.js';

const SUPER = 2;
const SHARP = 0.3; // the paint's edges this soft as in the shader (src/teams/livery.js withSharpEdges)
const DILATE = 16;
const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGPURenderer({ antialias: false, forceWebGL: q.has('webgl') });
await renderer.init();
const gltf = await new GLTFLoader().loadAsync(q.get('shell') ?? '/__bake/shell.glb');
const meshes = [];
gltf.scene.traverse((o) => o.isMesh && meshes.push(o));
for (const m of meshes) {
  // plain floats (the WebGPU backend's pipelines want them) and positions in the car frame
  m.updateWorldMatrix(true, false);
  m.geometry.applyMatrix4(m.matrixWorld);
  m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); m.updateMatrixWorld(true);
  m.frustumCulled = false;
}
const t0 = performance.now();
aroundAttributes(meshes);
const aroundMs = performance.now() - t0;
const scene = new THREE.Scene();
for (const m of meshes) scene.add(m);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const half = new Float32Array(1);
const halfInt = new Uint32Array(half.buffer);
const fromHalf = (h) => {
  const e = (h >> 10) & 31, f = h & 1023, s = h & 32768 ? -1 : 1;
  return e === 0 ? s * 2 ** -14 * (f / 1024) : e === 31 ? (f ? NaN : s * Infinity) : s * 2 ** (e - 15) * (1 + f / 1024);
};
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** The team's livery at `size` px: linear RGB and coverage, float, rows from the top (v = 0). */
async function render(team, size) {
  const n = size * SUPER;
  const rt = new THREE.RenderTarget(n, n, { type: THREE.HalfFloatType, depthBuffer: false });
  const { node, textures } = withSharpEdges(SHARP, () => shellPaint(team, { sharp: SHARP }));
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
  mat.colorNode = node;
  // each vertex at its uv: x right, v down from the top
  mat.vertexNode = vec4(uv().x.mul(2).sub(1), uv().y.mul(-2).add(1), 0, 1);
  for (const m of meshes) m.material = mat;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, camera);
  const px = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, n, n);
  renderer.setRenderTarget(null);
  rt.dispose(); mat.dispose();
  for (const t of textures) t.dispose();
  const flip = renderer.backend.isWebGLBackend; // WebGL reads rows from the bottom
  const out = new Float32Array(size * size * 4);
  const get = px instanceof Uint16Array ? fromHalf : (v) => v;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < SUPER; j++) for (let i = 0; i < SUPER; i++) {
      const row = flip ? n - 1 - (y * SUPER + j) : y * SUPER + j;
      const k = (row * n + x * SUPER + i) * 4, w = Math.min(1, Math.max(0, get(px[k + 3])));
      r += get(px[k]) * w; g += get(px[k + 1]) * w; b += get(px[k + 2]) * w; a += w;
    }
    const o = (y * size + x) * 4;
    if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
    out[o + 3] = a / (SUPER * SUPER);
  }
  return out;
}

/** Spread each island's colour DILATE texels out into the uncovered texels round it. */
function dilate(img, size) {
  let cov = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) cov[i] = img[i * 4 + 3] > 0 ? 1 : 0;
  for (let pass = 0; pass < DILATE; pass++) {
    const next = cov.slice();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (cov[i]) continue;
      let r = 0, g = 0, b = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const j = yy * size + xx;
        if (!cov[j]) continue;
        r += img[j * 4]; g += img[j * 4 + 1]; b += img[j * 4 + 2]; c++;
      }
      if (c) { img[i * 4] = r / c; img[i * 4 + 1] = g / c; img[i * 4 + 2] = b / c; next[i] = 1; }
    }
    cov = next;
  }
  return img;
}

/** Half the size, 2 x 2 texels averaged. */
function halve(img, size) {
  const h = size / 2, out = new Float32Array(h * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 4; c++) {
    const k = (a, b) => ((y * 2 + b) * size + x * 2 + a) * 4 + c;
    out[(y * h + x) * 4 + c] = (img[k(0, 0)] + img[k(1, 0)] + img[k(0, 1)] + img[k(1, 1)]) / 4;
  }
  return out;
}

async function webp(img, size, quality) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const data = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    for (let k = 0; k < 3; k++) data.data[i * 4 + k] = Math.round(Math.min(1, Math.max(0, toSrgb(img[i * 4 + k]))) * 255);
    data.data[i * 4 + 3] = 255;
  }
  g.putImageData(data, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/webp', quality));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The team's livery as WebP at each of `sizes` (descending powers of two). */
window.bake = async (id, sizes, quality = 0.9) => {
  const team = teamById(id);
  let size = sizes[0];
  let img = dilate(await render(team, size), size);
  const out = {};
  for (const s of sizes) {
    while (size > s) { img = halve(img, size); size /= 2; }
    out[s] = await webp(img, s, quality);
  }
  return out;
};
window.__bakeReady = { adapter: renderer.backend.isWebGLBackend ? 'webgl' : 'webgpu', vertices: meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0), aroundMs };
