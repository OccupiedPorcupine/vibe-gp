// Falling rain (?rain=1, #139 item 3): one InstancedMesh of thin streaks in a box around the camera.
//  - Everything happens in the vertex shader: each streak has a fixed random seed; its horizontal place wraps
//    round the camera on a 24 m grid (so the drops stay put in the world and stream past a moving car) and its
//    height cycles down a 12 m column at FALL m/s. Nothing is updated per frame (the `time` node and the
//    camera position do it), so it costs one draw call and no CPU.
//  - Each streak is a quad turned about its own axis to face the eye, wider with distance so it stays about a
//    pixel wide and doesn't flicker, and faded at the ends of its fall, at the edge of the box and up close.
//  - Alpha-blended, depth-tested and fogged like the scene (so the haze eats the far ones); dimmer at night.
//  - High 1500 streaks, Low 500.
import * as THREE from 'three/webgpu';
import {
  attribute, float, vec3, vec4, uv, mix, mod, normalize, cross, length, abs, smoothstep, positionGeometry, cameraPosition, time,
} from 'three/tsl';
import { MOBILE } from './quality.js';
import { nightU } from './night.js';
import { rainI } from './materials.js';

const COUNT = MOBILE ? 500 : 1500;
const SIDE = 24, HEIGHT = 12, FALL = 11, LENGTH = 0.55;

export function buildRain() {
  const geo = new THREE.PlaneGeometry(1, 1);
  const seed = new Float32Array(COUNT * 3);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 3));
  const s = attribute('seed', 'vec3');

  const rx = mod(s.x.mul(SIDE).sub(cameraPosition.x).add(SIDE / 2), float(SIDE)).sub(SIDE / 2);
  const rz = mod(s.z.mul(SIDE).sub(cameraPosition.z).add(SIDE / 2), float(SIDE)).sub(SIDE / 2);
  const fall = mod(s.y.mul(HEIGHT).sub(time.mul(FALL)), float(HEIGHT)); // 0..HEIGHT, falling
  const centre = vec3(cameraPosition.x.add(rx), cameraPosition.y.sub(2).add(fall), cameraPosition.z.add(rz));
  const dir = normalize(vec3(0.12, -1, 0.05)); // a little wind
  const toEye = centre.sub(cameraPosition);
  const dist = length(toEye);
  const side = normalize(cross(dir, normalize(toEye)));
  const width = float(0.006).add(dist.mul(0.0016));
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.positionNode = centre.add(dir.mul(positionGeometry.y.mul(LENGTH))).add(side.mul(positionGeometry.x.mul(width)));
  const hd = length(vec3(rx, 0, rz));
  const fade = smoothstep(0.0, 1.5, fall).mul(smoothstep(float(HEIGHT), float(HEIGHT - 1.5), fall))
    .mul(smoothstep(float(SIDE / 2), float(SIDE / 2 - 4), hd)).mul(smoothstep(0.8, 2.5, dist));
  const across = float(1).sub(abs(uv().x.mul(2).sub(1)).pow(2.0)); // soft edges across the streak
  const along = smoothstep(0.0, 0.3, uv().y).mul(smoothstep(1.0, 0.7, uv().y)); // and a tapered head and tail
  const level = mix(float(1), float(0.5), nightU);
  // intensity: each streak has its own threshold, so a drizzle shows a thin share of them (the count stays fixed)
  const h = s.x.mul(37.7).add(s.z.mul(91.3)).fract();
  const vis = rainI.mul(1.25).sub(h).mul(6).clamp(0, 1).mul(mix(float(0.65), float(1), rainI));
  mat.colorNode = vec4(vec3(0.62, 0.66, 0.72).mul(level), fade.mul(across).mul(along).mul(vis).mul(0.8));

  const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
  const id = new THREE.Matrix4();
  for (let i = 0; i < COUNT; i++) mesh.setMatrixAt(i, id);
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  mesh.castShadow = mesh.receiveShadow = false;
  return mesh;
}
