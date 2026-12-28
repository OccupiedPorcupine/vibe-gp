// Landmarks of the Jeddah Corniche Circuit (src/landmarks.js has the format).
//
// The Diamond Tower (Burj Almasa, OSM w1244131504), 56 m off the esses (lap ~1920, right): OSM has it
// at height=432 (93 levels), its planned height. It isn't built: Wikipedia lists it as under
// construction (started 2011, estimated completion 2028) and on hold, and its most recent dated
// progress is a June 2023 photo captioned "pillars of the 19th floor". So it is capped here as what
// stands: a bare concrete frame of about 20 storeys (72 m: a guess from that caption, at ~3.6 m a
// storey), unlit at night, with a tower crane on top whose red aviation lamp is its only light.
export default {
  items: [
    {
      name: 'Diamond Tower (unfinished)', kind: 'footprint', at: [-124.4, 1682.3], h: 72, style: 'frame', color: 0xa3a09a,
      src: 'osm w1244131504 (footprint; height=432 is the planned height); WP Diamond Tower (Jeddah): under construction, est. 2028',
      guess: 'height reached: ~20 storeys, from a June 2023 photo caption (19th floor pillars)',
    },
    {
      name: 'Diamond Tower crane', kind: 'crane', at: [-124.4, 1682.3], on: 'Diamond Tower (unfinished)', h: 22, jib: 40, yaw: 90,
      src: 'a stand-in for the tower crane of a building under construction; jib pointing away from the track (east)',
    },
  ],
};
