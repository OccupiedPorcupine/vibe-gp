// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Baku City Circuit: city streets walled at the kerbs (the generated street run-off,
// src/tracks/runoff.js). The road's own asphalt runs out to the walls all round the lap; the
// city beyond is paved ground with the buildings, old city walls and seafront from
// src/tracks/city/baku.js (scripts/fetch-city.mjs) and the land around it.
export default {
  surfaces: {
    auto: 'street', widen: 0,
    paved: [[0, 'both', 0, 5940, 'asphalt']],
  },
  ground: 'city',
  notes: `Walls close to the kerbs all round the lap: Azadliq Square and the government buildings
    at the start, the narrow climb past the old city walls (Icherisheher) at the castle section,
    and the seafront boulevard along the Caspian back to the line.`,
};
