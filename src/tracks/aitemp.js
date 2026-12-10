// The tyre temperature (°C) the AI's speed profiles were learned at, per circuit: the coldest
// wheel's mean over the lone learner's flying lap (scripts/ai-check.mjs with PACE=1.02 CHAOS=0
// and no opponents; the learner's lap is the same). The learner's tyres run hotter on a
// circuit that keeps the fronts loaded (Spa, Jeddah, the Nordschleife: 94-97) than on a stop-
// and-go one (Monaco, Las Vegas: 77-78). AIDriver.tyreGrip slows the car for a set below this.
// Not made by ai-learn.mjs (which rewrites aipace.js): remeasure after changing the tyre or
// car physics, with the profiles.
export const AI_TEMP = {
  barcelona: 85,
  hungaroring: 81,
  imola: 87,
  interlagos: 81,
  jeddah: 97,
  lasvegas: 78,
  monaco: 77,
  montreal: 88,
  nordschleife: 94,
  nurburgring: 85,
  oval: 79,
  spa: 97,
  suzuka: 90,
  yasmarina: 84,
  zandvoort: 83,
};
export const AI_TEMP_DEFAULT = 85; // a circuit without a measurement
