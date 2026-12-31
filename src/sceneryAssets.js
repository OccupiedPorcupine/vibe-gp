// Textures for the scenery that come from files (public/scenery/, built by tools/scenery-asset/):
// loaded once, on the first ask, through <img> (THREE.TextureLoader), which the Pages build's
// Content Security Policy allows (img-src 'self').
import * as THREE from 'three/webgpu';

const BASE = (typeof import.meta.env !== 'undefined' && import.meta.env.BASE_URL) || '/';

let crowd;

/**
 * The crowd's impostor atlas (src/crowdAtlas.js has its layout): { albedo, mask, ready }, the
 * textures at once (empty until loaded) and `ready`, a promise of whether both loaded. Null where
 * there's no page to load them in (the Node scripts).
 */
export function crowdTextures() {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return null;
  if (crowd) return crowd;
  const loader = new THREE.TextureLoader();
  const load = (name, srgb) => {
    let tex;
    const p = new Promise((resolve, reject) => {
      tex = loader.load(`${BASE}scenery/${name}`, resolve, undefined, reject);
    });
    tex.flipY = false; // (row 0 at v = 0, the same in both backends)
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 4;
    return { tex, p };
  };
  const albedo = load('crowd-albedo.webp', true), mask = load('crowd-mask.webp', false);
  const ready = Promise.all([albedo.p, mask.p]).then(() => true, (e) => {
    console.warn('the crowd atlas didn\'t load: the stands stay empty', e);
    return false;
  });
  crowd = { albedo: albedo.tex, mask: mask.tex, ready };
  return crowd;
}

let stands;

/**
 * The grandstands' surface textures (tools/scenery-asset/stands/): { roof, concrete, ready }, each
 * RGB a colour detail around mid-grey and A a height map, repeating; `ready` a uniform that turns
 * from 0 to 1 once both are in (the materials leave them out until then). Null in the Node scripts.
 */
export function standTextures(uniform) {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return null;
  if (stands) return stands;
  const loader = new THREE.TextureLoader();
  const ready = uniform(0);
  const load = (name) => {
    let tex;
    const p = new Promise((resolve, reject) => {
      tex = loader.load(`${BASE}scenery/${name}`, resolve, undefined, reject);
    });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return { tex, p };
  };
  const roof = load('stand-roof.webp'), concrete = load('stand-concrete.webp');
  Promise.all([roof.p, concrete.p]).then(() => { ready.value = 1; }, (e) => console.warn('the grandstand textures didn\'t load: plain surfaces', e));
  stands = { roof: roof.tex, concrete: concrete.tex, ready };
  return stands;
}
