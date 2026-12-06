// The safety car on screen: a Car in the safety car livery (src/teams/safetycar.js) with a
// light bar on its roof, flashing amber while it's leading the field and dark once it's in
// this lap. Built the first time it's needed; hidden while it isn't out.
import * as THREE from 'three/webgpu';
import { Car } from './car.js';
import SAFETY_CAR from './teams/safetycar.js';

export class SafetyCarView {
  constructor(scene) {
    this.scene = scene;
    this.car = null;
    this.t = 0;
  }

  build() {
    const car = (this.car = new Car(SAFETY_CAR, { ai: true }));
    // the light bar: a dark base across the airbox with two amber lamps
    const bar = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 0.16), new THREE.MeshStandardNodeMaterial({ color: 0x15171b, roughness: 0.5 }));
    bar.add(base);
    this.lamps = [-1, 1].map((side) => {
      const mat = new THREE.MeshStandardNodeMaterial({ color: 0x3a2a00, emissive: 0xffa000, emissiveIntensity: 0 });
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 0.13), mat);
      lamp.position.set(side * 0.18, 0.07, 0);
      bar.add(lamp);
      return mat;
    });
    bar.position.set(0, 1.12, -0.55); // on top of the airbox, behind the driver's head
    car.body.add(bar);
    this.scene.add(car.group, car.debris);
  }

  /** race: the Race (race.sc is the safety car while it's out); camera: for its detail level. */
  update(race, dt, camera) {
    const sc = race?.sc;
    if (!sc) {
      if (this.car) this.car.group.visible = false;
      return;
    }
    if (!this.car) this.build();
    const p = sc.physics, c = this.car;
    c.group.visible = true;
    c.setLod(Math.hypot(p.position.x - camera.position.x, p.position.z - camera.position.z));
    c.update(p, dt);
    // lights: alternating amber while it leads the field, off once it's in this lap
    this.t += dt;
    const on = race.flags.sc.phase === 'out';
    this.lamps.forEach((m, i) => (m.emissiveIntensity = on && Math.floor(this.t * 3) % 2 === i ? 4 : 0));
  }
}
