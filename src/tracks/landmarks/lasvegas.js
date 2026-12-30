// Landmarks of the Las Vegas Strip Circuit (src/landmarks.js has the format). Positions are the centres of the OpenStreetMap
// ways' outlines, in the track's map metres; generic geometry (nothing of any venue's art, signage or branding).
export default {
  // the generated boxes these replace (each stands at its way's centre)
  hide: [
    { at: [43, 1397], r: 12 }, // the Sphere's building (h 112, a box of 175 m)
    { at: [-863, 421], r: 8 }, // the Eiffel Tower replica's block (h 165)
    { at: [-269.4, 1993.4], r: 8 }, // Wynn's tower (h 187)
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
      name: 'Wynn tower', kind: 'loft', h: 187, tip: 0.86, curve: 5, rings: 5, style: 'glass', color: 0xd2b48a, roofColor: 0x8a8070,
      pts: [[-254.2, 1886.6], [-246.8, 1909.7], [-243.9, 1927.3], [-241.2, 1957.4], [-242.4, 1980.8], [-245.3, 2004.6], [-249.9, 2028.2], [-259.8, 2059.3], [-278.1, 2094], [-291.3, 2114.5], [-296.9, 2110.6], [-298.6, 2113], [-307, 2107.3], [-305.5, 2104.4], [-310.4, 2101], [-292.1, 2071.1], [-278.3, 2042.5], [-272.1, 2022.2], [-267.2, 2000.8], [-264.6, 1968.3], [-266.3, 1935.7], [-269.9, 1914.8], [-275.9, 1893.1], [-269.2, 1890.9], [-270.6, 1888.8], [-265.1, 1885.9], [-260.5, 1885.9], [-259.3, 1888.5]],
      src: 'osm w205501268 (outline, simplified to 0.8 m; height=187); bronze-tinted glass',
      guess: 'the crown: the outline narrows to 86% over the top ~25 m (a rounded top)',
    },
    {
      name: 'Stratosphere', kind: 'spire', at: [634.4, 4308.5], color: 0xc9c5bb,
      profile: [[18, 0], [10, 40], [5.5, 150], [5, 252], [15, 253], [22, 262], [24, 275], [22, 287], [12, 297], [4.5, 298], [3.5, 310], [1.2, 311], [0.5, 350]],
      low: [[14, 0], [5.5, 252], [22, 262], [24, 275], [12, 297], [3.5, 310], [0.5, 350]],
      src: 'osm w135457469 (centre, height=350, man_made=tower); WP Stratosphere Las Vegas: 350 m (1,149 ft), pod at about 250-300 m, mast above',
      guess: 'the profile (shaft and pod radii, the pod height band)',
    },
    {
      name: 'High Roller', kind: 'wheel', at: [-503.3, 986.7], r: 79, hub: 88, bearing: 0, cabins: 28, led: 0xffe2a0,
      src: 'osm w402543930 (centre and its north-south plane, height=167); WP High Roller (Ferris wheel): 158.5 m wheel, 167.6 m top, 28 cabins',
    },
  ],
};
