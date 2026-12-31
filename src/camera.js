// Camera rig with a few classic racing views.
import * as THREE from 'three/webgpu';

const MODES = ['chase', 'far', 'cockpit', 'driver', 'tv'];
// The driver's helmet cam (body frame: +Z forward, +Y up): the eye where a seated driver's
// is, low in the cockpit and under the halo, so the hoop runs along the top of the view, its
// centre pillar drops down the middle and both front tyres and mirrors sit at the sides. The
// look is ~10 degrees down, as a seated driver's is, over the wheel to the road ahead.
// fov: vertical, degrees (16:9 gives ~89 across, as a real onboard); speedFov: how much it
// widens at speed (less than the outside views: the cockpit framing stays put).
// codeLift: the code-built car (?car=code, or until the model file is in) has its halo's hoop
// higher over the driver: the eye sits that much higher in it, so the hoop still shows.
export const DRIVER_CAM = { eye: [0, 0.755, -0.03], look: [0, -2.8, 20], fov: 58, speedFov: 5, codeLift: 0.05 };
// The T-cam (body frame): high over the airbox and a little behind it, looking a few degrees down,
// so the halo is a low arc across the bottom of the view with the nose and front wing showing
// over its front, and the mirrors clear of the corners.
const TCAM = { pos: [0, 1.5, -0.75], look: [0, -0.4, 20] };
// the chase cams follow a car into the air a little behind, like a TV camera operator
const AIR_FOLLOW = 3; // 1/s

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.modeIndex = 0;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.initialised = false;
    this.baseFov = camera.fov;
    this.air = 0; // the car's height in the air, as the chase cams follow it (lagging)
    this.up = new THREE.Vector3(0, 1, 0); // the onboard cams' up: the car's, in the air
    this._m = new THREE.Matrix4();
  }

  get mode() {
    return MODES[this.modeIndex];
  }

  next() {
    this.modeIndex = (this.modeIndex + 1) % MODES.length;
    this.initialised = false;
  }

  /** @param car physics state; @param visual the Car whose body the driver view rides on */
  update(car, dt, visual) {
    const cam = this.camera;
    const { x, z } = car.position;
    const y = car.height ?? 0; // road height under the car
    const air = car.air ?? 0; // and how far above it the car is
    // the chase cams' share of it: catching up, not snapping (straight there on a new view)
    this.air = this.initialised ? this.air + (air - this.air) * (1 - Math.exp(-AIR_FOLLOW * dt)) : air;
    const yaw = car.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const speed = Math.abs(car.speed);

    let targetPos, targetLook, stiffness;
    switch (this.mode) {
      case 'chase':
      case 'far': {
        const far = this.mode === 'far';
        const back = (far ? 10 : 6.2) + speed * 0.012;
        const up = far ? 3.6 : 2.0;
        // Smooth the camera's *angle* around the car (not its position) so it
        // never falls behind at speed; swing slightly toward the slide direction.
        const vl = Math.hypot(car.vel.x, car.vel.z);
        const velYaw = vl > 3 ? Math.atan2(car.vel.x, car.vel.z) : yaw;
        const wantYaw = yaw + angleDiff(velYaw, yaw) * 0.35;
        if (this.camYaw === undefined || !this.initialised) this.camYaw = wantYaw;
        this.camYaw += angleDiff(wantYaw, this.camYaw) * (1 - Math.exp(-(far ? 4 : 6) * dt));
        const dx = Math.sin(this.camYaw), dz = Math.cos(this.camYaw);
        // heights follow the road: never below the road behind the car (cresting a hill
        // downwards), and the look point rides the slope ahead
        const T = this.track;
        const hBack = T ? T.heightAt(car.trackS - back, car.lateral) : y;
        const hAhead = T ? T.heightAt(car.trackS + 4, car.lateral) : y;
        // in the air the camera rises after the car, and looks at where the car is now
        targetPos = new THREE.Vector3(x - dx * back, Math.max(y, hBack) + up + this.air, z - dz * back);
        targetLook = new THREE.Vector3(x + fx * 4, hAhead + 0.9 + air, z + fz * 4);
        stiffness = 1000; // already smoothed via camYaw
        break;
      }
      case 'cockpit': {
        // T-cam: mounted on top of the airbox, looking over the halo. It follows the road's
        // slope and the whole car's turn in the air, not the body's pitch/roll on its springs
        const chassis = visual.tilt ?? visual.group;
        chassis.updateWorldMatrix(true, false);
        targetPos = chassis.localToWorld(new THREE.Vector3(...TCAM.pos));
        targetLook = chassis.localToWorld(new THREE.Vector3(...TCAM.look));
        stiffness = 1000; // rigidly mounted
        break;
      }
      case 'driver': {
        // helmet cam: at the driver's eyes (the helmet is hidden), pitching/rolling with
        // the chassis, looking over the steering wheel, with the halo above, its slim
        // centre pillar ahead and both mirrors at the edges of the view
        const body = visual.body;
        body.updateWorldMatrix(true, false);
        const lift = visual.assetSkinned ? 0 : DRIVER_CAM.codeLift;
        targetPos = body.localToWorld(new THREE.Vector3(...DRIVER_CAM.eye).setY(DRIVER_CAM.eye[1] + lift));
        targetLook = body.localToWorld(new THREE.Vector3(...DRIVER_CAM.look).setY(DRIVER_CAM.look[1] + lift));
        stiffness = 1000;
        break;
      }
      case 'tv': {
        // (looks at the car, in the air too)
        // fixed trackside cameras: use whichever spot is closest to the car
        let best = null, bestD = Infinity;
        for (const c of this.tvCams || []) {
          const d = (c.x - x) ** 2 + (c.z - z) ** 2;
          if (d < bestD) { bestD = d; best = c; }
        }
        if (best !== this.tvCam) { this.tvCam = best; this.initialised = false; }
        targetPos = best ? new THREE.Vector3(best.x, best.y, best.z) : new THREE.Vector3(x + 30, y + 10, z);
        targetLook = new THREE.Vector3(x, y + air + 0.5, z);
        stiffness = 1000;
        break;
      }
    }

    if (!this.initialised) {
      this.pos.copy(targetPos);
      this.look.copy(targetLook);
      this.initialised = true;
    }
    const k = 1 - Math.exp(-stiffness * dt);
    this.pos.lerp(targetPos, k);
    this.look.lerp(targetLook, Math.min(1, k * 1.6));
    cam.position.copy(this.pos);
    // onboard, the horizon tilts as the car turns over in the air (on the ground the car's
    // up is the road's, as before). Built here rather than through camera.up, which the
    // free cam's lookAt shares
    const onboard = this.mode === 'cockpit' || this.mode === 'driver';
    const tilt = onboard ? visual?.tilt : null;
    if (tilt && (tilt.rotation.x || tilt.rotation.z)) {
      tilt.updateWorldMatrix(true, false);
      this.up.set(0, 1, 0).transformDirection(tilt.matrixWorld);
      cam.quaternion.setFromRotationMatrix(this._m.lookAt(this.pos, this.look, this.up));
    } else cam.lookAt(this.look);

    // speed sensation: widen FOV a little at speed (not in TV view)
    const driver = this.mode === 'driver';
    const base = driver ? DRIVER_CAM.fov : this.baseFov;
    const fovTarget = this.mode === 'tv' ? 35 : base + Math.min(speed / 90, 1) * (driver ? DRIVER_CAM.speedFov : 14);
    cam.fov += (fovTarget - cam.fov) * (1 - Math.exp(-4 * dt));
    // shake on wall impacts / kerbs
    const rough = { kerb: 0.015, gravel: 0.03, sausage: 0.05 }[car.surface] ?? 0;
    if (car.wallHit > 0.05 || rough) {
      const amt = car.wallHit * 0.15 + rough * Math.min(speed / 30, 1);
      cam.position.x += (Math.random() - 0.5) * amt;
      cam.position.y += (Math.random() - 0.5) * amt;
    }
    cam.updateProjectionMatrix();
  }
}

function angleDiff(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}
