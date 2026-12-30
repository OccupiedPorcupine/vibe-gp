// Landmarks of the Las Vegas Strip Circuit (src/landmarks.js has the format). Positions are the centres of the OpenStreetMap
// ways' outlines, in the track's map metres; generic geometry (nothing of any venue's art, signage or branding).
export default {
  // the generated boxes these replace (each stands at its way's centre)
  hide: [
    { at: [43, 1397], r: 12 }, // the Sphere's building (h 112, a box of 175 m)
    { at: [-863, 421], r: 8 }, // the Eiffel Tower replica's block (h 165)
    { at: [-269.4, 1993.4], r: 8 }, // Wynn's tower (h 187)
    { at: [-788.3, 1428.4], r: 4 }, // the Campanile's box (h 96)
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
      name: 'Wynn tower', kind: 'loft', h: 187, tip: 0.86, curve: 5, rings: 5, style: 'bronze', color: 0xd2b48a, roofColor: 0x8a8070,
      pts: [[-254.2, 1886.6], [-246.8, 1909.7], [-243.9, 1927.3], [-241.2, 1957.4], [-242.4, 1980.8], [-245.3, 2004.6], [-249.9, 2028.2], [-259.8, 2059.3], [-278.1, 2094], [-291.3, 2114.5], [-296.9, 2110.6], [-298.6, 2113], [-307, 2107.3], [-305.5, 2104.4], [-310.4, 2101], [-292.1, 2071.1], [-278.3, 2042.5], [-272.1, 2022.2], [-267.2, 2000.8], [-264.6, 1968.3], [-266.3, 1935.7], [-269.9, 1914.8], [-275.9, 1893.1], [-269.2, 1890.9], [-270.6, 1888.8], [-265.1, 1885.9], [-260.5, 1885.9], [-259.3, 1888.5]],
      src: 'osm w205501268 (outline, simplified to 0.8 m; height=187); bronze-tinted glass',
      guess: 'the crown: the outline narrows to 86% over the top ~25 m (a rounded top)',
    },
    {
      name: 'The Campanile', kind: 'tower', at: [-790, 1430], w: 17, h: 70, cap: 'pyramid', capH: 26, color: 0xc98a62, capColor: 0x6f9a7e,
      src: 'osm w43875964 (outline 19 x 19 m, height=96 total, roof:shape=pyramidal); WP The Venetian: a replica of the Campanile di San Marco',
      guess: 'the split of the 96 m into a 70 m shaft and a 26 m pyramid; the brick and copper-green colours; the 17 m side (the outline is 19 m across the cornice)',
    },
    {
      name: 'Fountain jets', kind: 'jets', spacing: 20, h: [8, 28], lean: 18, vertical: 0.25, seed: 3,
      pts: [[-963.4, 615.9], [-997.6, 604.3], [-1001, 601], [-999.1, 593.9], [-1003.1, 592], [-1006.1, 578.5], [-1018.6, 577.6], [-1020.7, 582.4], [-1024.6, 581.7], [-1026.4, 573.4], [-1031, 575.6], [-1045.9, 569], [-1054.2, 568.9], [-1059.8, 562.8], [-1077.1, 560.6], [-1079.1, 553.8], [-1084.3, 553.2], [-1086.9, 548.6], [-1092.8, 550.4], [-1101.6, 538], [-1109.1, 535.5], [-1109.1, 525.7], [-1104.5, 522.5], [-1106.9, 513.2], [-1101.5, 510.2], [-1101.5, 504.2], [-1104.8, 499.7], [-1113.4, 500.6], [-1117.4, 494.8], [-1111.7, 480.8], [-1115.4, 474], [-1115.4, 455.7], [-1096.8, 455.6], [-1094.6, 446.6], [-1095.7, 432.3], [-1113.5, 431], [-1113.7, 425.5], [-1105.4, 424.9], [-1102.2, 422.4], [-1103.5, 416.8], [-1088.2, 407.1], [-1074.2, 370.2], [-1051.1, 335.4], [-1029.1, 315.7], [-1005.8, 305.5], [-977.5, 305.1], [-967.6, 312.7], [-966.7, 335.7], [-970.6, 340.8], [-966.4, 344.1], [-966.1, 357.4], [-970, 362.5], [-965.8, 365.8], [-965.3, 378.7], [-969.2, 383.8], [-964.9, 387], [-964.4, 400.1], [-968.8, 405.3], [-964.2, 408.7], [-963.5, 421.3], [-967.3, 426.4], [-963.1, 429.7], [-963.1, 443], [-967, 448.1], [-963.2, 451.4], [-962.7, 465], [-968, 468.6], [-967, 479.8], [-962, 481.5], [-961.2, 494.9], [-965, 500], [-960.8, 503.3], [-960.3, 516.7], [-964.2, 521.8], [-960, 525.1], [-959.7, 537.8], [-963.6, 542.8], [-959.4, 546.1], [-958.7, 558.8], [-962.5, 562.3], [-958.3, 567.2], [-957.7, 580.2], [-961.6, 585.3], [-957.3, 588.6], [-957.7, 613]],
      src: 'osm w22971030 (the pond, natural=water water=fountain, simplified to 2 m)',
      guess: 'every jet: placement (a jittered grid), heights 8-28 m, up to 18 m of lean, 25% straight up: a static stand-in for the show, none of its choreography',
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
