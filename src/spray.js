// Spray behind cars in the rain (?rain=1, #139 item 4): a soft plume off each rear tyre.
//  - One InstancedMesh of puffs for the whole grid (High 24 per car, Low 10; room for 24 cars). Every puff has
//    a fixed seed and lives on a loop (about 0.45 s): it starts at a rear tyre and, as it ages, streams back
//    along the car's heading, rises, spreads, and fades. The loop is in the vertex shader (`time`); the CPU only
//    writes each car's position, heading and a strength per frame (a small instanced attribute), so a car is
//    ~24 puffs and no per-particle work.
//  - A puff is a camera-facing disc (turned about the vertical axis, so it stays upright), alpha-blended,
//    depth-tested, fogged, dimmer at night. Cars beyond RANGE metres, slower than ~80 km/h or in the air (0.15 m)
//    are skipped (strength 0 collapses the puff to nothing).
//  - Lives here, not in car.js: it reads the physics states the race already holds.
import * as THREE from 'three/webgpu';
import {
  attribute, float, vec3, vec4, uv, mix, normalize, cross, length, smoothstep, positionGeometry, cameraPosition, time, sin, cos,
} from 'three/tsl';
import { MOBILE } from './quality.js';
import { nightU } from './night.js';

const CARS = 24, PER = MOBILE ? 10 : 24;
const RANGE = MOBILE ? 40 : 80;
const MIN_SPEED = 22, FULL_SPEED = 60; // m/s: starts at ~80 km/h, full by ~215
const REAR = -1.65, HALF_TRACK = 0.8; // the rear axle and the half-track (CAR_DIMS), m
const LOOP = 0.45; // s

export class Spray {
  constructor() {
    const n = CARS * PER;
    const geo = new THREE.PlaneGeometry(1, 1);
    const seed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      seed[i * 3] = (i % PER) / PER + Math.random() / PER; // the phase, spread evenly over the loop
      seed[i * 3 + 1] = i % 2; // left or right tyre
      seed[i * 3 + 2] = Math.random();
    }
    this.pose = new Float32Array(n * 4); // x, z, yaw, strength (per puff: its car's)
    this.height = new Float32Array(n);
    geo.setAttribute('spraySeed', new THREE.InstancedBufferAttribute(seed, 3));
    this.poseAttr = new THREE.InstancedBufferAttribute(this.pose, 4);
    this.heightAttr = new THREE.InstancedBufferAttribute(this.height, 1);
    geo.setAttribute('sprayPose', this.poseAttr);
    geo.setAttribute('sprayGround', this.heightAttr);

    const s = attribute('spraySeed', 'vec3'), pose = attribute('sprayPose', 'vec4'), ground = attribute('sprayGround', 'float');
    const k = pose.w; // strength 0..1
    const age = s.x.add(time.div(LOOP)).fract();
    const yaw = pose.z;
    const fwd = vec3(sin(yaw), 0, cos(yaw)), right = vec3(cos(yaw), 0, sin(yaw).negate());
    const speedLen = k.mul(FULL_SPEED - MIN_SPEED).add(MIN_SPEED); // ~speed, for the plume's length
    // the two jets converge and widen with age, so behind the diffuser they merge into one wall of mist
    const sideOff = s.y.mul(2).sub(1).mul(float(HALF_TRACK).mul(float(1).sub(age.mul(0.85)))).add(s.z.sub(0.5).mul(age).mul(3.2));
    const back = float(REAR - 0.3).sub(age.mul(speedLen.mul(0.1).add(2.5)));
    const rise = float(0.1).add(age.mul(float(0.55).add(s.z.mul(0.45)))); // up to about the rear wing (~1 m)
    const centre = vec3(pose.x, ground.add(rise), pose.y).add(right.mul(sideOff)).add(fwd.mul(back));
    const toEye = centre.sub(cameraPosition);
    const dist = length(toEye);
    const face = normalize(cross(vec3(0, 1, 0), toEye)); // across the view, horizontal
    const size = float(0.5).add(age.mul(float(1.3).add(s.z.mul(0.6)))).mul(k.greaterThan(0.001).select(float(1), float(0)));
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mat.positionNode = centre.add(face.mul(positionGeometry.x.mul(size))).add(vec3(0, 1, 0).mul(positionGeometry.y.mul(size)));
    const r = length(uv().sub(0.5)).mul(2);
    const puff = smoothstep(1.0, 0.0, r).pow(1.6);
    const life = smoothstep(0.0, 0.12, age).mul(float(1).sub(age).pow(1.4));
    const alpha = puff.mul(life).mul(k.mul(0.4)).mul(smoothstep(1.0, 3.0, dist));
    mat.colorNode = vec4(vec3(0.74, 0.78, 0.84).mul(mix(float(1), float(0.22), nightU)), alpha);

    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    const id = new THREE.Matrix4();
    for (let i = 0; i < n; i++) this.mesh.setMatrixAt(i, id);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
  }

  /** `states`: the physics of every car (position {x,z}, yaw, speed, height, air); `eye`: the camera position. */
  /** `water` (0..1): how wet the ground is: a dry road throws no spray. */
  update(states, eye, water = 1) {
    const wf = Math.min(1, Math.max(0, (water - 0.25) / 0.45));
    const pose = this.pose, hgt = this.height;
    for (let c = 0; c < CARS; c++) {
      const p = states[c];
      let k = 0, x = 0, z = 0, yaw = 0, h = 0;
      if (p) {
        x = p.position.x; z = p.position.z; yaw = p.yaw; h = p.height ?? 0;
        const d = Math.hypot(x - eye.x, z - eye.z);
        const v = Math.abs(p.speed);
        const fast = Math.min(1, Math.max(0, (v - MIN_SPEED) / (FULL_SPEED - MIN_SPEED)));
        const near = Math.min(1, Math.max(0, (RANGE - d) / (RANGE * 0.25)));
        const grounded = (p.air ?? 0) > 0.15 ? 0 : 1;
        k = fast * near * grounded * wf;
      }
      for (let j = 0; j < PER; j++) {
        const i = (c * PER + j) * 4;
        pose[i] = x; pose[i + 1] = z; pose[i + 2] = yaw; pose[i + 3] = k;
        hgt[c * PER + j] = h;
      }
    }
    this.poseAttr.needsUpdate = true;
    this.heightAttr.needsUpdate = true;
  }
}
