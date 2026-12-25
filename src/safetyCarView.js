// The safety car on screen: the GT coupé of src/gtCar.js. Its orange signal lights (in the
// rear wing and the front bumper) flash while it's leading the field and go out once it's
// in this lap; headlights and tail lights are always on. Built the first time it's
// needed; hidden while it isn't out.
import { GTCar } from './gtCar.js';

export class SafetyCarView {
  constructor(scene) {
    this.scene = scene;
    this.car = null;
  }

  build() {
    this.car = new GTCar();
    this.scene.add(this.car.group);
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
    c.setLod(Math.hypot(p.position.x - camera.position.x, p.position.z - camera.position.z));
    c.update(p, dt, race.flags.sc.phase === 'out' ? 'orange' : null);
  }
}
