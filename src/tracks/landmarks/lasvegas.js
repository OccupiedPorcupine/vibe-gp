// Landmarks of the Las Vegas Strip Circuit (src/landmarks.js has the format). Positions are the centres of the OpenStreetMap
// ways' outlines, in the track's map metres; generic geometry (nothing of any venue's art, signage or branding).
export default {
  // the generated boxes these replace (each stands at its way's centre)
  hide: [
    { at: [43, 1397], r: 12 }, // the Sphere's building (h 112, a box of 175 m)
    { at: [-863, 421], r: 8 }, // the Eiffel Tower replica's block (h 165)
  ],
  items: [
    {
      name: 'Sphere', kind: 'sphere', at: [41.3, 1398.2], d: 157, h: 112,
      src: 'osm w976405284 (centre; height=112, shape=spherical_cutted); WP Sphere (venue): 157 m wide, 112 m tall (the outline, 175 m, takes in its base)',
      guess: 'the colour sweep on its skin: an abstract gradient, none of its shows',
    },
    {
      name: 'Eiffel Tower (replica)', kind: 'lattice', at: [-862.4, 418.5], w: 62, top: 3, h: 165, decks: [[57, 9], [115, 5]], yaw: 12,
      src: 'osm w27831699 (centre, height=165, tower:construction=lattice); WP Eiffel Tower (Paris Las Vegas): a half-scale replica, 165 m',
      guess: 'leg spread (62 m: half the original), deck heights (half the original), the yaw (12 deg, the outline\'s axes)',
    },
    {
      name: 'High Roller', kind: 'wheel', at: [-503.3, 986.7], r: 79, hub: 88, bearing: 0, cabins: 28, led: 0xffe2a0,
      src: 'osm w402543930 (centre and its north-south plane, height=167); WP High Roller (Ferris wheel): 158.5 m wheel, 167.6 m top, 28 cabins',
    },
  ],
};
