// How hard a racing lap works the tyres, per circuit, [front, rear axle]: the distance-weighted
// mean of TYRE.wearBase + TYRE.wearWork · use² on the axle's harder-worked wheel over AI races (see
// updateTyreState in src/physics.js, which divides by it, and tyreWork in src/tyres.js; a
// circuit missing here gets the mean of the others). Made by `node scripts/tyre-work.mjs`;
// regenerate after changing the car physics, the AI or a track.
export const TYRE_WORK = {
  albertpark: [0.759, 0.921],
  bahrain: [0.74, 0.964],
  baku: [0.625, 0.888],
  barcelona: [0.874, 1.083],
  cota: [0.883, 1.077],
  hungaroring: [0.799, 1.106],
  imola: [0.672, 0.932],
  interlagos: [0.866, 1.049],
  istanbul: [0.82, 0.966],
  jeddah: [0.791, 0.913],
  lasvegas: [0.687, 0.825],
  lusail: [0.821, 1.033],
  mexico: [0.743, 0.992],
  miami: [0.721, 0.888],
  monaco: [0.806, 1.134],
  montreal: [0.676, 0.924],
  monza: [0.637, 0.8],
  nordschleife: [0.652, 0.806],
  nurburgring: [0.789, 1.045],
  oval: [1.097, 1.063],
  portimao: [0.83, 1.039],
  redbullring: [0.705, 0.942],
  sepang: [0.874, 1.073],
  shanghai: [0.826, 1.006],
  silverstone: [0.814, 0.942],
  singapore: [0.709, 1.032],
  spa: [0.723, 0.842],
  suzuka: [0.81, 0.964],
  yasmarina: [0.73, 0.962],
  zandvoort: [0.835, 1.048],
};
