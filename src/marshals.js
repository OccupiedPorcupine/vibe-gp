// The marshals' crane: a retired car in the way (ai.js MARSHAL) is lifted off the track on a
// cable with a yellow spreader bar and four slings to the car's corners, then hidden. Only
// drawn while a car is in the air: a few cheap meshes per lift, from a small pool.
import * as THREE from 'three/webgpu';

const CABLE = 40; // m of cable drawn above the spreader bar (up out of view)
const BAR_Y = 2.2; // m above the car's floor
const SLING = [[1.6, 0.7], [1.6, -0.7], [-1.9, 0.7], [-1.9, -0.7]]; // car-frame x (forward), z (left)

export class MarshalCrane {
  constructor(scene) {
    this.scene = scene;
    this.pool = [];
    this.dark = new THREE.MeshStandardNodeMaterial({ color: 0x1a1a1a, roughness: 0.6, metalness: 0.5 });
    this.yellow = new THREE.MeshStandardNodeMaterial({ color: 0xffc400, roughness: 0.5 });
    this.cableGeo = new THREE.CylinderGeometry(0.035, 0.035, CABLE, 5);
    this.cableGeo.translate(0, CABLE / 2, 0);
    this.barGeo = new THREE.BoxGeometry(3.8, 0.14, 0.14);
    this.slingGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 4);
    this.slingGeo.translate(0, 0.5, 0);
  }

  rig() {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(this.cableGeo, this.dark));
    const bar = new THREE.Mesh(this.barGeo, this.yellow);
    g.add(bar);
    // slings from the bar's ends down to the car's corners (rig frame: x along the car)
    for (const [x, z] of SLING) {
      const m = new THREE.Mesh(this.slingGeo, this.dark);
      const top = new THREE.Vector3(Math.sign(x) * 1.9, 0, 0);
      const d = new THREE.Vector3(x, -BAR_Y + 0.5, z).sub(top);
      m.position.copy(top);
      m.scale.set(1, d.length(), 1);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      g.add(m);
    }
    this.scene.add(g);
    return g;
  }

  /** Every race entry (carOf: entry -> Car): a rig over each car being lifted, the rest hidden. */
  update(entries, carOf) {
    let n = 0;
    for (const e of entries ?? []) {
      if (!e.physics.ghost || e.cleared) continue;
      const g = (this.pool[n] ??= this.rig());
      n++;
      const car = carOf(e).group, yaw = e.physics.yaw;
      g.visible = true;
      g.position.set(car.position.x, car.position.y + BAR_Y, car.position.z);
      g.rotation.set(0, yaw - Math.PI / 2, 0); // the bar along the car (local x: its nose)
    }
    for (let i = n; i < this.pool.length; i++) this.pool[i].visible = false;
  }
}
