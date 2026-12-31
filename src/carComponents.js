// The car's damageable components (#353 stage 1): one entry per part that can be hurt, named
// after the ids in carParts.js (the attachment graph) and car.js (car.parts). The damage state
// itself still lives in damage.js's per-group levels (wing[2], floor[2], ..., engine); this table
// says which level each component reads, what kind of part it is and where it comes away, so
// the HUD, the studio, the bench and the later stages of the component model all ask one place.
//
//   id        the carParts.js id
//   group     the CarDamage field the component's level is read from ('wing', 'suspension', ...)
//   i         its index in that field (side 0 left / 1 right, corner FL, FR, RL, RR), null for a single value
//   kind      'carbon' (breaks, doesn't dent), 'metal' (bends, then breaks), 'rubber' (the tyre) or 'unit' (power train)
//   off       the level at which it is gone: a number, the name of a DAMAGE threshold (damage.js, a string:
//             resolved there, since damage.js imports this file), or null for a part that doesn't come off
//   own       true when the component has its own level; false when it shares the group's level with a
//             sibling (an endplate rides on its wing half's level and comes off earlier, a radiator on its sidepod's)
//
// The survival cell, halo, engine cover and the cameras and lights on them never break and have no entry.

import { PART_IDS } from './carParts.js';

const sides = (f) => ['L', 'R'].flatMap((k, i) => f(k, i));
const corners = (f) => ['FL', 'FR', 'RL', 'RR'].flatMap((c, i) => f(c, i));

/** The wing's endplate comes off at this wing damage (car.js ENDPLATE_OFF, the floor edge at FLOOR_EDGE_OFF). */
export const ENDPLATE_OFF = 0.4;
export const FLOOR_EDGE_OFF = 0.6;
export const MIRROR_OFF = 1;

export const COMPONENTS = Object.freeze([
  ...sides((k, i) => [
    { id: `frontWing${k}`, group: 'wing', i, kind: 'carbon', off: 'wingBreak', own: true },
    { id: `frontFlap${k}`, group: 'wing', i, kind: 'carbon', off: 'wingBreak', own: false },
    { id: `frontEndplate${k}`, group: 'wing', i, kind: 'carbon', off: ENDPLATE_OFF, own: false },
    { id: `sidepod${k}`, group: 'sidepod', i, kind: 'carbon', off: 'sidepodBreak', own: true },
    { id: `radiator${k}`, group: 'sidepod', i, kind: 'metal', off: null, own: false },
    { id: `mirror${k}`, group: 'mirror', i, kind: 'carbon', off: MIRROR_OFF, own: true },
    { id: `floorEdge${k}`, group: 'floor', i, kind: 'carbon', off: FLOOR_EDGE_OFF, own: true },
    { id: `rearEndplate${k}`, group: 'rearWing', i: null, kind: 'carbon', off: 'rearWingBreak', own: false },
  ]),
  { id: 'nose', group: null, i: null, kind: 'carbon', off: null, own: false }, // the crash structure: hits on its tip bend the wing, it takes no level of its own yet
  { id: 'frontWing', group: 'wing', i: null, kind: 'carbon', off: null, own: false }, // both halves
  { id: 'rearWingMount', group: 'rearWing', i: null, kind: 'carbon', off: 'rearWingBreak', own: false },
  { id: 'rearWing', group: 'rearWing', i: null, kind: 'carbon', off: 'rearWingBreak', own: true },
  { id: 'rearFlap', group: 'rearWing', i: null, kind: 'carbon', off: 'rearWingBreak', own: false },
  { id: 'powerUnit', group: 'engine', i: null, kind: 'unit', off: 'engineDead', own: true },
  { id: 'gearbox', group: 'engine', i: null, kind: 'unit', off: 'engineDead', own: false },
  { id: 'floor', group: 'floor', i: null, kind: 'carbon', off: null, own: false }, // the centre: the worse of the two edges
  { id: 'diffuser', group: 'floor', i: null, kind: 'carbon', off: null, own: false },
  ...corners((c, i) => [
    { id: `suspension${c}`, group: 'suspension', i, kind: 'metal', off: 'suspensionBroken', own: true },
    { id: `upright${c}`, group: 'suspension', i, kind: 'metal', off: 'suspensionBroken', own: false },
    { id: `wheel${c}`, group: 'tyre', i, kind: 'rubber', off: null, own: true }, // gone when the wheel is torn off (CarDamage.wheelOff)
  ]),
]);

export const COMPONENT_IDS = Object.freeze(COMPONENTS.map((c) => c.id));
const BY_ID = new Map(COMPONENTS.map((c) => [c.id, c]));

/** The component with this id (undefined for the survival cell and anything that doesn't break). */
export function component(id) {
  return BY_ID.get(id);
}

/** Ids of carParts.js that have no component: the parts that never break. */
export const UNBREAKABLE = Object.freeze(PART_IDS.filter((id) => !BY_ID.has(id)));
