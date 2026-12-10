// How hard a racing lap works the tyres, per circuit: the distance-weighted mean of
// TYRE.wearBase + TYRE.wearWork · use² on the hardest-worked wheel over AI races (see
// updateTyreState in src/physics.js, which divides by it, and tyreWork in src/tyres.js; a
// circuit missing here gets the mean of the others). Made by `node scripts/tyre-work.mjs`;
// regenerate after changing the car physics, the AI or a track.
export const TYRE_WORK = {
  barcelona: 1.238,
  hungaroring: 1.316,
  imola: 1.107,
  interlagos: 1.157,
  jeddah: 0.998,
  lasvegas: 1.012,
  monaco: 1.39,
  montreal: 1.055,
  nordschleife: 0.924,
  nurburgring: 1.179,
  oval: 1.059,
  spa: 0.967,
  suzuka: 1.135,
  yasmarina: 1.081,
  zandvoort: 1.21,
};
