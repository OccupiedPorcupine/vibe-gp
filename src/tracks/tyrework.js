// How hard a racing lap works the tyres, per circuit, [front, rear axle]: the distance-weighted
// mean of TYRE.wearBase + TYRE.wearWork · use² on the axle's harder-worked wheel over AI races (see
// updateTyreState in src/physics.js, which divides by it, and tyreWork in src/tyres.js; a
// circuit missing here gets the mean of the others). Made by `node scripts/tyre-work.mjs`;
// regenerate after changing the car physics, the AI or a track.
export const TYRE_WORK = {
  albertpark: [0.828, 1.02],
  bahrain: [0.807, 1.019],
  baku: [0.75, 1.055],
  barcelona: [0.949, 1.155],
  cota: [0.988, 1.14],
  hungaroring: [0.928, 1.234],
  imola: [0.834, 1.106],
  interlagos: [0.908, 1.115],
  istanbul: [0.839, 1.015],
  jeddah: [0.865, 0.995],
  lasvegas: [0.767, 0.988],
  lusail: [0.905, 1.109],
  mexico: [0.866, 1.091],
  miami: [0.824, 0.992],
  monaco: [0.966, 1.387],
  montreal: [0.804, 1.033],
  monza: [0.676, 0.856],
  nordschleife: [0.703, 0.877],
  nurburgring: [0.877, 1.165],
  oval: [1.052, 1.069],
  portimao: [0.905, 1.14],
  redbullring: [0.769, 1],
  shanghai: [0.88, 1.084],
  silverstone: [0.873, 1.097],
  singapore: [0.889, 1.221],
  spa: [0.749, 0.885],
  suzuka: [0.939, 1.137],
  yasmarina: [0.793, 1.085],
  zandvoort: [0.923, 1.187],
};
