// The safety car (src/flags.js): the shared car body in silver with a yellow stripe down the
// flanks, black undersides and yellow wings, so it can't be taken for a team's car. Not on
// the grid (not in TEAMS); src/safetyCarView.js puts a light bar on its roof.
import { positionLocal } from 'three/tsl';
import { above, below, band, around, paint } from './livery.js';

const SC = { silver: 0xc3c8cf, dark: 0x15171b, yellow: 0xffc800 };

export default {
  id: 'safetycar',
  name: 'Safety car',
  car: 'SC',
  number: 0,
  finish: { roughness: 0.22, metalness: 0.6, clearcoat: 0.9 },
  ui: { primary: '#ffc800', secondary: '#15171b', accent: '#c3c8cf' },
  wings: {
    frontMain: SC.yellow, frontFlaps: SC.dark, frontTopFlap: SC.yellow, frontEndplate: SC.dark,
    rearMain: SC.yellow, rearFlap: SC.yellow, rearEndplate: SC.dark,
  },
  colors: { halo: SC.dark, wheelCover: SC.dark, wheelRing: SC.yellow, tcam: SC.dark, mirror: SC.silver },
  helmet: SC.yellow,
  sponsors: [],
  body(part) {
    const p = positionLocal;
    const s = around();
    const stripe = band(s, -0.15, 0.12, 0.02); // along the widest line of each panel
    if (part === 'monocoque') return paint(SC.silver, [[SC.dark, below(s, -0.5, 0.05)], [SC.yellow, stripe.mul(above(p.z, 0.3, 0.05))]]);
    if (part === 'sidepod') return paint(SC.silver, [[SC.dark, below(s, -0.25, 0.04)], [SC.yellow, stripe]]);
    if (part === 'engine') return paint(SC.silver, [[SC.dark, below(s, -0.5, 0.04)], [SC.yellow, below(p.z, -1.95, 0.05)]]);
    return paint(SC.silver, [[SC.yellow, above(p.y, 0.88, 0.006)]]); // fin
  },
};
