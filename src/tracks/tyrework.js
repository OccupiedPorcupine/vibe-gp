// How hard a racing lap works the tyres, per circuit, [front, rear axle]: the distance-weighted
// mean of TYRE.wearBase + TYRE.wearWork · use² on the axle's harder-worked wheel over AI races (see
// updateTyreState in src/physics.js, which divides by it, and tyreWork in src/tyres.js; a
// circuit missing here gets the mean of the others). Made by `node scripts/tyre-work.mjs`;
// regenerate after changing the car physics, the AI or a track.
export const TYRE_WORK = {
  albertpark: [0.745, 0.92],
  bahrain: [0.72, 0.955],
  baku: [0.629, 0.896],
  barcelona: [0.895, 1.075],
  cota: [0.863, 1.058],
  hungaroring: [0.853, 1.119],
  imola: [0.687, 0.946],
  interlagos: [0.854, 1.031],
  istanbul: [0.783, 0.95],
  jeddah: [0.791, 0.931],
  lasvegas: [0.674, 0.835],
  lusail: [0.885, 1.065],
  mexico: [0.732, 0.983],
  miami: [0.752, 0.896],
  monaco: [0.792, 1.116],
  montreal: [0.68, 0.919],
  monza: [0.631, 0.794],
  nordschleife: [0.654, 0.808],
  nurburgring: [0.796, 1.046],
  oval: [1.084, 1.102],
  portimao: [0.836, 1.049],
  redbullring: [0.72, 0.932],
  sepang: [0.849, 1.032],
  shanghai: [0.831, 1.014],
  silverstone: [0.782, 0.946],
  singapore: [0.71, 1.028],
  spa: [0.722, 0.832],
  suzuka: [0.814, 0.987],
  yasmarina: [0.724, 0.954],
  zandvoort: [0.849, 1.05],
};
