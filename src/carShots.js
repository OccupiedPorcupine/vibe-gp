// The fixed camera rig for judging the car (scripts/car-shots.mjs, issue #364): six views,
// the same in the studio (studio.html?view=shots or view=shot-<name>) and at the track spot,
// so every stage of the car work is compared from exactly the same places.
//
// Positions and targets in the car frame (m: +Z forward, +X left, +Y up, the origin on the
// ground under the car's middle), field of view in degrees (vertical). `driver`: the view
// from the driver's eyes with the helmet hidden (the game's driver camera, camera.js).
import { DRIVER_CAM } from './driverCam.js';

export const SHOT_VIEWS = {
  front34: { pos: [3.9, 1.35, 5.3], at: [0, 0.45, 0.35], fov: 30, label: 'front 3/4' },
  side: { pos: [12, 0.85, -0.1], at: [0, 0.5, -0.1], fov: 25, label: 'side' },
  rear34: { pos: [-4.3, 1.6, -5.4], at: [0, 0.5, -0.45], fov: 30, label: 'rear 3/4' },
  // straight down, a touch to the car's right so the nose points right
  top: { pos: [-0.3, 14, -0.1], at: [0, 0, -0.1], fov: 25, label: 'top' },
  // the driver's eyes over the wheel, as camera.js 'driver' (driverCam.js)
  cockpit: { pos: DRIVER_CAM.eye, at: DRIVER_CAM.look, fov: DRIVER_CAM.fov, driver: true, label: 'cockpit' },
  // the chase camera parked: 6.2 m back, 2 m up, looking 4 m ahead (camera.js 'chase', fov 62)
  chase: { pos: [0, 2.0, -6.2], at: [0, 0.9, 4], fov: 62, label: 'chase' },
};
export const SHOT_ORDER = ['front34', 'side', 'rear34', 'top', 'cockpit', 'chase'];
