// Real circuits imported from OpenStreetMap by scripts/import-track.mjs.
//
// center: [lat, lon] near the middle of the circuit (also the projection latitude)
// relation: OSM relation id(s) of the circuit (needed for street circuits on public roads)
// realLength: official lap length (m); the lap is the OSM cycle closest to it
// dir: 'cw' | 'ccw' racing direction (used when the raceway ways carry no oneway tags,
//      and to check them when they do)
// via / avoid: [lat, lon] points the lap must / must not pass (for multi-layout venues)
// kerb: the two kerb stripe colours; scenery: see src/terrain.js
// night: a note, for races held under floodlights (dark sky, floodlight towers: src/night.js)
// tyreLaps: { soft, medium, hard } laps of racing to the tyre cliff, in place of the compounds'
//      own wear and the race-distance scaling (tyreWearRate in src/tyres.js); tyreScrub: a racing
//      lap's wear there against the clean-driving rate, measured, for tyreLaps (TYRE.racingScrub if unset)
//
// Lengths and directions: Formula 1 / Wikipedia "List of Formula One circuits".
// Kerbs: almost every F1 circuit runs red/white kerbs; exceptions are noted per circuit.
const RED = 0xd0201c, WHITE = 0xf2f2f2;

export const CIRCUITS = {
  albertpark: {
    name: 'Albert Park', country: 'Australia', realLength: 5278, dir: 'cw',
    center: [-37.8497, 144.968], relation: 280443,
    // the relation's pit_lane member is an untagged service road; start: its raceway=start-finish
    // node; smooth 5: the OSM corner nodes at T13 make a 9 m kink
    pitWays: [28119448], start: [-37.8500562, 144.9689843], smooth: 5,
    // the 2022 layout's numbering (14 turns: the old T9-T10 chicane is now a flat-out sweep), placed at
    // the tight points of the imported lap
    // T6: the lap turns from Albert Road Drive into Lakeside Drive, a 90-degree junction in OSM; the
    // circuit's corner was widened 7.5 m on the inside for 2022 (a 219 km/h sweeper): eased to a 43 m
    // radius, which moves its apex that far in
    ease: [[-37.837975, 144.967943, 43]],
    corners: [
      ['Turn 1', -37.847613, 144.96602], ['Turn 3', -37.842175, 144.962188], ['Turn 6', -37.837975, 144.967943],
      ['Turn 9', -37.848107, 144.973354], ['Turn 11', -37.853337, 144.97859], ['Turn 13', -37.852088, 144.974115],
    ],
    about: `Albert Park, Melbourne: public park roads around Albert Park Lake, driven clockwise
      (2022 layout without the old T9-T10 chicane). Start/finish on the pit straight, then the
      T1-T2 Brabham/Jones complex, the lakeside run through the fast T9-T10 sweepers and the
      T11-T12 chicane, and back past the pits.`,
    kerbNote: 'red/white kerbs: the green/yellow kerb markings were repainted for 2025 at the FIA\'s insistence',
    kerb: [RED, WHITE],
    scenery: { trees: 0.32, conifer: 0.05 },
    // F1: 2.6 m. Mapzen here is integer metres with ±4 m tree/lake noise: a 200 m median and a
    // ±2 m band leave only its long-wavelength trend, scaled to the published range.
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 200, tol: 2, range: 2.6 },
    // FIA's licence gives the lap a reference minimum width of 11 m (the list of 2025-05-06; unchanged on
    // 2025-09-01). `width` is the default and the narrowest stretch; minGap keeps the old 14 m
    // default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 11, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 25 m blocks, read on the
        straightened strips (Albert Park's roads are lane-marked, so the detection often stops on a lane
        line, and the strips are read by eye there), rounded to 0.5 m (+-1 m), no stretch below the FIA's
        11 m; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [-37.850058, 144.968987, 14, "pit straight and the grid, kept at the old 14 m (the pit lane is laid out against it; 12-14.5 m measured)"],
        [-37.848775, 144.967390, 14, "the lane's exit is at 170 m: the road keeps 14 m as far as it runs beside it"],
        [-37.847984, 144.966379, 12.5, "the run to Turn 1: 12.5 m"],
        [-37.847421, 144.966079, 11, "Turns 1-2 and the run along Albert Road: 9-11.5 m between the edge lines; 11 m here, the FIA minimum (floor)"],
        [-37.842259, 144.962158, 12, "12 m"],
        [-37.841993, 144.962877, 11, "11 m"],
        [-37.841953, 144.963157, 12.5, "the run to Turn 3: 11-14 m (noisy; apron and run-off at the edge)"],
        [-37.840899, 144.963727, 11, "11 m"],
        [-37.838063, 144.967742, 12.5, "12-13 m"],
        [-37.838349, 144.968481, 11.5, "11.5 m"],
        [-37.838448, 144.968735, 11, "Lakeside Drive and the Aeroplane run: the carriageway is a lane-marked public road, so the edge detection stops on the lane lines (6.5-8 m); the strip reads 10.5-11.5 m, kerb to kerb: 11 m, the FIA minimum"],
        [-37.848981, 144.976207, 12.5, "Turns 9-10: 12.5 m (11-14 m, noisy)"],
        [-37.849757, 144.977232, 11, "11 m"],
        [-37.853372, 144.978547, 13.5, "13.5 m out of the final chicane run (13-14.8 m)"],
        [-37.853593, 144.977445, 12.5, "12.5 m"],
        [-37.853703, 144.976893, 11.5, "11-12 m back along the lake"],
        [-37.852274, 144.974380, 11.5, "11.5 m"],
        [-37.852215, 144.973858, 14, "the pit entry (4707 m) and the pit straight, kept at the old 14 m (the pit lane is laid out against it)"],
      ],
    },
  },
  shanghai: {
    name: 'Shanghai International Circuit', country: 'China', realLength: 5451, dir: 'cw',
    center: [31.3389, 121.2197], relation: 2094941,
    // the relation's pit_lane members carry no pit tags; start: its role=start node (untagged)
    pitWays: [107371138, 107371147], start: [31.3373194, 121.2206097],
    about: `Shanghai International Circuit, driven clockwise: the tightening T1-T2 snail, the
      T3-T4 hairpin, the fast T7-T8 esses, the T11-T13 spiral onto the 1.2 km back straight and
      the T14 hairpin.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.1, conifer: 0.05 },
    // the tight points of the imported lap, in racing order (OSM names none of them; T14 is the hairpin at the end of the back straight)
    corners: [
      ['Turn 1', 31.33666, 121.21703],
      ['Turn 2', 31.33793, 121.21713],
      ['Turn 3', 31.33712, 121.21735],
      ['Turn 4', 31.33796, 121.21785],
      ['Turn 5', 31.34009, 121.21577],
      ['Turn 6', 31.34222, 121.21504],
      ['Turn 7', 31.33961, 121.21778],
      ['Turn 8', 31.33958, 121.2186],
      ['Turn 9', 31.34117, 121.22017],
      ['Turn 10', 31.34012, 121.22193],
      ['Turn 11', 31.34082, 121.22269],
      ['Turn 12', 31.34447, 121.22004],
      ['Turn 13', 31.34532, 121.21914],
      ['Turn 14', 31.33595, 121.22777],
      ['Turn 15', 31.33618, 121.22708],
      ['Turn 16', 31.33825, 121.22527],
    ],
    // F1: 7.4 m. Mapzen is integer metres with ±2 m noise here (and water pixels in the infield):
    // a 150 m median keeps only its longer rises (the biggest, through T7-T8), scaled to the figure.
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 150, tol: 1, range: 7.4 },
    // FIA's licence gives the lap a reference width of 13 m (the list of 2025-05-06). `width` is the default
    // and the narrowest stretch; minGap keeps the old 14 m default's value (14 + 7.5 m), so the lap's geometry
    // does not change.
    width: 13, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, checked on the
        straightened strips, rounded to 0.5 m (+-1 m), no stretch below the FIA's 13 m; see the comment in
        scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [31.337318, 121.220602, 14, "the pit straight, kept at the old 14 m (the pit lane is laid out against it; 13.4-14.8 m measured)"],
        [31.336653, 121.217217, 14, "the pit lane's exit is at 312 m: the road keeps 14 m as far as the lane runs beside it"],
        [31.336709, 121.216803, 13, "T1-T2 and on round the lap: 11.7-13.8 m between the edge lines (12.3-13.3 m on most blocks); 13 m, the FIA reference width, as the floor"],
        [31.345164, 121.218996, 13, "13 m up to the start of the back straight"],
        [31.345408, 121.219298, 14, "the back straight (13.8-14.2 m measured): 14 m"],
        [31.336068, 121.227795, 14, "14 m up to the T14 hairpin"],
        [31.335935, 121.227757, 20, "the hairpin's flare (a paved wedge at its apex: 19.9 m over 4600-4650 m on the strips; the circuit is up to 20 m wide at T14-T15)"],
        [31.335961, 121.227469, 20, "20 m"],
        [31.336054, 121.227289, 14, "14 m after the hairpin (T15; 14-14.3 m measured), and on to the pit entry (4961 m) and the lane exit: the old 14 m"],
      ],
    },
  },
  suzuka: {
    name: 'Suzuka', country: 'Japan', realLength: 5807,
    center: [34.8431, 136.5407], relation: 284570,
    // Road width (#131), between the painted edge lines (the track limits). OSM has `width` tags on
    // every lap way, but in whole metres that look like estimates: the imagery agrees with them
    // through the S curves (11 m) and roughly on the main straight (15 m), not elsewhere (14 m at the
    // First Turn, Spoon and the back straight, 13 m at the hairpin and 130R, where the road is 10-11
    // m). Suzuka Circuit's own figure is 10-16 m. So the widths are measured off aerial imagery:
    // Esri World Imagery, which has no zoom 19 here, so zoom 18 (~0.49 m a pixel), straightened
    // along the lap by scripts/research/aerial-width.mjs --lines: per 10 m of lap the median
    // brightness across the road and the width between the two edge lines' centres (the brightness
    // peaks either side of the asphalt); then the median over each stretch of three captures
    // (current, Wayback releases 25285 and 47963, 2026-02 and 2023; the notes give the three
    // medians), which differ by up to 1.5 m, the 2023 one the widest. Rounded to 0.5 m: take them
    // as +-1 m. Degner, the run under the bridge to the
    // hairpin, the run to 200R, the back straight, 130R and the chicane read 9.5-10 m, at or just
    // under the official 10 m minimum: 10 m. `width` is the default and the narrowest stretch;
    // minGap keeps the import's separation of the lap's close sections as it was with the old
    // constant 14 m (14 + 7.5 m).
    width: 10, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        zoom 18: the current capture and Wayback releases 25285 and 47963) by
        scripts/research/aerial-width.mjs --lines: the median over each stretch, rounded to 0.5 m (+-1 m);
        see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [34.843570, 136.540064, 16, 'main straight: 15.5-17.6 m (official maximum 16 m; OSM: 15 m)'],
        [34.842389, 136.541247, 16, ''],
        [34.840857, 136.542773, 11, 'First Turn to Dunlop: 10.5-11.0 m (OSM: 14 m to the S curves, then 11 m)'],
        [34.844816, 136.534424, 11, ''],
        [34.844443, 136.533811, 10, 'Degner, under the bridge to the hairpin: 9.4-10.4 m (OSM: 11 m)'],
        [34.846737, 136.530531, 10, ''],
        [34.847154, 136.530592, 15, 'hairpin: 14.1-15.3 m (OSM: 13 m)'],
        [34.847116, 136.530212, 15, ''],
        [34.846733, 136.529925, 10, 'to 200R: 9.3-9.9 m (OSM: 12 m)'],
        [34.845606, 136.528857, 10, ''],
        [34.845424, 136.528360, 11.5, '200R: 10.8-12.1 m (OSM: 12 m)'],
        [34.845426, 136.526946, 11.5, ''],
        [34.845579, 136.526316, 10.5, 'to Spoon, Spoon: 9.7-11.0 m (OSM: 12 m, then 14 m)'],
        [34.847316, 136.522122, 10.5, ''],
        [34.846994, 136.522502, 10, 'back straight, the bridge, 130R, the chicane: 9.5-10.0 m (OSM: 14, 13, 11 m)'],
        [34.845673, 136.535489, 10, ''],
        [34.845948, 136.535921, 11.5, 'out of the chicane: 10.9-11.7 m (OSM: 13 m)'],
        [34.845964, 136.537292, 11.5, ''],
        [34.845620, 136.537930, 16, ''],
      ],
    },
    // the underpass between Degner and the hairpin is one OSM way tagged covered for all of its
    // 240 m; the bridge over it is ~15 m (the crossover comes from the elevation's `bridge`)
    notTunnels: [183391655],
    about: `Suzuka International Racing Course: the figure-of-eight Grand Prix layout. The back
      straight from Spoon to 130R crosses over the section between Degner and the hairpin on a
      bridge. Start/finish on the downhill pit straight, then the S curves, Dunlop, Degner,
      under the bridge, the hairpin, Spoon, over the bridge, 130R and the Casio Triangle.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.45, conifer: 0.35 },
    // F1: 40.4 m, low between T1 and T2, high just past Spoon. The crossover: about 7.5 m road
    // to road (a 1.5 m deck over 6 m of headroom).
    // re-fetch before the next relearn (#171): the committed profile was fetched at older positions
    elevation: {
      provider: 'gsi-dem5a', label: 'GSI DEM5A 5 m airborne-laser DEM (Geospatial Information Authority of Japan)',
      median: 0, tol: 0.3, checkRange: 40.4,
      notches: { maxLen: 60, depth: 1.5 }, // tunnels and the crossover: decks missing from bare earth
      bridge: { clearance: 7.5, upper: 'later', blend: 350, lowerShare: 0.75 }, // the back straight is flat out
    },
  },
  bahrain: {
    name: 'Bahrain International Circuit', country: 'Bahrain', realLength: 5412, dir: 'cw',
    center: [26.0325, 50.5106], relation: 11987743,
    // Road width (#131), between the painted edge lines (the track limits; kerbs and run-off are
    // outside it in the game too). OSM has no `width` tags on the lap but does have a road-surface
    // polygon (area:highway=raceway, sport=motor; scripts/research/polygon-width.mjs), and Esri World
    // Imagery (scripts/research/aerial-width.mjs, zoom 19; a Vantor capture of 2025-02-21, 0.5 m
    // source pixels) has clear lines everywhere. Where both read the same stretch they agree to
    // 0.5 m; the widths are the imagery's median per stretch (lines found every 0.5 m), rounded to
    // 0.5 m, so take them as +-1 m. The two disagree in three places:
    // - the pit straight: the imagery reads 14.2-14.6 m between the white line on the grandstand
    //   side and the line along the pit wall (the 2017 and 2024 captures: 14-15 m; the grid boxes are
    //   centred in it). The polygon (23 m) and RaceFans' "22 m wide" run to the pit lane: they take
    //   in the pit wall and the team stands on it, which are not road;
    // - Turn 1-2 (imagery 16.3-17.0 m, polygon 15.3-15.8 m): the imagery, read by eye, ~16.4 m;
    // - junctions (the outer and inner loops, the pit lanes), where the polygon runs out along the
    //   other road: the imagery. At Turn 4 both read 21-23 m on the exit and up to 29 m where the
    //   outer circuit joins; 22 m is used.
    // `width` is the default and the narrowest stretch (Turn 11-12); minGap keeps the import's
    // separation of the lap's close sections as it was with the old constant 14 m (14 + 7.5 m).
    width: 11, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        a 2025-02-21 capture) by scripts/research/aerial-width.mjs and checked against OSM's road
        polygon: the median over each stretch, rounded to 0.5 m (+-1 m); see the comment in
        scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [26.032119, 50.510478, 14.5, 'pit straight: 14.2-14.6 m to the line along the pit wall (polygon: 23 m, with the pit wall)'],
        [26.035713, 50.510636, 14.5, ''],
        [26.036612, 50.510677, 16.5, 'Turn 1, Turn 2: 16.3-17.0 m (polygon: 15.3-15.8 m)'],
        [26.036371, 50.511729, 16.5, ''],
        [26.036596, 50.512888, 13, 'Turn 3 to Turn 4: 13.0-13.2 m (polygon: 12.8-13.0 m)'],
        [26.035867, 50.517166, 13, ''],
        [26.035612, 50.518318, 22, 'Turn 4: 21-23 m on the exit (polygon: 22-23.5 m), 29 m where the outer circuit joins'],
        [26.034963, 50.517933, 22, ''],
        [26.034421, 50.517200, 13.5, 'Turn 5: 13.2-14.0 m (polygon: 12.8-13.0 m)'],
        [26.033084, 50.515467, 13.5, ''],
        [26.033119, 50.515220, 12, 'Turn 6: 12.1-12.2 m (polygon: 12.0 m)'],
        [26.032973, 50.514710, 12, ''],
        [26.032779, 50.514503, 13.5, 'Turn 6 to Turn 7: 13.0-14.1 m (polygon: 12.8-13.5 m)'],
        [26.031780, 50.513650, 13.5, ''],
        [26.031566, 50.513467, 14.5, 'Turn 7: 14.8-14.9 m (polygon: 14.3-14.5 m)'],
        [26.031503, 50.513201, 14.5, ''],
        [26.031735, 50.513074, 13.5, 'Turn 7 to Turn 8: 13.2-14.0 m (polygon: 13.3-13.5 m)'],
        [26.033602, 50.513372, 13.5, ''],
        [26.034313, 50.513497, 12, 'Turn 8: 11.7-12.4 m (polygon: 11.8-12.0 m)'],
        [26.035101, 50.513149, 12, ''],
        [26.035222, 50.512728, 15, 'Turn 9: 15.5 m over 25 m (polygon: 17 m)'],
        [26.034961, 50.512666, 13, 'Turn 9 to the back straight: 12.7-13.2 m (polygon: 12.5-12.8 m)'],
        [26.033979, 50.512532, 13, ''],
        [26.033620, 50.512506, 12, 'back straight to Turn 10: 11.6-12.1 m (polygon: 11.8-12.0 m)'],
        [26.029262, 50.512315, 12, ''],
        [26.028951, 50.512347, 13, 'Turn 10 to Turn 11: 12.9-13.3 m (polygon: 12.5-13.3 m)'],
        [26.029727, 50.514241, 13, ''],
        [26.030107, 50.514396, 11, 'Turn 11, Turn 12: 11.1-11.2 m (polygon: 10.8-11.0 m)'],
        [26.030716, 50.515936, 11, ''],
        [26.030627, 50.516166, 12, 'Turn 12 to Turn 13: 12.0-12.2 m (polygon: 11.8-12.3 m)'],
        [26.029179, 50.516956, 12, ''],
        [26.029003, 50.516606, 13, 'Turn 13 to Turn 14: 12.9-13.4 m (polygon: 13.0-13.5 m)'],
        [26.026538, 50.511719, 13, ''],
        [26.026231, 50.511107, 16, 'Turn 14, Turn 15: 15.5-16.2 m (polygon: 15.3-16.3 m)'],
        [26.026897, 50.510258, 16, ''],
        [26.027436, 50.510276, 14.5, 'Turn 15 to the pit straight: 13.8-14.7 m (polygon: 14.0-14.8 m)'],
      ],
    },
    about: `Bahrain International Circuit, Sakhir: the Grand Prix layout, driven clockwise through
      the desert. (On the 2026 calendar but cancelled in March 2026.)`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    night: 'raced under floodlights since 2014', // floodlit night race
    scenery: { trees: 0.0, desert: true },
    // the tight points of the imported lap, in racing order (the T11-T13 sweep is two corners here)
    corners: [
      ['Turn 1', 26.03686, 50.51076], ['Turn 2', 26.03635, 50.51155], ['Turn 3', 26.0366, 50.51257], ['Turn 4', 26.03565, 50.51828],
      ['Turn 5', 26.03314, 50.51614], ['Turn 6', 26.03309, 50.51492], ['Turn 7', 26.03149, 50.51324], ['Turn 8', 26.03473, 50.51347],
      ['Turn 9', 26.03527, 50.51281], ['Turn 10', 26.02885, 50.51242], ['Turn 11', 26.03028, 50.5145], ['Turn 12', 26.03074, 50.5152],
      ['Turn 13', 26.02964, 50.51747], ['Turn 14', 26.02609, 50.51068], ['Turn 15', 26.02687, 50.51026],
    ],
    // F1: 16.9 m, highest at T4, the main straight ~15 m lower.
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 60, tol: 1, range: 16.9 },
  },
  jeddah: {
    name: 'Jeddah Corniche Circuit', country: 'Saudi Arabia', realLength: 6174, dir: 'ccw',
    // FIA's licence gives the lap a reference width of 12 m (the list of 2025-05-06). `width` is the default and the narrowest
    // stretch; minGap keeps the old 13 m default's value (13 + 7.5 m), so the lap's geometry does not change.
    width: 12, minGap: 20.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 100 m blocks, rounded to 0.5 m (+-1 m),
        no stretch below the FIA's 12 m (9.2-12.4 m measured away from the start and finish straights; 11.3 m on average);
        see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [21.631647, 39.104852, 13, "pit straight and the grid, kept at the old 13 m (the lane is laid out against it; 13.4-14.1 m measured)"],
        [21.634981, 39.103022, 13, "the pit lane exit is at 457 m: 13 m as far as it runs beside it"],
        [21.635518, 39.103174, 12, "Turn 1 and on round the lap: 9.2-12.4 m between the edge lines (11.3 m on average); 12 m, the FIA reference width, as the floor"],
        [21.627485, 39.106132, 12, "12 m to the last corner"],
        [21.627890, 39.106041, 13, "the pit entry (5746 m) and the pit straight: the old 13 m"],
      ],
    },
    center: [21.6319, 39.1044], radius: 3200,
    about: `Jeddah Corniche Circuit: the fast, walled seafront street circuit, driven anticlockwise.
      (On the 2026 calendar but cancelled in March 2026.)`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    night: 'raced under floodlights', // floodlit night race
    // no sand anywhere: painted asphalt run-off and paved ground, and lit up like a festival
    scenery: { trees: 0.0, paved: true, illuminated: true, city: true, tall: 1.4, sea: 'west' },
    // No published figure (nearly flat, up to ~8 m). Mapzen has ±3 m noise and a ~10 m dip (sea
    // pixels by the shore) before T13: a 200 m median drops it, a ±2 m band leaves gentle grades.
    // re-fetch before the next relearn (#171): the committed profile was fetched at older positions
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 200, tol: 2, maxRange: 8 },
  },
  miami: {
    name: 'Miami International Autodrome', country: 'United States', realLength: 5412, dir: 'ccw',
    center: [25.9581, -80.2389], smooth: 4, // smooth: the T14-T15 chicane nodes make a 10 m kink
    about: `Miami International Autodrome: a temporary circuit around Hard Rock Stadium, Miami
      Gardens, driven anticlockwise.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.12, conifer: 0, palms: true },
    // The pit entry (s 4998-5215, on the exit of T18): Esri World Imagery (the current release, fetched 2026-12-28, zoom 19,
    // `node scripts/research/aerial-width.mjs miami --from 4900 --to 5400 --half 35 --strips dir`) shows a painted blue gore with
    // kerbs between the track and the entry road, widening to ~23 m and closing at s ~5215, where the pit wall starts; the curved
    // red/white barrier at 21-29 m off the line (s 4965-5065) is on the lane's far side. The game built the wall at 0.7 m off the
    // asphalt from s 5030, a nose on the exit of the corner that cars ran into.
    pitOpen: { at: [[4998, 5215]], note: 'painted gore and kerbs, no wall, between the track and the entry road (aerial imagery)' },
    // the tight points of the imported lap, in racing order
    corners: [
      ['Turn 1', 25.95787, -80.2353],
      ['Turn 2', 25.9572, -80.23592],
      ['Turn 3', 25.95721, -80.24075],
      ['Turn 4', 25.95719, -80.24129],
      ['Turn 5', 25.9568, -80.24237],
      ['Turn 6', 25.95732, -80.24321],
      ['Turn 7', 25.95617, -80.2446],
      ['Turn 8', 25.95734, -80.23065],
      ['Turn 9', 25.95838, -80.23113],
      ['Turn 10', 25.95849, -80.23023],
      ['Turn 11', 25.95906, -80.2298],
      ['Turn 12', 25.96006, -80.22987],
      ['Turn 13', 25.96048, -80.24298],
      ['Turn 14', 25.95974, -80.24198],
      ['Turn 15', 25.96013, -80.23934],
    ],
    // FIA's licence gives a Formula 1 lap a reference minimum width of 12 m. `width` is the default and the narrowest
    // stretch; minGap keeps the old 14 m default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 12, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, rounded to 0.5 m (+-1 m),
        no stretch below the FIA's 12 m; the stretch under the overpass (3500-3800 m, in shadow, where the
        edge detection failed) read by eye on the strips; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [25.959385, -80.237930, 14, "pit straight and the grid, kept at the old 14 m (the lane is laid out against it; 14.3-15.9 m measured)"],
        [25.957152, -80.235944, 14, "the pit lane's exit is at 420 m: 14 m as far as it runs beside it"],
        [25.956796, -80.235931, 12, "Turns 1-2 and on: 11.5-12.5 m between the edge lines; 12 m"],
        [25.956141, -80.232919, 12, "12 m"],
        [25.956385, -80.232274, 13.5, "the road widens into the back straight: 13.5 m"],
        [25.956953, -80.231138, 16, "the start of the back straight (Turn 8): 15-16.3 m measured"],
        [25.957544, -80.230849, 16, "16 m"],
        [25.957642, -80.231016, 12, "12 m"],
        [25.959918, -80.229828, 12, "Turns 9-12 and the stretch under the overpass: 10-12 m measured, in shadow under the bridge (3500-3800: about 11 m on the strips); 12 m, the FIA minimum, as the floor"],
        [25.960287, -80.234779, 12, "12 m"],
        [25.960286, -80.235079, 13, "13-13.7 m measured"],
        [25.960296, -80.235779, 12, "11.5-12 m measured"],
        [25.960576, -80.242674, 12, "12 m (10-11.6 m measured on the last chicane approach: the floor)"],
        [25.960210, -80.242839, 13, "widening to the pit entry"],
        [25.959952, -80.242430, 14, "the pit entry (4998 m) to the lane exit: the old 14 m"],
      ],
    },
    // No published figure (the T14-T15 ramp is ~3.4 m). The bare-earth DEM is 1-2 m flat car parks
    // with only ~1 m bumps at T14-T15 (it likely predates the ramp); a ±0.2 m band keeps them.
    elevation: { dataset: 'ned10m', label: 'USGS 3DEP 1/3 arc-second (NED 10 m)', median: 0, tol: 0.2, maxRange: 4 },
  },
  monaco: {
    name: 'Circuit de Monaco', country: 'Monaco', realLength: 3337, dir: 'cw',
    // narrow streets; the Grand Hotel hairpin is about 10 m radius and its two legs ~18 m apart
    // Road width (#131). A street circuit: the road is what the barriers leave of the streets. OSM has
    // no `width` tags on the lap's ways and no road-surface polygons, and there are no published
    // figures per section. Aerial imagery (Esri World Imagery, straightened along the lap by
    // scripts/research/aerial-width.mjs --strips and read by eye against a metre grid): the Wayback
    // release 9486, captured on 2013-05-26, the day of that year's Grand Prix, with the barriers up,
    // and the current capture (2025-08-07), kerb to kerb. Most of the lap reads 9-10.5 m; the Swimming
    // Pool 10.5-13 m and the quay from there to Rascasse 12-14 m. The tunnel can't be seen (its ends
    // read 9-10 m). The start straight reads 9-12.5 m (parked cars and the median trees in the way):
    // it stays at 10 m, as before, from Anthony Noghes to Sainte-Devote, which keeps the pit lane laid
    // out as it was (PitPath lays it out against the widest road beside it). Rounded to 0.5 m: take
    // them as +-1.5 m. `width` is the default and the narrowest stretch; minGap keeps the import's
    // separation of the lap's close sections as it was with the old constant 10 m (10 + 7.5 m).
    width: 9, minRadius: 9, minGap: 17.5,
    widths: {
      about: `the width between the barriers, measured off aerial imagery (Esri World Imagery: the 2013 race-day
        capture, barriers up, and the 2025-08 one) by scripts/research/aerial-width.mjs --strips, read by eye;
        rounded to 0.5 m (+-1.5 m), see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [43.735292, 7.421237, 10, 'start straight to Sainte-Devote: 10 m, as before (imagery 9-12.5 m); the pit lane runs beside it'],
        [43.737005, 7.421944, 10, ''],
        [43.737054, 7.422437, 9, 'Beau Rivage (Avenue d\'Ostende), Massenet, Casino: 9 m (2013 race day: 9 m between the barriers; 2025: 9-9.5 m)'],
        [43.739803, 7.427386, 9, ''],
        [43.740093, 7.427681, 9.5, 'Spelugues, Mirabeau, the Grand Hotel hairpin, Portier: 9.5 m (9-10.5 m)'],
        [43.740999, 7.430355, 9.5, ''],
        [43.740641, 7.430344, 10, 'the tunnel (not visible; its ends 9-10 m), the Nouvelle Chicane, the harbour, Tabac: 10 m (9.5-10.5 m)'],
        [43.735628, 7.421776, 10, ''],
        [43.735320, 7.421994, 11, 'Swimming Pool: 11 m (10.5 m on the way in, 12-13 m through it)'],
        [43.734406, 7.422386, 11, ''],
        [43.734055, 7.422443, 12, 'the quay from the Swimming Pool to Rascasse: 12 m (12-14 m)'],
        [43.732526, 7.423474, 12, ''],
        [43.732400, 7.423073, 10, 'Anthony Noghes and the start straight, beside the pit lane: 10 m, as before'],
      ],
    },
    // a street circuit: walls close to the kerbs; the city around it from scripts/fetch-city.mjs
    runoff: 2, city: true,
    center: [43.7362, 7.4243], relation: 148194, radius: 1500,
    // pitHug (written as the lane's `hug`, see src/trackPath.js): the reason, as a comment
    pitHug: 'OSM draws it midway to the Swimming Pool: pull it in beside the start straight',
    start: [43.7350269, 7.4212652], // OSM node 4937755860 raceway=start-finish
    corners: [
      ['Sainte-Devote', 43.73696, 7.42159], ['Massenet', 43.738406, 7.427848], ['Casino', 43.739407, 7.427192],
      ['Mirabeau', 43.741101, 7.428881], ['Grand Hotel Hairpin', 43.740213, 7.429608], ['Portier', 43.741078, 7.43027],
      ['Nouvelle Chicane', 43.737175, 7.425454], ['Tabac', 43.736749, 7.42219], ['Piscine', 43.735466, 7.421825],
      ['Rascasse', 43.732621, 7.42348], ['Anthony Noghes', 43.732382, 7.422539],
    ],
    about: `Circuit de Monaco: the streets of Monte Carlo, driven clockwise. Sainte-Devote, the
      climb up Beau Rivage to Massenet and Casino, the drop to Mirabeau, the Grand Hotel hairpin,
      Portier, the tunnel, the Nouvelle Chicane, Tabac, the Swimming Pool, Rascasse and Anthony
      Noghes.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.08, conifer: 0.2, city: true, sea: 0 }, // sea: water level (m above sea level), the Mediterranean
    // F1: 42 m, highest at Casino, lowest before Rascasse. The DEM includes buildings (the tunnel runs
    // under the Fairmont hotel): a median filter drops the spikes. From Portier to the Nouvelle Chicane
    // the DEM has the sea, the hotel and the hillside above the tunnel, and at Rascasse-Anthony Noghes
    // the buildings beside the road: both bridged. Mapzen follows the Beau Rivage climb better than EU-DEM.
    // re-fetch before the next relearn (#171): the committed profile was fetched at older positions
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 60, tol: 2, range: 42, gaps: [[1430, 2140], [2870, 3080]] },
  },
  barcelona: {
    name: 'Circuit de Barcelona-Catalunya', country: 'Spain', realLength: 4657, dir: 'cw',
    center: [41.57, 2.2611],
    start: [41.570986, 2.2620254], // OSM finish node 14202158171 on the pit straight (node 14202158170 sits at T12-T13)
    // keep the GP line: skip the old RACC chicane (1560896068, exits 921317985/1560896067), the inner T12-T13 link (1560896063, 921317983),
    // the unpaved old T10-T12 (921317981/2), the old Nissan chicane (975311489, 33742109), the T1 cut
    // (114293333/4) and the MotoGP long-lap-penalty loop (921317988)
    skipWays: [1560896068, 921317985, 1560896067, 1560896063, 921317983, 921317981, 921317982, 975311489, 33742109, 114293333, 114293334, 921317988],
    corners: [
      ['Elf (T1)', 41.564626, 2.25645], ['Renault (T3)', 41.564281, 2.252968], ['Repsol (T4)', 41.568408, 2.254355],
      ['Seat (T5)', 41.565427, 2.254066], ['Campsa (T9)', 41.570080, 2.256010], ['La Caixa (T10)', 41.572958, 2.261992],
      ['Banc Sabadell (T12)', 41.573235, 2.259110],
    ],
    about: `Circuit de Barcelona-Catalunya, Montmelo: the Grand Prix layout since 2023, without the
      final chicane (the last two corners are fast right-handers onto the pit straight).`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.22, conifer: 0.5 },
    // F1: 29.6 m (measured with the old chicane), highest at T12, lowest at T1
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1, range: 29.6 },
    // FIA's licence gives the lap a reference minimum width of 11 m (the list of 2025-05-06; unchanged
    // on 2025-09-01). `width` is the default and the narrowest stretch; minGap keeps the old 14 m
    // default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 11, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, read on the
        straightened strips (where a run-off's paint or the shadows stopped the detection, the strips
        by eye), rounded to 0.5 m (+-1 m), no stretch below the FIA's 11 m; see the comment in
        scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [41.570983, 2.262023, 14, "the pit straight, kept at the old 14 m (the pit lane is laid out against it; the aerial strips read 29-35 m with the lane and garages)"],
        [41.566034, 2.257864, 14, "the pit lane's exit is at 620 m: the road keeps 14 m as far as the lane runs beside it"],
        [41.565654, 2.257543, 12, "T1-T2 approach: 11.3-13 m (edge lines 11.5-12 m)"],
        [41.564217, 2.253201, 11, "T3-T4: 10.6-11.9 m between the edge lines"],
        [41.566497, 2.252585, 12, "12 m"],
        [41.568021, 2.253862, 11, "11 m (10-12.6 m)"],
        [41.565995, 2.256437, 12, "12 m"],
        [41.566286, 2.256892, 11, "11 m"],
        [41.567771, 2.257423, 12, "12 m"],
        [41.568468, 2.256715, 11, "11 m"],
        [41.572203, 2.260563, 12, "12 m"],
        [41.572940, 2.261993, 11, "the strip reads 10-11 m between the edge lines (T9 run)"],
        [41.573552, 2.258911, 12, "12 m"],
        [41.574708, 2.260721, 11, "11 m"],
        [41.574328, 2.262210, 14, "the pit entry (4217 m) and the pit straight, kept at the old 14 m: the lane is laid out against it"],
      ],
    },
  },
  redbullring: {
    name: 'Red Bull Ring', country: 'Austria', realLength: 4318, dir: 'cw',
    center: [47.2197, 14.7647],
    start: [47.2202964, 14.7667292], // OSM node 13826152422 'Finish Line' (untagged)
    about: `Red Bull Ring, Spielberg: the short Grand Prix layout on a Styrian hillside, driven
      clockwise. The climb from T1 up to the T3 hairpin is the steepest on the calendar.`,
    // the F1 lap runs straight through the T2 kink and round T1 on the road: OSM's 'Moto GP chicane' (a left-right jink either
    // side of the straight, crossing it at the junction node 47.22336, 14.75728; one avoid point on each half) and 'MotoGP Long
    // Lap Penalty' (a loop off T1's exit; the third point) are the motorcycles' ways round
    avoid: [[47.22310, 14.75714], [47.22371, 14.75744], [47.21928, 14.76036]],
    // the pit entry leaves the track on the inside of T9 behind white dashes only; the red/white hatched island between track and lane
    // is paint, and the pit wall begins where it ends, about 80 m after the entry (aerial imagery)
    pitOpen: { at: [[3822, 3905]], note: 'painted gore and dashes, no wall, between the track and the entry road (aerial imagery)' },
    // the tight points of the imported lap, in racing order (T2, T6, T7 and T8 are each two apexes close together)
    corners: [
      ['Turn 1', 47.21927, 14.76096], ['Turn 2', 47.22325, 14.75656], ['Turn 3', 47.22618, 14.75409],
      ['Turn 4', 47.22559, 14.76460], ['Turn 5', 47.22443, 14.76312], ['Turn 6', 47.22431, 14.75900],
      ['Turn 7', 47.22210, 14.76078], ['Turn 8', 47.22290, 14.76249], ['Turn 9', 47.22314, 14.76954],
      ['Turn 10', 47.22134, 14.77060],
    ],
    // FIA's licence gives the lap a reference width of 12 m (the list of 2025-12-01). `width` is the default
    // and the narrowest stretch; minGap keeps the old 14 m default's value (14 + 7.5 m), so the lap's geometry
    // does not change.
    width: 12, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs --asphalt 215 (the pale asphalt): 50 m
        blocks, checked on the straightened strips, rounded to 0.5 m (+-1 m), no stretch below the FIA's 12 m;
        see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [47.220297, 14.766734, 14, "the pit straight, kept at the old 14 m (the pit lane is laid out against it; 11.2-12.5 m between the edge lines)"],
        [47.220503, 14.759688, 14, "the pit lane's exit is at 596 m: the road keeps 14 m as far as the lane runs beside it"],
        [47.220868, 14.759302, 12, "T1 and on round the lap: 11.5-12.5 m between the edge lines on most blocks; 12 m, the FIA reference width, as the floor"],
        [47.225835, 14.761204, 12, "12 m up to the T4 approach"],
        [47.225790, 14.761730, 13, "the run to T4 (1950-2150 m): 13 m, read 14-15 m by the detection but 12.5-13 m on the strip (a pale paved run-off beside the left kerb)"],
        [47.225722, 14.763713, 13, "13 m"],
        [47.225707, 14.764243, 12, "12 m again from T4"],
        [47.223119, 14.763896, 12, "12 m up to the back straight"],
        [47.223124, 14.764425, 13, "the long right-hander before the straight (3350-3500 m): 13 m (wide kerb and paved run-off on the left read 14-14.5 m)"],
        [47.223138, 14.766014, 13, "13 m"],
        [47.223148, 14.766544, 12, "12 m on to T9"],
        [47.223082, 14.769687, 12, "12 m to the pit entry"],
        [47.222726, 14.770071, 14, "14 m from the pit entry (3837 m) along the lane to its exit: the old 14 m"],
      ],
    },
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.3, conifer: 0.75 },
    // F1: 63.5 m; the circuit quotes a 12% maximum incline (the climb from T1 to T3) and 9.3% maximum decline
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1, range: 63.5, pinSteep: false,
      // EU-DEM's 25 m cells and noise make the climb up to T3 peak at 14.4% and the drop to the pit entry at 11.7%: shaped to the circuit's quoted 12% and 9.3%
      features: [
        { name: 'T2-T3 climb', from: 1100, to: 1450, peakGrade: 0.12 },
        { name: 'drop to the pit entry', from: 3650, to: 3960, peakGrade: 0.093 },
      ] },
  },
  silverstone: {
    name: 'Silverstone', country: 'United Kingdom', realLength: 5891, dir: 'cw',
    center: [52.0717, -1.0167],
    // Road width (#131), between the painted edge lines (the track limits; kerbs and run-off are
    // outside it in the game too). OSM has no road-surface polygons here and `width` tags on three
    // ways only (15 m on Brooklands, Luffield and the Wellington Straight, round figures: the imagery
    // agrees on Brooklands, not on the other two), and the published figures are single numbers for
    // the whole lap (MotoGP: 15 m; Wikipedia: "parts of the circuit, such as the starting grid, are
    // 17 m", from before the 2011 Arena layout moved the grid). So the widths are measured off aerial
    // imagery by scripts/research/aerial-width.mjs: Esri World Imagery (zoom 19, ~0.18 m a pixel) as
    // of 2026-12, straightened along the lap, the edge lines found every 0.5 m and the median taken
    // per stretch; where that capture is under cloud (the Wellington Straight, Woodcote, the National
    // straight), the 2023 capture (Wayback releases 57965 and 6543), which reads 0.8 m narrower
    // than the current one where both are clear, plus 0.8 m. Rounded to 0.5 m: the imagery's lines
    // are 1-2 pixels wide and two captures differ by up to 1 m, so take them as +-1 m. Where Luffield
    // has a second line further out (an asphalt apron, 2 m), the width is to the inner one. `width` is the default and the narrowest stretch; minGap keeps the import's separation
    // of the lap's close sections as it was with the old constant 14 m (14 + 7.5 m).
    width: 12.5, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        2026-12, and its 2023 capture where the current one is under cloud) by
        scripts/research/aerial-width.mjs: the median over each stretch, rounded to 0.5 m (+-1 m);
        see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [52.068404, -1.023308, 14.5, 'Hamilton Straight: 14.2-14.6 m'],
        [52.070835, -1.020290, 14.5, ''],
        [52.071237, -1.019713, 15, 'Abbey, Farm: 14.7-15.3 m'],
        [52.071557, -1.015522, 15, ''],
        [52.072007, -1.014609, 16.5, 'Village, The Loop: 16-17 m'],
        [52.071641, -1.012663, 16.5, ''],
        [52.071467, -1.012040, 15, 'Aintree: 14.5-15.3 m'],
        [52.073015, -1.011480, 15, ''],
        [52.073534, -1.012277, 12.5, 'Wellington Straight: 12.0-13.0 m (2023 capture past its first 100 m; OSM\'s 15 m tag is a round figure)'],
        [52.076319, -1.017253, 12.5, ''],
        [52.076918, -1.018345, 15, 'Brooklands: 14.9-15.1 m (OSM: 15 m)'],
        [52.076647, -1.020077, 15, ''],
        [52.076112, -1.020184, 12.5, 'Luffield: 11.4-12.4 m to the inner of its two lines on the outside (to the outer one ~15 m, OSM\'s 15 m)'],
        [52.076361, -1.021690, 12.5, ''],
        [52.076851, -1.021328, 14.5, 'Woodcote: 14-15 m (2023 capture)'],
        [52.078616, -1.018302, 14.5, ''],
        [52.078677, -1.017430, 13.5, 'National straight: 12.8-13.8 m'],
        [52.078914, -1.013058, 13.5, ''],
        [52.078930, -1.012183, 15, 'Copse, Maggotts, Becketts, Chapel: 14.4-15.3 m'],
        [52.069700, -1.011316, 15, ''],
        [52.069069, -1.011877, 12.5, 'Hangar Straight: 12.4-12.9 m'],
        [52.065655, -1.014833, 12.5, ''],
        [52.064952, -1.015484, 15, 'Stowe, Vale, Club: 14.4-15.5 m'],
        [52.067646, -1.024248, 15, ''],
      ],
    },
    // "National Pit Straight" (Woodcote to Copse) is a lap way, not a pit lane, whatever its name says
    lapWays: [3571477],
    // the race starts from a line of its own up the Hamilton Straight (#235): OSM's raceway=finish
    // node at the exit of Club is the timing line
    grid: [52.0692308, -1.0222824],
    gridNote: `the grid's start line: the white line painted across the Hamilton Straight just before the
      bridge, 133.5 m on from the timing line, with the grid boxes behind it (Esri World Imagery: the
      current capture, and the 2018-2023 ones, which have the boxes painted). F1's race distance agrees:
      52 laps of 5.891 km less 306.198 km is 134 m. OSM's raceway=start/finish node 13036050130 is 15 m
      further on, past the bridge.`,
    about: `Silverstone, United Kingdom: the "Arena" Grand Prix layout used since 2011, driven
      clockwise. Start/finish on the Hamilton Straight between Club and Abbey, then Abbey, Farm,
      Village, The Loop, Aintree, the Wellington Straight, Brooklands, Luffield, Woodcote, the
      National pit straight, Copse, Maggotts-Becketts-Chapel, the Hangar Straight, Stowe, Vale and Club.`,
    kerbNote: 'black/white kerbs: Silverstone repainted them from the 2016 British GP on (cheaper to maintain)',
    kerb: [0x1b1b1d, WHITE],
    scenery: { trees: 0.16, conifer: 0.1 }, // open farmland with tree lines
    // F1: 11.3 m, most notably the drop after Stowe down to Vale and Club. EU-DEM 25 m, scaled to it,
    // because the Environment Agency LiDAR endpoint (SOURCES.silverstone in scripts/elevation-sources.mjs,
    // the better source for a circuit this flat) answered 429 for hours on 2026-12-23: delete this line
    // to go back to the LiDAR once it answers.
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 60, tol: 1, range: 11.3 },
  },
  // DO NOT regenerate src/tracks/hungaroring.js without relearning (node scripts/geo-check.mjs fails if you do): the file is the OSM snapshot of
  // 2026-11-04 and its profiles, tyre work and widths were made on it (2026-12-28). OSM has been edited since (node_modules/.cache/osm re-fetched
  // 2026-12-28): regenerating moves the line by 1.1 m on average, 2.2 m at most, and the start line by 0.2 m; the lap length is the same (4358.7 m).
  hungaroring: {
    name: 'Hungaroring', country: 'Hungary', realLength: 4381, dir: 'cw',
    center: [47.5789, 19.2486],
    pitWays: [231417580, 540411086], // 'Bokszutca' (Hungarian for pit lane)
    corners: [
      ['Turn 1', 47.582357, 19.242307], ['Turn 2', 47.580978, 19.2483], ['Turn 3', 47.582456, 19.24762],
      ['Turn 4', 47.586163, 19.250554], ['Turn 5', 47.588427, 19.250788], ['Turn 14', 47.578129, 19.251957],
    ],
    about: `Hungaroring, Mogyorod: a twisty circuit in a dusty valley bowl, driven clockwise.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.22, conifer: 0.2 },
    // F1: 34.7 m, dropping to T3 and climbing back to the main straight
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1, range: 34.7 },
    // FIA's licence gives the lap a reference width of 10 m (the list of 2025-05-06). `width` is the default and the narrowest
    // stretch; minGap keeps the old 14 m default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 10, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, rounded to 0.5 m (+-1 m),
        no stretch below the FIA's 10 m; where the pale asphalt defeated the edge detection (the pit straight, Turn 1 and
        the run to Turn 2, 550-1050 m, and the last corner) the strips were read by eye; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [47.579134, 19.247918, 14, "pit straight and the grid, kept at the old 14 m (the lane is laid out against it; the pale asphalt defeated the edge detection here, the strips read 14-15 m)"],
        [47.582491, 19.242608, 14, "the lane's exit is at 533 m and Turn 1 is run-off wide: 14 m"],
        [47.582431, 19.243934, 13.5, "the road narrows after Turn 1 (strip: about 13-14 m)"],
        [47.582169, 19.244922, 13, "13 m (read by eye on the strips: the pale asphalt defeats the edge detection from 550 m to 1050 m)"],
        [47.580896, 19.247338, 13, "13 m"],
        [47.580849, 19.248085, 12, "Turn 2: 12 m"],
        [47.582103, 19.247803, 12.5, "12-12.7 m measured"],
        [47.582527, 19.247628, 13.5, "Turn 3: 13.6 m measured"],
        [47.582939, 19.247889, 12, "12 m"],
        [47.585586, 19.249875, 12, "11.7-12.4 m measured"],
        [47.586320, 19.250590, 11.5, "11.5 m measured"],
        [47.587364, 19.250185, 10.5, "10-10.5 m measured"],
        [47.588065, 19.250059, 10, "9-9.5 m measured, 10 m here, the FIA reference width (floor)"],
        [47.579058, 19.253676, 10, "8.7-10.2 m measured through Turns 5-13: 10 m, the floor"],
        [47.578670, 19.253122, 11.5, "11-12 m measured"],
        [47.579238, 19.252029, 10.5, "10-10.5 m measured"],
        [47.579373, 19.250229, 10.5, "10.5 m measured, to the pit entry"],
        [47.579214, 19.250459, 14, "the pit entry (3784 m) to the lane exit: the old 14 m"],
      ],
    },
  },
  zandvoort: {
    name: 'Zandvoort', country: 'Netherlands', realLength: 4259, dir: 'cw',
    center: [52.3888, 4.5409],
    // Road width (#131), between the painted edge lines (the track limits; kerbs and run-off are
    // outside it in the game too). OSM tags every lap way `width=10`, one round figure for the whole
    // lap, and has no road-surface polygons; neither Wikipedia nor the circuit gives a figure. So the
    // widths are measured off aerial imagery: Esri World Imagery, zoom 19 (~0.11 m a pixel at 52 deg
    // N), here the Dutch national orthophoto (Beeldmateriaal.nl, 2025-01-13, 8 cm source pixels),
    // straightened along the lap by scripts/research/aerial-width.mjs. Its asphalt is pale, brighter
    // than the script's default cloud cut-off, so the edges were found with --asphalt 215, and checked
    // against --lines (line centre to line centre, 0.2-0.5 m less) and
    // by eye on the straightened strips (--strips): the median per stretch, rounded to 0.5 m (+-1 m).
    // Narrow almost everywhere, 9-10 m from Hunserug to the Mastersbocht; 15 m only from the
    // Mastersbocht to T10 and through the Hans Ernst chicane. Into
    // Tarzan the pit-exit lane runs beside the track behind a solid line that closes in on the
    // racing side until the lane joins (13 m down to ~8.5 m, then 12.5 m through the corner).
    // The banked corners (land.banking: Hugenholtz 14.5-12 m, Arie Luyendyk 12 m) keep their angles;
    // the road's tilt reaches out to the new edges. `width` is the default and the narrowest
    // stretch; minGap keeps the import's separation of the lap's close sections as it was with the
    // old constant 14 m (14 + 7.5 m).
    width: 9, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        the Dutch 2025 orthophoto) by scripts/research/aerial-width.mjs: the median over each stretch,
        rounded to 0.5 m (+-1 m); see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [52.389080, 4.540933, 13, 'main straight: 13.0-13.3 m (lines 12.6-13.6 m; OSM: 10 m on every way)'],
        [52.391727, 4.542768, 13, ''],
        [52.391197, 4.543666, 11.5, 'into Tarzan: the line that keeps the pit-exit lane apart closes in, 13 m to ~8 m (by eye)'],
        [52.390864, 4.543445, 9, ''],
        [52.390698, 4.543330, 12.5, 'Tarzan, Gerlach: 12.2-12.7 m (lines 11.6-12.8 m)'],
        [52.388951, 4.542488, 12.5, ''],
        [52.388835, 4.542025, 14.5, 'Hugenholtz (banked): 14-14.7 m in, 12.5 m out (by eye)'],
        [52.388606, 4.541306, 14.5, ''],
        [52.388312, 4.541271, 13, ''],
        [52.388136, 4.541589, 12, ''],
        [52.388145, 4.541965, 9.5, 'Hunserug, Slotemaker, Scheivlak, to the Mastersbocht: 8.7-10.2 m (lines 8.7-10.0 m)'],
        [52.386762, 4.551975, 9.5, ''],
        [52.386444, 4.551701, 15, 'Mastersbocht to Turn 10: 14.7-15.7 m (lines 14.5-15.4 m)'],
        [52.388016, 4.550152, 15, ''],
        [52.388049, 4.549565, 12, 'to Turn 11: 11.8-12.8 m (lines 11.5-11.9 m)'],
        [52.387616, 4.545087, 12, ''],
        [52.387449, 4.544403, 15, 'Hans Ernst chicane: 14-16.5 m (lines 15.3-16.3 m)'],
        [52.387455, 4.542296, 15, ''],
        [52.387276, 4.541980, 10.5, 'Turn 13, to Arie Luyendyk: 10.2-10.9 m (lines 10.1-11.2 m)'],
        [52.384407, 4.541997, 10.5, ''],
        [52.384382, 4.541617, 11, '10.6-11.2 m (lines 10.7-11.4 m)'],
        [52.384385, 4.540381, 11, ''],
        [52.384493, 4.539821, 12, 'Arie Luyendyk (banked): 12.1-13.5 m (lines 12.3-13.1 m; by eye 11.5-12 m)'],
        [52.385935, 4.538821, 12, ''],
        [52.386319, 4.539070, 13, 'main straight: 12.9-13.2 m'],
        [52.388930, 4.540833, 13, ''],
      ],
    },
    about: `Circuit Zandvoort: a roller-coaster circuit in the dunes by the North Sea, driven
      clockwise, with the banked Hugenholtz hairpin (T3) and Arie Luyendyk bocht (T14).`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.18, conifer: 0.5, dunes: true },
    // no F1 figure (sources say ~8-14 m): the data's shape, capped at 14 m. Both DEMs are coarse here (1 m
    // steps); Mapzen shows the Hunserug crest and the drop through Scheivlak, EU-DEM only 3 m in all.
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 0, tol: 1, maxRange: 14 },
  },
  monza: {
    name: 'Monza', country: 'Italy', realLength: 5793, dir: 'cw',
    center: [45.6156, 9.2811], relation: 284565,
    // no raceway=finish node: the start lights (OSM traffic_signals node 1828499259) on the pit straight
    start: [45.6189632, 9.2811729],
    about: `Autodromo Nazionale di Monza: the Grand Prix circuit in the royal park, driven clockwise.
      Rettifilo, Curva Grande, Roggia, the two Lesmos, Serraglio, Ascari, the back straight and
      the Parabolica (Curva Alboreto).`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.6, conifer: 0.1 },
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 60, tol: 1, range: 12.8 },
    // FIA's licence gives the lap a reference minimum width of 10 m (the list of 2025-05-06; unchanged
    // on 2025-09-01). `width` is the default and the narrowest stretch; minGap keeps the old 14 m
    // default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 10, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, checked on the
        straightened strips, rounded to 0.5 m (+-1 m), no stretch below the FIA's 10 m (the detection
        reads 8.6-9.7 m between the inner edges of the lines on most of the lap, below the 10 m minimum,
        so 10 m is the FIA floor, not a measurement); see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [45.618964, 9.281173, 14, "the pit straight, kept at the old 14 m (the pit lane is laid out against it; 11.6-12.6 m measured beside the lane)"],
        [45.620844, 9.281439, 14, "the pit lane's exit is at 184 m: the road keeps 14 m as far as the lane runs beside it"],
        [45.621291, 9.281495, 11, "11-12 m after the first corner approach (10.3-12 m)"],
        [45.621919, 9.281574, 10, "Variante del Rettifilo to the Roggia and Lesmo: 8.6-9.7 m between the inner edges of the edge lines, so the 10 m is the FIA's minimum used as the floor"],
        [45.612523, 9.283692, 10, "the Parabolica exit"],
        [45.612116, 9.283449, 11, "10.8-11.3 m on the approach to the pit straight"],
        [45.613265, 9.280790, 11, "11 m"],
        [45.613622, 9.280728, 14, "the pit entry (5228 m) and the pit straight, kept at the old 14 m: the lane is laid out against it, and the road is a full 14 m at the entry"],
      ],
    },
  },
  madring: {
    name: 'Madring', country: 'Spain', realLength: 5414, dir: 'cw',
    center: [40.465, -3.615], relation: 18813472,
    about: `Madring, Madrid: the new hybrid street circuit around IFEMA and Valdebebas, first raced
      in 2026, with the banked "La Monumental" T12.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.08, conifer: 0.3, city: true },
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 60, tol: 1, maxRange: 25 },
  },
  baku: {
    name: 'Baku City Circuit', country: 'Azerbaijan', realLength: 6003, dir: 'ccw',
    // Road width (#131). A street circuit: the road is what the barriers leave of the streets, and
    // they are only up for the race. OSM has no `width` tags on the lap's ways and no road-surface
    // polygons. The published figures (RaceFans, January 2016, from the organisers): 7.6 m at the
    // narrowest, Aziz Aliyev Street at the Old City walls (F1.com: "just 7.6 metres" between Turns 8
    // and 9; "the sequence of corners from turn eight to twelve ... as little as 7.6 metres"), and 13 m
    // at the widest. Aerial imagery (Esri World Imagery, straightened along the lap by
    // scripts/research/aerial-width.mjs --strips: the current capture of 2025-10-12, three weeks after
    // the race, with the pit wall and some race kerbs and lines still there, and the Wayback releases
    // 46399 and 45441, 2022-04-20 and 2021-05-16) shows the streets kerb to kerb, but trees, shadows and
    // the lean of tall buildings hide much of the old town; where it can be read the streets are wider
    // than the track (the barriers stand on the road): the start straight 16-16.5 m between the pit
    // wall and the outer kerb, Pushkin Street ~15 m, Khagani Street 13-15 m with its parking lanes,
    // the street from Turn 7 to the castle ~11 m with parked cars, the climb past the walls after Turn 8
    // 9.5 m between its lines. So: 13 m (the published widest) on Pushkin Street and the seafront, 12 m
    // (as before) on the town streets and on the start straight and Turn 1 (13 m there would lay the
    // pit lane out against a wider road: its garages start 26 m later and the boxes come 2.4 m closer
    // together, and 22-car races hit the pit-lane wall in the queue at the boxes), 9.5 m from Turn 7 to the castle, 7.5 m (7.6 m) from Turn 8 to Turn 9 and 8.5 m
    // round the walls to Turn 12. Take them as +-1.5 m. `width` is the default and the narrowest
    // stretch; minGap keeps the import's separation of the lap's close sections (the seafront run
    // beside the opposite carriageway) as it was with the old constant 12 m (12 + 7.5 m).
    width: 7.5, minGap: 19.5,
    widths: {
      about: `the width between the barriers: the published narrowest (7.6 m, Turns 8-9) and widest (13 m),
        placed along the lap with aerial imagery (Esri World Imagery 2025-10, 2022-04, 2021-05) of the
        streets kerb to kerb; +-1.5 m, see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [40.372405, 49.852363, 12, 'start straight and Turn 1: 12 m, as before (imagery: 16-16.5 m from the pit wall to the outer kerb, the outer barrier on the road; 13 m here moves the pit lane\'s garages 26 m and their boxes 2.4 m closer together)'],
        [40.374357, 49.854670, 12, ''],
        [40.374682, 49.854467, 13, 'Pushkin Street to Turn 2: the published widest, 13 m (imagery: ~15 m line to line)'],
        [40.375824, 49.853774, 13, ''],
        [40.376020, 49.853077, 12, 'Turn 2 to Turn 7 (Khagani St, Bulbul Ave, Zarifa Aliyeva St): 12 m (imagery: 13-15 m kerb to kerb with parking lanes, 11.5-13 m at Turns 5-6)'],
        [40.367360, 49.838472, 12, ''],
        [40.367456, 49.837921, 9.5, 'Turn 7 to the castle (Aziz Aliyev St): 9.5 m (imagery: ~11 m kerb to kerb, parked cars along it)'],
        [40.368479, 49.837467, 9.5, ''],
        [40.368693, 49.837349, 7.5, 'Castle (Turn 8) to Turn 9: 7.6 m between the walls, the narrowest (F1.com, RaceFans)'],
        [40.368847, 49.836765, 7.5, ''],
        [40.368848, 49.836413, 8.5, 'Turn 9 to Turn 12 round the walls: 8.5 m ("as little as 7.6 m" from Turn 8 to 12; imagery: 9.5 m between the street\'s lines)'],
        [40.369405, 49.835821, 8.5, ''],
        [40.369301, 49.835256, 12.5, 'Turn 12, down Istiglaliyyat St to Turn 14: 12.5 m (imagery: 11.5-13 m)'],
        [40.364143, 49.831061, 12.5, ''],
        [40.363773, 49.831472, 11.5, 'Niyazi St, Turn 14 to Turn 15: 11.5 m (imagery: 10-13 m)'],
        [40.362657, 49.834302, 11.5, ''],
        [40.362729, 49.834984, 13, 'Turn 15, Turn 16 and the seafront run (Neftchilar Ave) to the line: the published widest, 13 m (imagery: the carriageway 17-22 m kerb to kerb, with its bus lane)'],
        [40.370856, 49.847584, 13, ''],
        [40.370997, 49.848018, 12, 'to the start straight'],
      ],
    },
    // a street circuit: walls close to the kerbs; the city around it from scripts/fetch-city.mjs
    runoff: 3, city: true,
    center: [40.3685, 49.8433], relation: 11266687, radius: 2500,
    // OSM node 13826310747 name="Finish Line" (not tagged raceway=finish)
    start: [40.3721915, 49.8517072],
    // placed at the tight points of the imported lap (OSM names none of them); Castle: T8, the
    // narrowest turn, under the old city walls
    corners: [
      ['Turn 1', 40.373357, 49.855152], ['Turn 2', 40.37611, 49.853548], ['Turn 3', 40.373045, 49.844216],
      ['Turn 7', 40.36715, 49.838133], ['Castle (T8)', 40.368705, 49.837332], ['Turn 12', 40.369398, 49.835843],
      ['Turn 15', 40.362555, 49.83479], ['Turn 16', 40.365554, 49.837854],
    ],
    about: `Baku City Circuit: streets of the Azerbaijani capital, driven anticlockwise. The narrow
      climb past the old city walls at the castle section and the 2.2 km flat-out run along the
      seafront boulevard to the start line.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.06, conifer: 0.1, city: true, sea: -28 }, // the Caspian is 28 m below sea level
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 100, tol: 2, range: 26.8 },
  },
  singapore: {
    name: 'Marina Bay', country: 'Singapore', realLength: 4940, dir: 'ccw',
    center: [1.2914, 103.864], relation: 421263,
    // Road width (#131). OSM has no `width` tags and no road-surface polygons here, and there is no
    // published figure per section (nor for the lap). Every lap way is one way, so the track takes
    // the whole carriageway; OSM's `lanes` tags are the check (about 3.3 m a lane). The widths are
    // measured off aerial imagery (Esri World Imagery, zoom 19, ~0.3 m a pixel, as of 2026-12) by
    // eye, kerb to kerb (or pit wall / truss / painted edge line where there is one), on the
    // straightened strips of scripts/research/aerial-width.mjs --strips (--half 30) and, in the
    // corners, on top-down crops: the edge detection alone stops at lane lines, tree shadow and
    // parked cars on these public roads. Rounded to 0.5 m; take them as +-1 m (+-1.5 m in the
    // hairpins and under the flyovers, where the imagery is hidden or bent). `width` is the default
    // and the narrowest stretch (Anderson Bridge); minGap keeps the import's separation of the
    // lap's close sections as it was with the old constant 13 m (13 + 7.5 m).
    width: 9, minGap: 20.5,
    widths: {
      about: `the carriageway's width, kerb to kerb, read by eye off aerial imagery (Esri World Imagery,
        2026-12) on scripts/research/aerial-width.mjs's straightened strips and top-down crops,
        checked against OSM's lanes tags; rounded to 0.5 m (+-1 m); see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [1.290467, 103.864354, 14, 'pit straight at the timing line: 13.5-14.5 m, pit wall to the yellow kerb'],
        [1.291360, 103.864250, 15, 'pit straight along the grid: 15-15.5 m'],
        [1.292963, 103.864022, 15, ''],
        [1.293408, 103.863955, 14, 'run to Turn 1 under the flyovers: 13-14 m'],
        [1.294292, 103.863810, 13.5, 'Turn 1: 13.5 m'],
        [1.294673, 103.862959, 15, 'Turn 2: 14.5-16 m'],
        [1.294749, 103.862512, 14, ''],
        [1.294425, 103.862377, 13, 'Turn 3: ~13 m (by eye off a top-down crop)'],
        [1.293886, 103.862354, 12, 'Turn 3 to Turn 4: 12-12.5 m (the western carriageway)'],
        [1.292700, 103.862765, 12, ''],
        [1.292349, 103.862843, 10.5, 'Republic Boulevard to Turn 5: 10-11.5 m (two lanes, OSM lanes=2)'],
        [1.291417, 103.862741, 10.5, ''],
        [1.291261, 103.862326, 14, 'Turn 5: ~14 m'],
        [1.291297, 103.861968, 14.5, 'out of Turn 5, under the flyovers: 14.5-16 m'],
        [1.291336, 103.861071, 16, ''],
        [1.291366, 103.860533, 20, 'Raffles Boulevard: 20-21 m (one way, six lanes)'],
        [1.291457, 103.859187, 20, ''],
        [1.291595, 103.858576, 15.5, 'Raffles Boulevard past Suntec: 14-16.5 m (five lanes)'],
        [1.292938, 103.856235, 15.5, ''],
        [1.293112, 103.855832, 16, 'Turn 7: ~16 m'],
        [1.292756, 103.855570, 14, 'Nicoll Highway: 13.5-14 m (the southbound carriageway, four lanes)'],
        [1.291734, 103.855002, 14, ''],
        [1.291581, 103.854742, 13, 'Turn 8 and Stamford Road: ~13 m (four lanes; its right side under trees)'],
        [1.292508, 103.853766, 13, ''],
        [1.292490, 103.853365, 12, 'Turn 9: ~12 m'],
        [1.292127, 103.853108, 10, 'St Andrew\'s Road along the Padang: 9.5-10.5 m'],
        [1.290084, 103.851969, 9.5, 'end of St Andrew\'s Road: 8.5-9.5 m'],
        [1.289455, 103.851620, 10, ''],
        [1.288884, 103.851727, 10, 'Turn 10 to Anderson Bridge: 9.5-10.5 m'],
        [1.287653, 103.852620, 9.5, ''],
        [1.287445, 103.852844, 9, 'Anderson Bridge: 9 m between the arch trusses'],
        [1.287104, 103.853262, 9, ''],
        [1.286774, 103.853510, 11, 'Turn 13 hairpin: ~11 m (by eye)'],
        [1.286921, 103.853823, 15, 'Esplanade Bridge and Esplanade Drive: 14.5-15.5 m (four lanes)'],
        [1.290913, 103.854862, 14.5, ''],
        [1.291219, 103.855113, 14, 'Turn 14: ~14 m'],
        [1.290936, 103.855461, 16, 'Raffles Avenue past the Esplanade: 15.5-16 m (five lanes)'],
        [1.289994, 103.856549, 14.5, ''],
        [1.289750, 103.857399, 12.5, ''],
        [1.289721, 103.857938, 12, 'Raffles Avenue: 12-13 m (four lanes)'],
        [1.289582, 103.860543, 12, ''],
        [1.289021, 103.861315, 12, 'Turn 16, under the Benjamin Sheares Bridge: ~12 m'],
        [1.288788, 103.861955, 11.5, 'the bay straight (2023): 11-11.5 m'],
        [1.288690, 103.863120, 11.5, ''],
        [1.288667, 103.863928, 13, 'the last corners: 13-13.5 m'],
        [1.289237, 103.864352, 13.5, ''],
        [1.289842, 103.864427, 15, 'onto the pit straight: 15 m'],
      ],
    },
    // OSM node 13826310653 name="Finish Line" (not tagged raceway=finish)
    start: [1.290463, 103.8643543],
    grid: [1.2916929, 103.8642117], // OSM node 4281759834 name="Start Line" (#235)
    gridNote: `the grid's start line: OSM node 4281759834 "Start Line" (race course=start_end), 137 m on
      from the timing line; the imagery (Esri World Imagery) has a white line across the road there
      with the grid boxes behind it. F1's race distance agrees: 62 laps of 4.927 km less 305.337 km is 137 m.`,
    about: `Marina Bay Street Circuit, Singapore: the 2023 layout (without the old T16-T19
      section under the grandstand), driven anticlockwise around the Padang and Marina Bay.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    night: 'the original F1 night race (2008)', // floodlit night race
    scenery: { trees: 0.18, conifer: 0, palms: true, city: true },
    corners: [
      ['Turn 1', 1.29433, 103.86377], ['Esplanade', 1.29312, 103.85587], ['Anderson Bridge', 1.28812, 103.85238],
      ['Bay', 1.28666, 103.8537], ['Sheares', 1.28944, 103.86124],
    ],
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 250, tol: 1.5, range: 5.3 },
  },
  cota: {
    name: 'Circuit of the Americas', country: 'United States', realLength: 5513, dir: 'ccw',
    center: [30.1328, -97.6411],
    // the COTA Short Track way shares nodes with the GP lap and offered a hooked detour at T6-T7
    skipWays: [1482931764],
    // T17-T18: OSM carries the long right-hand sweep as a run of unequal arcs (67 to 1067 m over
    // 20 m windows; the two ways' nodes are irregular, with a 42 m gap between them), and the AI ran it
    // on its right limit and off: eased to at least 130 m within 165 m of its middle. The centreline
    // moves up to 4.5 m (at s 4300, OSM's 67 m arc), the lap 10 m shorter.
    ease: [[30.133755, -97.63768, 130, 165]],
    // Road width (#131), between the painted edge lines (the track limits; kerbs and the painted
    // run-off are outside it in the game too). OSM has no `width` tags here, but it does have
    // road-surface polygons (area:highway=raceway, read by scripts/research/polygon-width.mjs),
    // and the published figures give no width at all (Wikipedia: "a deliberate widening of
    // corners, to encourage drivers to follow multiple racing lines"). So the widths are measured
    // off aerial imagery by scripts/research/aerial-width.mjs: Esri World Imagery (zoom 19, ~0.26 m a
    // pixel at 30 deg N) as of 2026-12, straightened along the lap, the edge lines found every 0.5 m
    // and the median taken per 25 m. The polygons agree within ~0.5 m nearly everywhere. The
    // stadium section (T13-T16) is blurry in the current capture and the detection wanders there,
    // so its widths are read by eye off the straightened strips and checked against the polygons
    // and the 2023 capture (Wayback release 1034, which reads ~0.8 m narrower than the current one
    // where both are clear, as at Silverstone). Rounded to 0.5 m; take them as +-1 m. Single
    // 25 m blocks at apexes that read narrower (T2, T7, T9, T14: 9-11.5 m) are the detection
    // stopping at kerbs or tyre marks, not the road. `width` is the default and the narrowest
    // stretch; minGap keeps the import's separation of the lap's close sections as it was with the
    // old constant 14 m (14 + 7.5 m).
    width: 12.5, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        2026-12; by eye and against its 2023 capture in the stadium section) by
        scripts/research/aerial-width.mjs: the median over each stretch, rounded to 0.5 m (+-1 m),
        checked against OSM's road-surface polygons; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [30.131784, -97.639668, 14.5, 'start/finish straight: 14.0-14.6 m (polygons 14.8); the centreline runs ~2 m left of the road\'s middle here'],
        [30.130509, -97.637785, 14.5, ''],
        [30.130347, -97.637536, 21.5, 'Turn 1 braking zone: the road opens out past the end of the pit exit line, 20-23 m'],
        [30.130105, -97.637097, 28.5, 'Turn 1 entry: 28-29.5 m (polygons 28)'],
        [30.130104, -97.636813, 20, 'Turn 1 apex: 18-20 m'],
        [30.130362, -97.636820, 16, 'Turn 1 exit: 15.5-16.5 m'],
        [30.130787, -97.636990, 14.5, ''],
        [30.131511, -97.637272, 12.5, 'Turn 2 to Turn 10 (the climb, the esses): 12.0-13.3 m, esses 12.2-13.0 m (polygons 12.3-13)'],
        [30.137775, -97.625812, 12.5, ''],
        [30.138642, -97.624985, 14, ''],
        [30.139172, -97.624504, 24, 'Turn 11 entry: 18-25 m (polygons 24)'],
        [30.139432, -97.624662, 16.5, 'Turn 11 exit: 15-17.5 m'],
        [30.139313, -97.625163, 14.5, ''],
        [30.139123, -97.625857, 13.5, 'back straight: 12.7-14.3 m (polygons 13.5-14.3)'],
        [30.137795, -97.632485, 13.5, ''],
        [30.137678, -97.633516, 15.5, 'run to Turn 12: 15.0-16.0 m (polygons 15-16)'],
        [30.137473, -97.635634, 16, ''],
        [30.137389, -97.636460, 18.5, 'Turn 12: 17-19 m (polygons 19.3; 22-24 m for ~15 m on the outside at the apex)'],
        [30.137113, -97.636515, 15.5, ''],
        [30.136901, -97.636321, 15, 'Turn 13, Turn 14: 14.5-16 m by eye (2023 capture +0.8 m: 14.5-15.9; polygons 14-15.8)'],
        [30.135630, -97.636425, 15, ''],
        [30.136117, -97.636684, 12.5, 'Turn 15: 12-12.5 m'],
        [30.136419, -97.636996, 12.5, ''],
        [30.136587, -97.637408, 16, 'Turn 15 exit: 15-18 m (polygons 17.5)'],
        [30.136502, -97.637770, 12.5, 'Turn 16 to Turn 19: 12.0-12.8 m (polygons 12.5-13)'],
        [30.135121, -97.636926, 12.5, ''],
        [30.134815, -97.636845, 15.5, 'Turn 17 entry: 15-16 m (polygons 15)'],
        [30.134459, -97.636885, 12.5, ''],
        [30.135520, -97.640754, 12.5, ''],
        [30.135394, -97.641250, 14, 'Turn 19 to Turn 20: 13.8-14.5 m (polygons 13.8)'],
        [30.134775, -97.642866, 14, ''],
        [30.134590, -97.643340, 13, 'Turn 20: 12.6-13.0 m'],
        [30.134173, -97.643196, 14.5, ''],
      ],
    },
    about: `Circuit of the Americas, Austin: driven anticlockwise. The steep climb to the T1
      hairpin, the fast esses, the long back straight and the stadium section.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.1, conifer: 0.1 },
    elevation: { dataset: 'ned10m', label: 'USGS NED 1/3 arc-second (10 m)', median: 0, tol: 1, range: 30.9 },
  },
  mexico: {
    name: 'Autodromo Hermanos Rodriguez', country: 'Mexico', realLength: 4304, dir: 'cw',
    center: [19.4042, -99.0907], relation: 16251935,
    // No measured widths (#314): the flat 14 m is the FIA's reference width (list of 2025-05-06). The imagery (Esri World Imagery,
    // scripts/research/aerial-width.mjs) reads 14.4-14.9 m on the pit straight but 7.7-12.8 m round the infield (s 400-2500), where
    // trucks and service vehicles stand along the asphalt (strip checked by eye at s 1500-1750) and the edge detector takes them for
    // the road's edge; stands and shadow hide much of the rest. Do not batch it from the imagery as it is.
    // OSM has the timing line only as a node named 'Finish Line' (no raceway tag)
    start: [19.4062874, -99.0949202],
    // the grid's start line (#235): OSM's 'Start Line' node 13826403209, 134 m on, is at the podium
    // bridge, where the imagery has no line; the F1 grid's is 228 m on
    grid: [19.4060017, -99.0927681],
    gridNote: `the grid's start line: the white line painted across the straight 228 m on from the
      timing line, the grid boxes running back from it under the podium bridge (Esri World Imagery,
      Wayback release 64776; the current capture has only another series' boxes, to 110 m). F1's race
      distance agrees: 71 laps of 4.304 km less 305.354 km is 230 m. OSM's 'Start Line' node 13826403209,
      134 m on, is at the podium bridge, with no line there.`,
    // Formula E links and the pre-2015 full Peraltada (the F1 lap goes through the Foro Sol)
    skipWays: [772754604, 772754607, 823823138, 772754609, 772754606, 1128592397, 772755822, 605367312, 823823139],
    about: `Autodromo Hermanos Rodriguez, Mexico City: driven clockwise, 2,240 m above sea level.
      The long run to T1, the esses, and the Foro Sol baseball stadium section before the
      Peraltada.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.25, conifer: 0.2 },
    corners: [
      ['Turn 1', 19.404763, -99.083472], ['Turn 4', 19.398168, -99.086159], ['Turn 6', 19.397173, -99.086858],
      ['Esses', 19.40055, -99.087271], ['Foro Sol', 19.405347, -99.095248], ['Peraltada', 19.406257, -99.096315],
    ],
    // F1: 2.8 m. A city DEM: the median drops buildings and bridges
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 250, tol: 3, range: 2.8 },
  },
  interlagos: {
    name: 'Interlagos', country: 'Brazil', realLength: 4309, dir: 'ccw',
    center: [-23.7036, -46.6997], relation: 6781071,
    // timing line: OSM node 'Finish Line' (untagged); the grid's 'Start Line' is 60 m further down the straight
    start: [-23.7032239, -46.7001274],
    about: `Autodromo Jose Carlos Pace, Interlagos, Sao Paulo: driven anticlockwise in a hilly
      bowl. The Senna S, the Reta Oposta, the infield, and the long uphill flat-out climb from
      Juncao past the pits.`,
    kerbNote: 'green/yellow kerbs, the colours of Brazil (some also carry white)',
    kerb: [0x1e9e3a, 0xffd100],
    scenery: { trees: 0.3, conifer: 0.1 },
    // F1: 43 m, highest between the line and T1, lowest at T5 (Descida do Lago)
    // re-fetch before the next relearn (#171): the committed profile was fetched at older positions
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 60, tol: 3, range: 43 },
    // The track's own published width is 12 to 15 m (Prefeitura de Sao Paulo, Autodromo de Interlagos, 'Pista Oficial':
    // https://prefeitura.sp.gov.br/web/autodromodeinterlagos/pistaoficial), above FIA's licence reference width of 10 m
    // (the list of 2025-05-06): so 12 m is the floor. `width` is the default and the narrowest stretch; minGap keeps the old
    // 14 m default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 12, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, rounded to 0.5 m (+-1 m), no stretch
        below 12 m, the minimum of the circuit's published 12-15 m (Prefeitura de Sao Paulo): the detection reads 6-10 m on
        long stretches (the Reta Oposta, Ferradura, the run to Juncao), where trees and building shadows cover the edge lines,
        so 12 m is the published floor there, not a measurement; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [-23.703307, -46.700104, 14, "the pit straight and the start, kept at the old 14 m (the lane is laid out against it; 11-12.7 m measured beside it)"],
        [-23.702963, -46.694936, 14, "the pit lane's exit is at 1054 m (it runs past the Senna S and the Curva do Sol): the road keeps 14 m as far as the lane runs beside it"],
        [-23.702439, -46.694796, 12, "12 m: the published minimum (see the note above); 7-12 m measured from Reta Oposta to Descida do Lago, in tree and building shadow"],
        [-23.699743, -46.694087, 12, "12 m"],
        [-23.699464, -46.694553, 12.5, "Descida do Lago exit: 11.4-13.2 m measured"],
        [-23.699785, -46.696355, 12.5, "12.5 m"],
        [-23.700070, -46.696595, 12, "Ferradura and Curva do Laranjinha: 6-10 m measured (shadow), 12 m, the published minimum"],
        [-23.701794, -46.699842, 12, "12 m"],
        [-23.701441, -46.699915, 13.5, "the Esse and Pinheirinho: 12.6-15.4 m measured"],
        [-23.699323, -46.699484, 13.5, "13.5 m"],
        [-23.698890, -46.699612, 14.5, "Bico de Pato: 14.5-16 m measured"],
        [-23.698553, -46.699179, 15, "15 m, the published maximum"],
        [-23.698815, -46.698910, 12, "the run to Mergulho and Juncao: 10-12.5 m measured, 12 m"],
        [-23.697893, -46.699686, 12, "Juncao to Subida dos Boxes: 7.5-11.5 m measured, the stretch under the trees at Cafe unreadable: 12 m"],
        [-23.698452, -46.699990, 14, "the pit entry (3924 m) to the lane exit: the old 14 m"],
      ],
    },
  },
  lasvegas: {
    name: 'Las Vegas Strip Circuit', country: 'United States', realLength: 6201, dir: 'ccw',
    center: [36.1147, -115.1640], relation: 16696508, radius: 2500,
    // Road width (#131). OSM has no `width` tags and no road-surface polygons here, and there is no
    // published figure. The widths are read by eye off aerial imagery (Esri World Imagery, zoom 19,
    // ~0.24 m a pixel) on the straightened strips of scripts/research/aerial-width.mjs --strips
    // (--half 30): the edge detection alone stops at lane lines, shadows and traffic. There is no
    // capture from race week (the captures are 2022-01, 2022-08, 2023-04 and 2025-09), so the
    // barriers and the F1 edge lines on the public roads are not in the imagery. On the purpose-built
    // paddock section the painted edge lines are, and the width is between them (current capture).
    // On the public roads it is the carriageway the OSM line follows, kerb to median: every lap way
    // is a one-way carriageway, and F1 races the Strip southbound only. OSM's `lanes` tags are the
    // check (about 3.4 m a lane). The Strip and Harmon Avenue are read off the 2023-04 capture
    // (Wayback release 47963; the current one has the casinos' long shadows across the Strip), and
    // the Sphere and the paddock off the current one (both rebuilt since 2023). Rounded to 0.5 m:
    // take them as +-1 m (+-1.5 m in the junctions and on Harmon Avenue's east end). `width` is the
    // default and the narrowest stretch; minGap keeps the import's separation of the lap's close
    // sections as it was with the old constant 14 m (14 + 7.5 m).
    // The floor: no stretch is narrower than 12.5 m. FIA's list of licensed circuits (2025-05-06) gives
    // Las Vegas a reference width of 13 m, and Appendix O defines that as the circuit's minimum width
    // rounded up to the next whole metre (Singapore's 9 m there matches its 9 m Anderson Bridge here):
    // so the lap is more than 12 m wide everywhere. Published figures agree (12-15 m: Motorsport.com,
    // Sky Sports). On Koval Lane, Sands Avenue, the road to the Sphere, Harmon Avenue and the paddock
    // section the one carriageway (or the painted lines) is 9.5-12 m, so F1's walls stand partly across
    // the centre line; the whole road (23-28 m kerb to kerb on Koval Lane and Harmon Avenue) would be far
    // over 15 m. Without a race-week capture the wall line can't be read, so those stretches take the
    // floor, 12.5 m (the middle of 12-13 m); the note on each knot keeps what the imagery shows.
    width: 12.5, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines on the paddock section, and kerb to median of the
        carriageway the lap follows on the public roads, read by eye off aerial imagery (Esri World
        Imagery: 2025-09, and the 2023-04 capture on the Strip and Harmon Avenue) on
        scripts/research/aerial-width.mjs's straightened strips, checked against OSM's lanes tags;
        rounded to 0.5 m (+-1 m); no stretch below 12.5 m, as FIA's licence gives the lap a minimum width
        over 12 m (reference width 13 m); see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [36.108664, -115.162561, 14, 'pit straight: 13.5-14.5 m between the painted edge lines'],
        [36.110549, -115.160495, 14, ''],
        [36.110956, -115.160401, 14, 'Turn 1: 14.5-16 m; kept at 14 m, as the pit straight, while the pit lane runs beside it (a wider road here would move the whole lane out: PitPath lays it out against the widest road it passes clear of)'],
        [36.111162, -115.160876, 14, ''],
        [36.111109, -115.161420, 12.5, 'the paddock section to Koval Lane: 10-11.5 m between the painted edge lines; 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.110961, -115.163803, 12.5, ''],
        [36.111442, -115.163933, 13, 'Koval Lane, south end: 12.5-14 m (the northbound carriageway and its turn lane)'],
        [36.112647, -115.163941, 13, ''],
        [36.113187, -115.163953, 12.5, 'Koval Lane: 10.5-11 m, kerb to the double yellow line (the northbound carriageway; OSM lanes 2-3); 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.118402, -115.163990, 12.5, ''],
        [36.118942, -115.163995, 12.5, 'the turn off Koval Lane: ~12 m; 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.119207, -115.163689, 12.5, 'east to the Sphere: 9-10 m (the eastbound carriageway, a planted median on its left); 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.119195, -115.162465, 12.5, ''],
        [36.119184, -115.161909, 12.5, 'round the Sphere: 11-12.5 m (current capture); 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.120992, -115.160282, 12.5, ''],
        [36.121290, -115.160602, 14, 'past the Sphere: 13-16 m'],
        [36.121886, -115.160420, 14, ''],
        [36.122219, -115.160503, 12.5, 'Sands Avenue beside the Sphere: 10.5-11.5 m (the westbound carriageway); 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.122291, -115.163837, 12.5, ''],
        [36.122480, -115.164415, 12.5, 'Sands Avenue: 11.5-12 m; 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.122601, -115.165288, 12.5, ''],
        [36.122922, -115.165819, 14, 'Sands Avenue west: 13.5-14.5 m'],
        [36.125259, -115.167721, 14, ''],
        [36.125370, -115.168145, 15, 'into Turn 12: 14-16.5 m (2023 capture)'],
        [36.125511, -115.169018, 15, ''],
        [36.125395, -115.169483, 16, 'Turn 12, onto the Strip: ~16 m'],
        [36.124833, -115.169833, 13, 'the Strip (southbound, median to kerb): 13-13.5 m (2023 capture)'],
        [36.123480, -115.170712, 13, ''],
        [36.123321, -115.170816, 16, 'the Strip at Fashion Show: 16-17 m (turn lanes)'],
        [36.122228, -115.171591, 16, ''],
        [36.121901, -115.171776, 14, 'the Strip: 13.5-14 m (2023 capture; four lanes)'],
        [36.116549, -115.172990, 14, ''],
        [36.116099, -115.172991, 16, 'the Strip at Flamingo Road: 15.5-20 m (turn lanes)'],
        [36.114750, -115.172985, 16, ''],
        [36.114211, -115.173019, 15, 'the Strip: 15-16 m'],
        [36.112773, -115.173058, 15, ''],
        [36.112324, -115.173079, 18, 'the Strip past the Bellagio: 19-21 m'],
        [36.111964, -115.173093, 16, 'the Strip to Harmon Avenue: 15-17 m'],
        [36.109357, -115.173143, 16, ''],
        [36.108684, -115.172991, 16, 'onto Harmon Avenue: ~16 m'],
        [36.108300, -115.172522, 12.5, 'Harmon Avenue: 11.5-13 m (the eastbound carriageway; 2023 capture); 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.107968, -115.171205, 12.5, ''],
        [36.107968, -115.170648, 14.5, '14-15 m'],
        [36.107964, -115.170091, 14.5, ''],
        [36.107958, -115.169535, 12.5, 'Harmon Avenue east: ~12 m (OSM lanes 3-4; the imagery can\'t separate the two directions here); 12.5 m here, the floor from the FIA minimum width (see above)'],
        [36.107952, -115.164192, 12.5, ''],
        [36.108079, -115.163550, 14, 'into the paddock: 14-15 m'],
        [36.108516, -115.162723, 14, ''],
      ],
    },
    // the start line is OSM's raceway=finish node 13016217985, the timing line (#235)
    grid: [36.1092838, -115.1618816], // OSM node 13016217986 raceway=start
    gridNote: `the grid's start line: OSM node 13016217986 raceway=start, 92 m on from the timing line;
      the imagery (Esri World Imagery) has a white line across the road there with the grid boxes behind
      it. F1's race distance agrees: 50 laps of 6.201 km less 309.958 km is 92 m.`,
    about: `Las Vegas Strip Circuit: a night street circuit, driven anticlockwise, with a 1.9 km
      flat-out run up the Strip past the casinos.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    night: 'Saturday-night race on the Strip', // floodlit night race
    scenery: { trees: 0.0, desert: true, city: true },
    corners: [
      ['Turn 1', 36.11084, -115.160346], ['Koval Lane', 36.119195, -115.163966], ['Sphere', 36.120944, -115.160148],
      ['Sands Avenue', 36.122314, -115.164045], ['The Strip', 36.125545, -115.169356], ['Harmon Avenue', 36.108838, -115.173145],
    ],
    // no published figure: NED 10 m shows the gentle real slope (the Strip climbs ~12 m from Sands Avenue south to Harmon)
    elevation: { dataset: 'ned10m', label: 'USGS NED 1/3 arc-second (10 m)', median: 60, tol: 0.5, maxRange: 20 },
  },
  // Hand trim of the learned profile (aipaceMc.js), re-apply after every relearn: node scripts/pace-trim.mjs lusail 0.93 3450-3800,4250-4400
  // (T12-T16: Expert hit the walls and punctured there on the learned profile).
  lusail: {
    name: 'Lusail International Circuit', country: 'Qatar', realLength: 5419, dir: 'cw',
    center: [25.49, 51.4542],
    // the timing line: OSM node 14134811030 (raceway=start-finish)
    start: [25.4890496, 51.4497373],
    // the tight points of the imported lap, in racing order: T1, T6 and T16 where this config always had them; T1 spans two apexes
    // (s 482 and 548) and T7 and T8 are merged pairs
    corners: [
      ['Turn 1', 25.493362, 51.447949], ['Turn 2', 25.49263, 51.45057], ['Turn 3', 25.49443, 51.45077],
      ['Turn 4', 25.49713, 51.45362], ['Turn 5', 25.49629, 51.45473], ['Turn 6', 25.494039, 51.453144],
      ['Turn 7', 25.494495, 51.456765], ['Turn 8', 25.493295, 51.45616], ['Turn 9', 25.49199, 51.45556],
      ['Turn 10', 25.49125, 51.45357], ['Turn 11', 25.49004, 51.45485], ['Turn 12', 25.48995, 51.45901],
      ['Turn 13', 25.48852, 51.46001], ['Turn 14', 25.48693, 51.45885], ['Turn 15', 25.48731, 51.4558],
      ['Turn 16', 25.483991, 51.45369],
    ],
    // no published figure: essentially flat; DEM noise becomes gentle grades
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 200, tol: 2.5, maxRange: 8 },
    about: `Lusail International Circuit: a flowing desert circuit of medium and fast corners,
      driven clockwise under floodlights.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    // FIA's licence gives the lap a reference width of 12 m (the list of 2025-12-01). `width` is the default
    // and the narrowest stretch; minGap keeps the old 14 m default's value (14 + 7.5 m), so the lap's geometry
    // does not change.
    width: 12.5, minGap: 21.5,
    widths: {
      about: `the width between the centres of the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs --lines: 100 m blocks, checked on the straightened
        strips, rounded to 0.5 m (+-1 m), no stretch below the FIA's 12 m; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [25.489053, 51.449736, 14.5, "the pit straight and T1's approach (14.2-14.6 m between the line centres), which also keeps the old 14 m as far as the pit lane's exit (368 m)"],
        [25.493110, 51.448822, 14.5, "14.5 m up to the exit of T1"],
        [25.492872, 51.449244, 13, "T2 (700-900 m): 12.9-13.7 m"],
        [25.493035, 51.450746, 13, "13 m"],
        [25.493395, 51.450745, 12.5, "round the lap: 12.1-12.7 m between the line centres on most blocks; 12.5 m (the FIA reference width is 12 m)"],
        [25.494780, 51.450977, 12.5, "12.5 m"],
        [25.495048, 51.451243, 13, "T3 to T4 (1100-1300 m): 12.9-13.5 m"],
        [25.496110, 51.452318, 13, "13 m"],
        [25.496377, 51.452586, 12.5, "12.5 m through the T4-T5 U-turn and on"],
        [25.493915, 51.453578, 12.5, "12.5 m up to T6"],
        [25.494015, 51.453855, 13, "T6 and the run after it (2000-2100 m): 12.9 m"],
        [25.494282, 51.454595, 13, "13 m"],
        [25.494382, 51.454872, 12.5, "12.5 m"],
        [25.488011, 51.459769, 12.5, "12.5 m up to T12"],
        [25.487707, 51.459556, 13, "T12 to T15 (3800-4300 m): 12.6-13.1 m"],
        [25.487195, 51.455599, 13, "13 m"],
        [25.486897, 51.455382, 12.5, "12.5 m on to the pit entry"],
        [25.485536, 51.454611, 12.5, "12.5 m"],
        [25.485199, 51.454421, 14.5, "14.5 m from the pit entry (4531 m) along the lane and the start straight (14.4-14.6 m measured) to the lane's exit: the old 14 m or more"],
      ],
    },
    night: 'raced under floodlights', // floodlit night race
    scenery: { trees: 0.0, desert: true },
  },
  portimao: {
    name: 'Algarve International Circuit', country: 'Portugal', realLength: 4653, dir: 'cw',
    center: [37.2273, -8.6267],
    // the timing line: OSM node 5006070798 (raceway=finish); the lap is the F1 layout (OSM has one set of raceway ways, the corner refs 1-15 on them)
    about: `Algarve International Circuit, Portimao: a roller-coaster of blind crests and fast
      corners in the Algarve hills, driven clockwise.`,
    // OSM's corner refs 1-15 (Curva Lagos, da Torre Vip, Samsung, Craig Jones, Portimao, Sagres, Galp) sit on the lap's curvature peaks; T10 and T11 are the one
    // way ref'd '10-11', T14 is two apexes and T15 is the long final right-hander
    corners: [
      ['Turn 1', 37.23566, -8.63202], ['Turn 2', 37.23647, -8.63060], ['Turn 3', 37.23604, -8.62886],
      ['Turn 4', 37.23519, -8.63006], ['Turn 5', 37.23030, -8.62816], ['Turn 6', 37.23242, -8.62787],
      ['Turn 7', 37.23426, -8.62887], ['Turn 8', 37.23516, -8.62771], ['Turn 9', 37.23193, -8.62678],
      ['Turn 10', 37.23087, -8.62463], ['Turn 11', 37.23021, -8.62441], ['Turn 12', 37.22936, -8.62675],
      ['Turn 13', 37.22761, -8.62690], ['Turn 14', 37.22849, -8.62467], ['Turn 15', 37.22609, -8.62746],
    ],
    // FIA's licence list (2025-12-01) gives the circuit a reference width of 14 m (OSM's width tag is 14 too). `width` is the default and
    // the narrowest stretch; minGap keeps the old 14 m default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 15, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines and kerbs, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs --lines (100 m blocks: 14.7-15.3 m wherever both lines
        read) and read off the straightened strips on the pit straight and the final corner (about 16.5 m); rounded to 0.5 m
        (+-1 m), no stretch below the FIA's 14 m; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [37.229810, -8.629982, 16.5, "the pit straight (strips: 16.5 m from the left line to the pit-lane kerb)"],
        [37.234994, -8.631865, 16.5, "16.5 m up to T1"],
        [37.235741, -8.631904, 15, "T1 and on round the lap: 14.7-15.3 m between the line centres on every block both lines read; 15 m"],
        [37.226103, -8.627589, 15, "15 m through T15's entry"],
        [37.226289, -8.628222, 16.5, "the exit of T15 and the pit straight (17.3-17.5 m between the lines, 16.5 m on the strip), which also keeps the pit lane's 14 m"],
      ],
    },
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    // Mercedes: lowest to highest point 'just under 30 m' (the DEM gives 28.7 m); the circuit's data (Honda's circuit page): steepest climb 6.2%, steepest descent 12% (T11, a 16 m drop); shaped to the T6 climb and the T11 drop; the climb to T10 keeps the DEM's 7.8% (shaping it pushed the grade onto its neighbours)
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1,
      features: [
        { name: 'climb to T6', from: 1700, to: 2020, peakGrade: 0.062 },
        { name: 'T11 drop', from: 3040, to: 3180, peakGrade: 0.12 },
      ] },
  },
  istanbul: {
    name: 'Istanbul Park', country: 'Turkey', realLength: 5338, dir: 'ccw',
    center: [40.9517, 29.4050],
    // the timing line: OSM node 1893855303 (raceway=start-finish); OSM has the one lap (way 179048507 'Istanbul Park', 5354 m) and the pit lane
    about: `Istanbul Park, on the Asian side of the city: a flowing anticlockwise circuit whose
      long multi-apex Turn 8 is one of the great corners of the calendar.`,
    // the tight points of the imported lap, in racing order. McLaren's guide (T8 'Crazy Eight', four apexes, flat out; T9 a 90-degree corner onto the longest
    // straight; T12 the biggest braking zone, T12-T14 a technical sequence) fixes T8-T14 on the curvature peaks: T8 is the four lefts s2278-2672 (one anchor,
    // the second apex), T9 the left at s3268, T10 the right after it, T11 the right at s3888, T12-T14 the three corners at the pit-lane end. T1-T7 are
    // the peaks before it, with the close pairs merged (T4 is the two lefts s932/992, T6 the two lefts s1278/1380); the guide gives no directions, and
    // the flat right kink at s740 (R 395 m) has no turn of its own
    corners: [
      ['Turn 1', 40.95273, 29.40912], ['Turn 2', 40.95376, 29.40886], ['Turn 3', 40.95446, 29.40902],
      ['Turn 4', 40.95571, 29.41442], ['Turn 5', 40.95721, 29.41490], ['Turn 6', 40.95733, 29.41672],
      ['Turn 7', 40.96039, 29.41154], ['Turn 8', 40.96084, 29.41711], ['Turn 9', 40.96145, 29.40930],
      ['Turn 10', 40.96071, 29.40968], ['Turn 11', 40.95621, 29.40768], ['Turn 12', 40.95285, 29.39993],
      ['Turn 13', 40.95245, 29.40097], ['Turn 14', 40.95145, 29.40093],
    ],
    // FIA's licence list (2025-12-01) gives the lap a reference width of 12 m. The road reads about 14 m between its edges on the straightened aerial strips
    // (scripts/research/aerial-width.mjs --block 50 --strips, read by eye: the edge detection and the painted lines are unreliable against the grey run-off) and about 15.5 m on the pit straight
    width: 14, minGap: 21.5,
    widths: {
      about: `the road's edges (kerbs and edge lines) read off the straightened aerial imagery (Esri World Imagery, current
        capture, zoom 19; scripts/research/aerial-width.mjs --strips, sections at 500, 3250, 5000 and 0 m): about 14 m round the lap
        and 15.5-16 m on the pit straight; rounded to 0.5 m (+-1 m), above the FIA's 12 m`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [40.952470, 29.408132, 15.5, "the pit straight, 15.5-16 m between the kerb and the edge line"],
        [40.952992, 29.409120, 14, "14 m from T1 on round the lap (strips at 500 and 3250 m)"],
        [40.952241, 29.401015, 14, "14 m up to the run into the pit straight"],
        [40.951427, 29.401269, 15.5, "15.5 m from the exit of T14 and along the pit straight (strip at 5000 m)"],
      ],
    },
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    // the DEM gives a 40.1 m range and an 8.0% steepest grade; the one published figure found (8.1%) agrees, so no shaping
    // Turn 8 (four apexes, s 2278, 2388, 2484, 2672): OSM has R43-57 m kinks at the apexes where the imagery shows one wide arc, and the
    // line took them at 185-230 km/h against a real slowest apex of about 260 (Autosport, Motorsport.com, F1.com: 4.3-5.2 g). The first three
    // are eased to R88 m (reach 50 m); with the profile trim below the Expert lone lap is +15.2% on the 2021 pole and T8 is 248 km/h (261 untrimmed,
    // +14.4%). The fourth is left alone: easing it pulled the line 3-4.5 m from the road's middle in the imagery (s 2600-2700), and R88 there is no
    // faster in the lap.
    ease: [[40.96038, 29.41596, 88, 50], [40.96084, 29.41711, 88, 50], [40.96165, 29.41745, 88, 50]],
    // Hand trim of the learned profile (aipaceMc.js), re-apply after every relearn: node scripts/pace-trim.mjs istanbul 0.90 2150-2750
    // (the learner takes the T8 sweeps at the grip limit; with traffic, cars leave the road there, and 10% off the plan halves that).
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1 },
  },
  // No tunnel at s 4410-4438: OSM way 1255169704 is covered=yes on the track there, and it is the Yas Viceroy hotel's neck crossing the road
  // (the aerial shows it). The game already draws that crossing as the 'road' bridge at s 4440 in land/yasmarina.js (a 13 m deck, 6 m clear, spanning
  // barrier to barrier), and the tunnel renderer would add a closed tunnel with a hotel block on top of it, which the real two-building, open-sided
  // link bridge is not. notTunnels skips the way.
  yasmarina: {
    name: 'Yas Marina', country: 'United Arab Emirates', realLength: 5281, dir: 'ccw',
    center: [24.4672, 54.6031], relation: 11378665, notTunnels: [1255169704],
    // FIA's licence gives the lap a reference width of 12 m (the list of 2025-05-06). Between the painted edge lines and kerbs the
    // imagery (Esri World Imagery, current capture, zoom 19, scripts/research/aerial-width.mjs, 100 m blocks) reads 13.2-15.1 m
    // round most of the lap (the old flat 14 m is kept there), and 11.2-11.6 m along the Marina and under the Hotel (s 4100-4400,
    // kerbs both sides, the strip checked by eye): 12 m there, the FIA's. (12.0 m at s 600-700; 9.3 m at s 1000-1100 is the pit-exit
    // tunnel under the road, not read.) `width` is the default and the narrowest stretch; minGap keeps the old 14 m default's value
    // (14 + 7.5 m), so the lap's geometry does not change.
    // The learned profiles (aipace.js, aipaceMc.js, tyrework.js) were learned on the 14 m geometry and are backfilled onto this one
    // on purpose (scripts/profile-geo.mjs backfill, 2026-12-30): the only change is the 12 m stretch at s 4100-4400. Every relearn,
    // cold or seeded, with or without the knots, moved the pit-entry hairpin hot spot (s 4980-5010) from about 212 to about 520
    // wall hits in 20 Expert races (22 opponents, 5 laps): whoever relearns Yas next should watch s5000.
    width: 12, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines and kerbs, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 100 m blocks, rounded to 0.5 m (+-1 m);
        14 m round most of the lap, 12 m (the FIA's reference width) along the Marina and the Hotel;
        see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [24.469977, 54.605524, 14, "start straight to the Hotel: the old 14 m (13.2-15.1 m measured)"],
        [24.465066, 54.606149, 14, ""],
        [24.465700, 54.605510, 12, "the Marina and the Hotel (s 4100-4400): 11.2-11.6 m between the kerbs; 12 m, the FIA reference width"],
        [24.467238, 54.606493, 12, ""],
        [24.467885, 54.606285, 14, "back to 14 m (13.8-14.4 m) to the pit straight"],
      ],
    },
    // the 2021 T5 hairpin, not the old T5-T7 chicane
    via: [[24.47857, 54.60559]],
    // OSM has no timing-line node: the line on the pit straight, ~250 m before T1 (from memory)
    start: [24.469582, 54.605589],
    // the real pit exit dives through a tunnel under T1 and rejoins after T2; the game's pit lane
    // is level with the track, so it ends where the tunnel begins, merging before T1.
    // 188471238 beside the back straight is the second (North/South circuit) pit lane
    skipPitWays: [176695255, 176695253, 188471238],
    pitTrim: [0, 60],
    corners: [
      ['Turn 1', 24.47032, 54.607928], ['Turn 5', 24.478626, 54.605255], ['Turn 9', 24.463196, 54.609129],
      ['Hotel', 24.466579, 54.605337],
    ],
    // F1: 10.7 m (pre-2021 layout, highest at T3)
    // re-fetch before the next relearn (#171): the committed profile was fetched at older positions
    elevation: { dataset: 'aster30m', label: 'ASTER GDEM 30 m', median: 100, tol: 1, range: 10.7 },
    about: `Yas Marina Circuit, Abu Dhabi: the 2021 layout, driven anticlockwise around the marina
      and under the Yas hotel.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    night: 'twilight race: starts at sunset, finishes under floodlights', // floodlit night race
    scenery: { trees: 0.02, desert: true, palms: true },
  },
  imola: {
    name: 'Imola', country: 'Italy', realLength: 4909, dir: 'ccw',
    center: [44.3439, 11.7167], relation: 9291096,
    about: `Autodromo Internazionale Enzo e Dino Ferrari, Imola: driven anticlockwise along the
      Santerno river. Tamburello, Villeneuve, Tosa, the climb to Piratella, the drop to Acque
      Minerali, Variante Alta and the downhill Rivazza. (Not on the 2026 calendar.)`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.45, conifer: 0.15 },
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1 },
    // FIA's licence gives the lap a reference minimum width of 10 m (the list of 2025-05-06). The
    // road between the painted edge lines reads 10-12 m round most of the lap off the imagery, and
    // 14-15.5 m on the pit straight. `width` is the default and the narrowest stretch; minGap keeps
    // the old 14 m default's value (14 + 7.5 m), so the lap's geometry does not change.
    width: 10, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 25 m blocks, read on the
        straightened strips (where the threshold edge overshoots onto a run-off, the edge lines' own
        reading, --lines, and the strip by eye), rounded to 0.5 m (+-1 m), no stretch below the FIA's 10 m;
        see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [44.344048, 11.716693, 14, "pit straight, kept at the old 14 m (the pit lane is laid out against it; 14-15.5 m measured)"],
        [44.344421, 11.710576, 14, "the pit lane's exit: the road keeps 14 m as far as the lane runs beside it (the strip reads 7-9 m beside the pit-lane exit line; the road itself is narrower)"],
        [44.344394, 11.710163, 10.5, "Tamburello and Villeneuve: 10-10.5 m between the edge lines (floored at the FIA 10 m)"],
        [44.343756, 11.708032, 11.5, "Tosa: 11.5-12.5 m (edge lines 10-11 m)"],
        [44.343114, 11.706839, 10, "the climb to Piratella: 10 m"],
        [44.337707, 11.703284, 11, "11-12 m"],
        [44.336953, 11.702122, 10, "10 m"],
        [44.336546, 11.702222, 11.5, "Acque Minerali approach: 11-12 m (the strip; the right-hand detection overshoots onto the run-off)"],
        [44.336707, 11.705003, 11, "11 m"],
        [44.336798, 11.705937, 12, "12 m"],
        [44.336849, 11.706562, 10.5, "Variante Alta: 10.5 m"],
        [44.336603, 11.709362, 11.5, "11.5 m"],
        [44.336789, 11.709909, 10.5, "10.5 m"],
        [44.340736, 11.714358, 11.5, "11.5 m"],
        [44.340739, 11.714987, 10, "the back section: 10 m"],
        [44.340501, 11.717316, 11, "11 m"],
        [44.340779, 11.718487, 10, "the run to Rivazza: 10 m"],
        [44.345042, 11.724269, 11, "11 m"],
        [44.344879, 11.723617, 14, "the pit entry and the pit straight, kept at the old 14 m (the lane runs beside it from 4356 m)"],
      ],
    },
  },
  sepang: {
    name: 'Sepang International Circuit', country: 'Malaysia', realLength: 5543, dir: 'cw',
    center: [2.7608, 101.738],
    // Road width (#131), between the painted edge lines (the track limits; kerbs and run-off are
    // outside it in the game too). OSM has no `width` tags on the lap; its road-surface polygon
    // (area:highway=raceway, sport=motor; scripts/research/polygon-width.mjs) reads 14.5-16 m nearly
    // all round (median 15.3 m, 16-17 m at T1 and T2). Wikipedia: "wide straights from 16-22 m"
    // (nothing per section). Esri World Imagery (scripts/research/aerial-width.mjs, zoom 19: the
    // current capture, a Vantor one of 2025-07-31 with 0.34 m source pixels, and Wayback release 1034,
    // 2023, for the back straight, where the current one has the main grandstand's roof leaning over
    // it) puts the edge lines 15.8-16.4 m apart on every straight and through most corners (the
    // --lines mode, line centre to line centre: 15.7-16.3 m), so 16 m. The 22-25 m some sources give
    // at T1-T2 and the T15 hairpin is the asphalt run-off and the link roads that join there, not the
    // track: between the lines T1 reads 16-18 m (17.5), T2 17-19 m (18), T15 16-16.5 m. Before T1
    // the line that keeps the pit-exit lane apart on the right, until it joins at T1, closes the
    // track to 13.5 m for ~100 m (current capture 13.3-13.7 m, lines 13.8-14.0, 2023 13.4). Rounded to 0.5 m: take them
    // as +-1 m. Many 25 m blocks read wider than the road, where the detection runs past a kerb onto
    // run-off or a link road (T4, T6, T9-T11, T14): those were read by eye off the straightened
    // strips (--strips). `width` is the default and the narrowest stretch; minGap keeps the import's
    // separation of the lap's close sections as it was with the old constant 14 m (14 + 7.5 m).
    width: 13.5, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        the 2025-07 capture and Wayback release 1034 for the back straight) by
        scripts/research/aerial-width.mjs: the median over each stretch, rounded to 0.5 m (+-1 m);
        see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [2.760753, 101.738257, 16, 'main straight: 15.6-16.6 m (lines 15.6-16.2 m; OSM polygon 15-16 m)'],
        [2.760455, 101.734577, 16, ''],
        [2.760429, 101.734272, 13.5, 'beside the pit exit lane, a painted line between: 13.3-14.0 m (2023: 13.4 m)'],
        [2.760370, 101.733554, 13.5, ''],
        [2.760342, 101.733195, 17.5, 'Turn 1: 16-18 m (2023: 17.4-17.7 m; OSM polygon 16.3-17.3 m)'],
        [2.760579, 101.732603, 17.5, ''],
        [2.760928, 101.732765, 16.5, 'between Turn 1 and Turn 2: 16.3-16.4 m'],
        [2.760929, 101.733028, 18, 'Turn 2: 17-19 m (OSM polygon 16.3-18.3 m)'],
        [2.761262, 101.733484, 18, ''],
        [2.761503, 101.733296, 16, 'Turn 3 to Turn 15 and the back straight: 15.3-16.5 m (back straight, 2023: 16.1-16.6 m; OSM polygon 14-16 m)'],
        [2.760770, 101.738490, 16, ''],
      ],
    },
    // the named raceway ways' mid-points (the numbered ones are only "3", "10"...)
    corners: [
      ['Pangkor Laut Chicane', 2.7608921, 101.7330728], ['Turn 3', 2.7626831, 101.7335949],
      ['Langkawi Curve', 2.7650567, 101.7374738], ['Genting Curve', 2.7626351, 101.7397108],
      ['KLIA Curve', 2.7602463, 101.7427634], ['Berjaya Tioman Corner', 2.7591658, 101.7383993],
      ['Turn 10', 2.757882, 101.7388321], ['Kenyir Lake Corner', 2.756681, 101.738614],
      ['Turn 12', 2.7582791, 101.7362074], ['Turn 13', 2.7582208, 101.7347442],
      ['Sunway Lagoon Corner', 2.7587841, 101.7336979], ['Turn 15', 2.7606442, 101.7413873],
    ],
    about: `Sepang International Circuit, Kuala Lumpur: the Grand Prix layout in tropical lowland,
      driven clockwise. The wide T1-T2 hairpin complex at the end of the main straight, the
      Langkawi and Genting curves, the long back straight into the T15 hairpin, and the
      two-sided main grandstand. (Last on the calendar in 2017.)`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.3, conifer: 0, palms: true },
    // F1: Sepang is flat-ish; sources put the lap's range under 10 m
    elevation: { dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 100, tol: 1, maxRange: 10 },
  },
  nurburgring: {
    name: 'Nürburgring', country: 'Germany', realLength: 5148, dir: 'cw',
    // radius 2000 m takes in the start of the Nordschleife too, but its 20.8 km loops are far
    // past realLength + 20%: the lap search only finds the GP layouts. The closest to 5148 m is
    // the full GP-Strecke with the Mercedes-Arena (not the 4.5 km 24h variant without it, the
    // 3.6 km Sprintstrecke or the 1.5 km Muellenbachschleife). Start: OSM node 3099078401
    // raceway=start-finish (node 370477491 'Start-Ziel' 230 m back up the straight is untagged).
    center: [50.3315, 6.9420], radius: 2000,
    // through the last corner the lane runs inside the track behind only kerbs and a green strip;
    // the concrete pit wall starts at the exit (DOP20 orthophotos)
    pitOpen: { at: [[4380, 4655]], note: 'kerbs and a painted strip, no wall, through the Hyundai N Kurve (T16)' },
    // names as signed in 2026 (Wikimedia Commons "Circuit Nürburgring-2026-GP.svg"); T1 was the
    // Castrol-S / Yokohama-S, T7 the Ford-Kurve, T8 the Dunlop-Kehre, T11-T12 the RTL- and
    // Bit-Kurve, T14-T15 the NGK-Schikane and T16 the Coca-Cola-Kurve in the F1 years
    corners: [
      ['RAVENOL-S', 50.331897, 6.940961], ['AMG Arena', 50.333521, 6.941330], ['PAGID Racing Kurve', 50.327317, 6.940463],
      ['Goodyear-Kehre', 50.323954, 6.934841], ['Michael-Schumacher-S', 50.327071, 6.937331], ['Xiaomi Kurve', 50.331605, 6.938631],
      ['BILSTEIN-Kurve', 50.332535, 6.936366], ['Falkenbogen', 50.335582, 6.939954], ['Veedol-Schikane', 50.337186, 6.946723],
      ['Hyundai N Kurve', 50.337554, 6.949838],
    ],
    about: `Nürburgring Grand-Prix-Strecke, in the Eifel hills: the 5.148 km Grand Prix layout with
      the Mercedes-Arena, driven clockwise (F1 2002-2013 and 2020). (Not on the 2026 calendar.)`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.4, conifer: 0.7 },
    // 55 m (German Wikipedia, Nürburgring infobox), from the Veedol-Schikane at the top down to the
    // Dunlop/Goodyear hairpin. EU-DEM shows 53.5 m with the same shape and no steps; scaled to the figure.
    // re-fetch before the next relearn (#171): the committed profile was fetched at older positions
    elevation: { dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1, range: 55 },
    // FIA's licence gives the Grand-Prix-Strecke a reference width of 10 m (the list of 2025-05-06); no published width for the lap
    // was found, so that is the floor. `width` is the default and the narrowest stretch; minGap keeps the old 14 m default's
    // value (14 + 7.5 m), so the lap's geometry does not change.
    width: 10, minGap: 21.5,
    widths: {
      about: `the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
        current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, rounded to 0.5 m (+-1 m), no stretch
        below the FIA's 10 m; some blocks under the trees and over junctions read few rows or a wildly wide road (20 m+), and were
        read from their neighbours and the strips; see the comment in scripts/circuits.mjs`,
      // [lat, lon, width (m), note]: a knot where the lap passes closest to each point, in lap order
      at: [
        [50.333937, 6.945200, 14, "the start straight and the pit lane's exit (255 m), kept at the old 14 m (the lane is laid out against it; 14-16.5 m measured)"],
        [50.332141, 6.942245, 14, "14 m"],
        [50.331940, 6.941778, 15, "the run to the RAVENOL-S: 14-17.7 m measured"],
        [50.333097, 6.941669, 15, "15 m"],
        [50.333494, 6.941383, 12, "AMG Arena: 10.7-13.3 m measured"],
        [50.333541, 6.939891, 12, "12 m"],
        [50.333448, 6.939347, 14.5, "the run to the Mercedes-Arena: 14-15 m measured"],
        [50.332721, 6.938938, 14.5, "14.5 m"],
        [50.332714, 6.939498, 14, "14 m (14.1-14.8 m measured; one block read 21 m across a junction)"],
        [50.331326, 6.939796, 14, "14 m"],
        [50.331061, 6.939721, 13, "12.9 m measured"],
        [50.330706, 6.939625, 10, "the Mercedes-Arena infield: 9-11 m between the edge lines, the FIA reference width of 10 m as the floor"],
        [50.327263, 6.940427, 10, "10 m"],
        [50.327072, 6.940135, 14, "14.1 m measured"],
        [50.326770, 6.939270, 13.5, "the Dunlop-Kehre approach: 12.3-15.3 m measured (the edge detection finds few rows under the trees)"],
        [50.324650, 6.935914, 13.5, "13.5 m"],
        [50.324441, 6.935476, 12, "Goodyear-Kehre: 12 m"],
        [50.323960, 6.934873, 12, "12 m"],
        [50.324024, 6.934339, 10.5, "the Michael-Schumacher-S approach: 9.6-11.6 m measured"],
        [50.324772, 6.934617, 10.5, "10.5 m"],
        [50.325026, 6.935016, 14.5, "14.8-14.9 m measured"],
        [50.325408, 6.935614, 14.5, "14.5 m"],
        [50.325663, 6.936012, 10, "Michael-Schumacher-S: 9.6-10.3 m measured, 10 m, the floor"],
        [50.327315, 6.937226, 10, "10 m"],
        [50.327664, 6.937099, 11.5, "11.3-11.6 m measured"],
        [50.328193, 6.937236, 11.5, "11.5 m"],
        [50.328536, 6.937405, 12.5, "Xiaomi Kurve approach: 11.9-12.7 m measured"],
        [50.330850, 6.938557, 12.5, "12.5 m"],
        [50.331107, 6.938684, 14.5, "Xiaomi Kurve: 14.4-14.7 m measured"],
        [50.331611, 6.938622, 14.5, "14.5 m"],
        [50.331779, 6.938127, 12, "BILSTEIN-Kurve to the Veedol-Schikane: 11.4-12.5 m measured, 12 m"],
        [50.336708, 6.946183, 12, "12 m"],
        [50.337115, 6.946662, 14, "the run to the pit entry (4391 m), through the Hyundai N Kurve to the lane's exit: the old 14 m"],
      ],
    },
  },
  nordschleife: {
    name: 'Nürburgring Nordschleife', country: 'Germany', realLength: 25378, dir: 'cw',
    // the 24h-race layout: the Nordschleife (20.832 km) and the GP-Strecke without the
    // Mercedes-Arena, 25.378 km (24h Nürburgring since 2002). The lap search finds it as the cycle
    // closest to that length: through the 'Variante 24h-Rennen' past the Mercedes-Arena, onto the
    // Nordschleife at T13 (the Sabine-Schmitz-Kurve) and back onto the start straight from Hohenrain.
    center: [50.355, 6.965], radius: 6000,
    start: [50.3340012, 6.9452991], // the GP-Strecke's start-finish line, OSM node 3099078401 (as the GP track)
    // the Nordschleife is 7-12 m wide. `width` is the default (and the minimum a stretch can be),
    // `widths` the real width of each stretch of the lap: the OSM `width` tag of the way it runs
    // along. The GP-Strecke's ways have none (and no published width exists): the first stretch
    // (0-4129 m) takes the measured widths of the GP circuit (`nurburgring`'s knots, those on this
    // lap: not the Mercedes-Arena's), and the stretch from the pit entry to the lane's exit keeps
    // the old 14 m (the lane is laid out against it). minGap as the GP-Strecke's (its default,
    // 14 + 7.5 m), so the Goodyear-Kehre's legs stay as far apart as there
    width: 12, minGap: 21.5,
    widths: {
      untagged: 14, gpFrom: 'nurburgring', gpMaxOff: 12,
      source: "the GP-Strecke (no OSM width tags): the GP circuit's widths measured off aerial imagery (nurburgring), 14 m from the pit entry to the lane's exit",
    },
    // OSM's pit lane is the GP layout's: it leaves the GP's back straight before its last corners.
    // The 24h lap turns off for the Nordschleife just before that point and comes back onto the
    // start straight from Hohenrain (the chicane was built in 1967 to slow cars for the pit
    // entry), so the lane's first part is cut and it leaves the start straight after Hohenrain
    pitFrom: [50.337399, 6.947198], pitTrim: [230, 0],
    // OSM names minus the link roads; the GP section's corners as signed in 2026 (see nurburgring);
    // OSM's 'Ford-Kurve' is the GP's PAGID Racing Kurve (T7)
    corners: [
      ['RAVENOL-S', 50.331897, 6.940961], ['PAGID Racing Kurve', 50.327395, 6.940486], ['Goodyear-Kehre', 50.324030, 6.934326],
      ['Michael-Schumacher-S', 50.327272, 6.937247], ['Sabine-Schmitz-Kurve', 50.339344, 6.948299], ['Hatzenbogen', 50.337397, 6.945153],
      ['Hatzenbach', 50.338453, 6.937909], ['Hocheichen', 50.340649, 6.933499], ['Quiddelbacher Höhe', 50.343332, 6.928777],
      ['Flugplatz', 50.348010, 6.926631], ['Schwedenkreuz', 50.355469, 6.924248], ['Aremberg', 50.357972, 6.920026],
      ['Fuchsröhre', 50.361575, 6.927787], ['Adenauer Forst', 50.366330, 6.931641], ['Metzgesfeld', 50.371214, 6.937593],
      ['Kallenhard', 50.373742, 6.934546], ['Spiegelkurve', 50.376106, 6.936743], ['Dreifach-Rechts', 50.377866, 6.938667],
      ['Wehrseifen', 50.376126, 6.943138], ['Breidscheid', 50.377478, 6.950392], ['Exmühle', 50.378594, 6.951197],
      ['Lauda-Links', 50.379771, 6.957644], ['Bergwerk', 50.380676, 6.961141], ['Senkenlinks', 50.375749, 6.962731],
      ['Kesselchen', 50.373704, 6.975550], ['Mutkurve', 50.372259, 6.979855], ['Klostertal', 50.374131, 6.984659],
      ['Karussell', 50.371725, 6.985657], ['Hohe Acht', 50.375154, 6.993927], ['Hedwigshöhe', 50.376015, 6.999383],
      ['Wippermann', 50.375089, 7.001078], ['Eschbach', 50.372247, 7.002960], ['Brünnchen', 50.369177, 7.005549],
      ['Eiskurve', 50.368612, 7.001428], ['Pflanzgarten', 50.363995, 6.999641], ['Sprunghügel', 50.361785, 6.995446],
      ['Stefan-Bellof-S', 50.359492, 6.992525], ['Schwalbenschwanz', 50.358572, 6.984884], ['Mini-Karussell', 50.357689, 6.981152],
      ['Galgenkopf', 50.354430, 6.986319], ['Döttinger Höhe', 50.349992, 6.976202], ['Antoniusbuche', 50.343307, 6.959496],
      ['Tiergarten', 50.340565, 6.955921], ['Hohenrain', 50.338215, 6.953339],
    ],
    about: `Nürburgring 24h layout, in the Eifel hills: the Nordschleife and the Grand Prix circuit
      without the Mercedes-Arena (25.378 km), driven clockwise.`,
    kerbNote: 'red/white kerbs',
    kerb: [RED, WHITE],
    scenery: { trees: 0.5, conifer: 0.7 },
    // one lap is four or five of a GP circuit: at the compounds' own rates a set of softs would be
    // over the cliff inside a lap, and race-distance scaling bottoms out on a short race
    tyreLaps: { soft: 2.5, medium: 5, hard: 10 },
    tyreScrub: 1.03, // long full-throttle runs: a lap slides the tyres less than racingScrub has it
    // ~290-300 m (German Wikipedia; nuerburgring.de: ~300 m, lowest 320 m at Breidscheid), highest at
    // the start and Hohe Acht; compared with that figure, not scaled to it. Steepest climb 17-18%
    // (Karussell to Hohe Acht: the capped profile has 17.6% there), steepest drop ~11% (quoted for
    // the Fuchsröhre). Features, lap metres:
    //  - Quiddelbacher Höhe: the blind brow before Flugplatz, ~420 m radius in the DEM itself; the
    //    1500 m cap alone left the profile up to 10 m under the data over 600 m. Made a 500 m crest.
    //  - Flugplatz: the brow at the top of the climb (+8% to -13% in the data). GT3 cars fly there
    //    at ~220-240 km/h, so a ~400 m vertical radius: the weight lifts off from ~230 km/h (the
    //    game's downforce keeps the car on the road; it goes light).
    //  - Pflanzgarten: the compression at the foot of the drop, then the jump over the brow after it.
    //  - Wehrseifen: the DEM has the drop into Wehrseifen at -17% (-21% unsmoothed), steeper than the
    //    circuit's published steepest (11%): spread out to that over the same 650 m. (Its window ends
    //    where the data has eased: ending it on the steep part left the cap 17 m off the data after it.)
    //  - The Sprunghügel (Pflanzgarten 2, ~19 760): the DEM has only a soft brow there (-1% to -6%,
    //    R ~900 m); made a 500 m crest, so cars go light over it. Not sharper: it sits in a ~220 m
    //    bend, where a car that flew would leave the road.
    //  - Brünnchen is a dip in the data (-6% to +6%), which the cap already rounds; there's no
    //    documented figure to shape it to, so it's left as the data has it.
    elevation: {
      dataset: 'eudem25m', label: 'EU-DEM 25 m', median: 0, tol: 1, checkRange: 295,
      // a little under the default cap (1/1500): the fit on this long lap lands a hair past it otherwise
      maxCurv: 1 / 1550,
      features: [
        { name: 'Quiddelbacher Höhe', from: 6250, to: 6540, crest: { at: 6405, radius: 500 } },
        { name: 'Flugplatz', from: 6560, to: 6990, crest: { at: 6790, radius: 400 } },
        { name: 'Wehrseifen', from: 10550, to: 11200, peakGrade: 0.11 },
        { name: 'Pflanzgarten (compression)', from: 19120, to: 19455, dip: { at: 19275, radius: 500 } },
        // the jump's window starts after the fast right-hander before it (19 380-19 450), so the car
        // isn't going light in that corner
        { name: 'Pflanzgarten (jump)', from: 19460, to: 19640, crest: { at: 19575, radius: 350 } },
        { name: 'Sprunghügel', from: 19650, to: 19900, crest: { at: 19760, radius: 500 } },
      ],
    },
  },
};
