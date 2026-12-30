// How the car's components (car.js part(), car.parts) are fastened to one another: the
// load path from each part back to the survival cell, for the component damage model
// (#353). Data and lookups only, nothing reads it yet.
//
// This is the structure, not the scene tree. car.js hangs each part's group where it has
// to move with (the wheels on the unsprung tilt group, the uprights inside the wheels that
// steer them, the suspension corners on the body), while here a part points at the one it
// is bolted to: a wheel to its upright, the upright to its suspension corner, a front
// corner to the survival cell and a rear corner to the gearbox (the rear suspension picks
// up on the gearbox casing, which hangs off the power unit, a stressed member bolted to
// the back of the tub).
//
// Each entry: id -> { to: the part it is attached to (null for the survival cell, the
// root), strength: the joint's strength (null: not tuned yet; #353 fills these in) }.

const joint = (to) => ({ to, strength: null });
const sides = (f) => Object.fromEntries(['L', 'R'].flatMap((k) => Object.entries(f(k))));
const corners = (f) => Object.fromEntries(['FL', 'FR', 'RL', 'RR'].flatMap((c) => Object.entries(f(c, c[0] === 'F'))));

export const ROOT = 'survivalCell';

export const JOINTS = Object.freeze({
  survivalCell: joint(null),
  halo: joint('survivalCell'),
  // the nose (front crash structure) carries the front wing
  nose: joint('survivalCell'),
  noseCams: joint('nose'),
  frontWing: joint('nose'),
  ...sides((k) => ({
    [`frontWing${k}`]: joint('frontWing'), // the half: main plane and first flap
    [`frontFlap${k}`]: joint(`frontWing${k}`),
    [`frontEndplate${k}`]: joint(`frontWing${k}`),
  })),
  // sidepods on the tub, the radiators inside them
  ...sides((k) => ({
    [`sidepod${k}`]: joint('survivalCell'),
    [`radiator${k}`]: joint(`sidepod${k}`),
    [`mirror${k}`]: joint('survivalCell'),
  })),
  engineCover: joint('survivalCell'),
  tcam: joint('engineCover'),
  // power unit bolted to the tub, gearbox to the power unit, the rear wing on the gearbox
  powerUnit: joint('survivalCell'),
  gearbox: joint('powerUnit'),
  rainLight: joint('gearbox'),
  rearWingMount: joint('gearbox'),
  rearWing: joint('rearWingMount'),
  rearFlap: joint('rearWing'),
  ...sides((k) => ({ [`rearEndplate${k}`]: joint('rearWing') })),
  floor: joint('survivalCell'),
  ...sides((k) => ({ [`floorEdge${k}`]: joint('floor') })),
  diffuser: joint('floor'),
  // each corner: wheel -> upright -> suspension -> tub (front) or gearbox (rear)
  ...corners((c, front) => ({
    [`suspension${c}`]: joint(front ? 'survivalCell' : 'gearbox'),
    [`upright${c}`]: joint(`suspension${c}`),
    [`wheel${c}`]: joint(`upright${c}`),
  })),
});

/** Every component id, survival cell first. */
export const PART_IDS = Object.freeze(Object.keys(JOINTS));

const CHILDREN = new Map(PART_IDS.map((id) => [id, []]));
for (const id of PART_IDS) if (JOINTS[id].to) CHILDREN.get(JOINTS[id].to).push(id);

/** The parts attached directly to `id` (empty for a leaf; undefined for an unknown id). */
export function childrenOf(id) {
  return CHILDREN.get(id)?.slice();
}

/** Every part that comes away with `id` when its joint fails: its children, theirs and so on. */
export function descendantsOf(id) {
  const out = [];
  for (let i = -1, at = id; i < out.length; at = out[++i]) out.push(...(CHILDREN.get(at) ?? []));
  return out;
}

/** The chain of parts from `id` to the survival cell, both ends included (undefined for an unknown id). */
export function pathToCell(id) {
  if (!JOINTS[id]) return undefined;
  const path = [id];
  while (JOINTS[path.at(-1)].to && path.length <= PART_IDS.length) path.push(JOINTS[path.at(-1)].to);
  return path;
}
