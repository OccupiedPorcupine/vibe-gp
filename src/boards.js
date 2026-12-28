// Breakable braking boards (#234). The boards (src/furniturePlan.js) stand on the run-off beside
// the track, so a car that runs wide can drive into one: it breaks (src/furniture.js hides it in
// the merged furniture mesh and throws its pieces as debris, src/debris.js), and the car hardly
// notices: a light board on two thin posts, not a wall, so it loses a little speed and takes no
// damage. A broken board stays down until reset() (a restart, a new race).
//
// No rendering here, so the headless races (scripts/ai-check.mjs) break boards as the game does.
// Cheap: each board is one box, kept in a grid of CELL m cells under every spot a car's middle
// can be while some part of it reaches the board, so a step looks up one cell per car and tests
// only the boards in it (none, almost always). Nothing about a car changes unless it hits one,
// and nothing here is random.
import { carBoxes, carHull, boxOverlap, boxGone } from './carShape.js';
import { BOARD } from './furniturePlan.js';
import { cellKey } from './trackPath.js';

export const BOARDS = {
  knock: 0.025, // share of the car's speed it loses breaking a board (a ~20 kg board against an 800 kg car)
  reach: 3.5, // m from a car's middle to the furthest of its boxes (the front wing's tip), rounded up
  below: 0.3, // m the box reaches under the road (its posts stand in the ground)
};
const CELL = 8; // m

export class BoardField {
  /** path: the TrackPath; boards: planFurniture(...).boards. */
  constructor(path, boards) {
    this.boards = boards.map((b) => {
      const i = b.ground.i, road = path.roadY(i, b.ground.lat);
      const bottom = b.mount === 'wall' ? BOARD.wallBottom : BOARD.bottom;
      // the carShape.js box format: hx along the facing, hy across it, heights h0..h1 in the world
      const box = { cx: b.x, cz: b.z, fx: b.fx, fz: b.fz, hx: b.hd, hy: b.hw,
        h0: b.mount === 'wall' ? road + bottom : road - BOARDS.below, h1: road + bottom + BOARD.h };
      return { plan: b, box, y: road, broken: false };
    });
    this.grid = new Map();
    for (const [k, b] of this.boards.entries()) {
      const r = Math.hypot(b.box.hx, b.box.hy) + BOARDS.reach;
      for (let gx = Math.floor((b.box.cx - r) / CELL); gx <= Math.floor((b.box.cx + r) / CELL); gx++) {
        for (let gz = Math.floor((b.box.cz - r) / CELL); gz <= Math.floor((b.box.cz + r) / CELL); gz++) {
          const key = cellKey(gx, gz);
          if (!this.grid.has(key)) this.grid.set(key, []);
          this.grid.get(key).push(k);
        }
      }
    }
    this.hull = {};
    this.broken = 0; // how many are down
    this.onBreak = null; // (board, car, speed): the game's pieces and the hiding of it
  }

  /**
   * One physics step: every car (CarPhysics) against the boards near it. A board a car runs
   * into breaks, and the car loses BOARDS.knock of its speed. Returns how many broke.
   */
  step(cars) {
    let n = 0;
    for (const car of cars) {
      const list = this.grid.get(cellKey(Math.floor(car.position.x / CELL), Math.floor(car.position.z / CELL)));
      if (!list) continue;
      for (const k of list) {
        const b = this.boards[k];
        if (b.broken || car.ghost || !this.touches(car, b.box)) continue;
        b.broken = true;
        this.broken++;
        n++;
        const speed = Math.hypot(car.vel.x, car.vel.z);
        car.vel.x *= 1 - BOARDS.knock;
        car.vel.z *= 1 - BOARDS.knock;
        this.onBreak?.(b, car, speed);
      }
    }
    return n;
  }

  /** Does any of the car's part boxes reach the board's box (its hull first, to rule most out)? */
  touches(car, box) {
    if (!boxOverlap(carHull(car, this.hull), box)) return false;
    for (const cb of carBoxes(car)) if (!boxGone(car, cb.def) && boxOverlap(cb, box)) return true;
    return false;
  }

  /** Every board back up (a restart, a new race). Returns the ones that were down. */
  reset() {
    const was = this.boards.filter((b) => b.broken);
    for (const b of was) b.broken = false;
    this.broken = 0;
    return was;
  }
}
