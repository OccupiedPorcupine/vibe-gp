// Landmarks of the Baku City Circuit (src/landmarks.js has the format). Outlines are the OpenStreetMap ways', in the track's map
// metres; generic geometry (nothing of any building's lighting shows or art).
export default {
  // the generated boxes these replace (each stands at its way's centre, from city/baku.js)
  hide: [
    { at: [-2106.1, -1450.7], r: 6 }, // Flame Tower 1 (h 181.8)
    { at: [-2197, -1364.6], r: 6 }, // Flame Tower 2 (h 164.6)
    { at: [-2129.4, -1282.3], r: 6 }, // Flame Tower 3 (h 160.8)
    { at: [-1226.4, -672.8], r: 6 }, // the Maiden Tower and its buttress (h 29.8)
  ],
  items: [
    {
      name: 'Flame Tower 1', kind: 'loft', h: 181.8, tip: 0.12, curve: 1.7, rings: 8, style: 'glass', color: 0xc6d2da,
      pts: [[-2098.1, -1416.6], [-2109.3, -1422.1], [-2115.3, -1424.6], [-2121.4, -1426.2], [-2134.5, -1428.6], [-2132.9, -1442.9], [-2126.3, -1459.4], [-2117.6, -1470.8], [-2108.8, -1478.3], [-2093.7, -1484], [-2086.1, -1470.7], [-2084.2, -1459.8], [-2084.8, -1444.7], [-2090.6, -1427.7]],
      src: 'osm w253081850 (outline, height=181.8, 39 levels); WP Flame Towers (a hill above the seafront)',
      guess: 'the taper (a flame: the outline shrinks to 12% at the top on a t^1.7 curve)',
    },
    {
      name: 'Flame Tower 2', kind: 'loft', h: 164.6, tip: 0.12, curve: 1.7, rings: 8, style: 'glass', color: 0xc6d2da,
      pts: [[-2164, -1341.8], [-2168.2, -1358], [-2169.6, -1365], [-2169.2, -1371.5], [-2167.8, -1383.9], [-2180.7, -1387.3], [-2198.7, -1387.1], [-2213.2, -1382.7], [-2222.7, -1377.3], [-2232.8, -1365.7], [-2222.4, -1353.4], [-2212.4, -1347.5], [-2198.8, -1343.1], [-2181.2, -1340.6]],
      src: 'osm w253082095 (outline, height=164.6, 37 levels, tourism=hotel)',
      guess: 'the taper',
    },
    {
      name: 'Flame Tower 3', kind: 'loft', h: 160.8, tip: 0.12, curve: 1.7, rings: 8, style: 'glass', color: 0xc6d2da,
      pts: [[-2115.3, -1260.9], [-2110.4, -1271.4], [-2107.3, -1285.3], [-2107.5, -1290.4], [-2108.2, -1303.1], [-2112.8, -1316.7], [-2117, -1315.7], [-2125.7, -1313.5], [-2131.9, -1312.3], [-2138.4, -1312.1], [-2150.8, -1312.4], [-2153, -1299.2], [-2151.1, -1281.3], [-2145.3, -1267.3], [-2139, -1258.3], [-2130, -1251.8], [-2126.6, -1250.2]],
      src: 'osm w253081914 (outline, height=160.8, 34 levels)',
      guess: 'the taper',
    },
    {
      name: 'Maiden Tower', kind: 'loft', h: 29.5, tip: 0.88, curve: 1, rings: 3, style: 'masonry', color: 0xcdb892, roofColor: 0x9a8a6e,
      pts: [[-1220.7, -675.5], [-1219.9, -673.2], [-1220.2, -669.8], [-1221.9, -666.7], [-1224.7, -664.7], [-1228.1, -663.9], [-1231.5, -664.6], [-1234.3, -666.6], [-1236.1, -669.6], [-1236.5, -673], [-1235.4, -676.4], [-1233.1, -679], [-1230, -680.4], [-1226.5, -680.4], [-1223.3, -679.1]],
      src: 'osm w418164347 (the round body, a building:part, height=29.5) of w299418016 (Qiz Qalasi); WP Maiden Tower (Baku): 29.5 m',
      guess: 'the slight taper (to 88% at the top)',
    },
    {
      name: 'Maiden Tower buttress', kind: 'block', h: 24, style: 'masonry', color: 0xcdb892, roofColor: 0x9a8a6e,
      pts: [[-1220.7, -675.5], [-1210.5, -679.1], [-1209.9, -676.2], [-1220.2, -669.8], [-1219.9, -673.2]],
      src: 'osm w299418016 (the outline east of the body: the tower\'s projecting buttress)',
      guess: 'its height (24 m: OSM gives only the whole way, 9 levels)',
    },
  ],
};
