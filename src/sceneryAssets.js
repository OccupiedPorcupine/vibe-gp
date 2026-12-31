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
