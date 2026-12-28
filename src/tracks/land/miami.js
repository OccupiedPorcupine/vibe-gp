// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Miami: the run-off comes from its src/tracks/runoff.js entry, not matched to imagery here.
export default {
  // The pit entry's painted gore (Esri World Imagery, fetched 2026-12-28): turquoise paint over asphalt between the track and the
  // entry road from the lane's start (s 4998) to where the pit wall begins (s ~5215), drivable like the track.
  surfaces: {
    auto: 'asphalt', gravel: 0xb0a898, // as src/tracks/runoff.js had it (a `surfaces` entry replaces that one)
    paint: [0x3fb8c4, 0x3fb8c4],
    paved: [[4998, 'R', -25, 217, 'paint']],
  },
  notes: `Miami International Autodrome: a temporary circuit round Hard Rock Stadium, Miami Gardens, flat South Florida
    car parks and palms, asphalt run-off and the T14-T15 chicane ramp.`,
};
