// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Marina Bay Street Circuit: public roads between the Padang, the Esplanade and the Bay,
// walled at the kerbs (the generated street run-off, src/tracks/runoff.js). The road's own
// asphalt runs out to the walls all round the lap; the city beyond is paved ground with the
// mapped buildings (src/tracks/land/osm/singapore.js).
export default {
  surfaces: {
    auto: 'street', widen: 0,
    paved: [[0, 'both', 0, 4896, 'asphalt']],
  },
  ground: 'city',
  notes: `Walls close to the kerbs all round the lap; the Bay on the outside of the Esplanade and
    Anderson Bridge stretch, the Padang and the old Supreme Court beyond the inside.`,
};
