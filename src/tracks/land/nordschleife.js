// Run-off and surroundings for this circuit, matched to aerial imagery: see src/tracks/land/README.md.
// Nürburgring 24h layout: the GP-Strecke without the Mercedes-Arena (0 -> ~4880 and from ~24 900),
// then the Nordschleife. Lap metres as labelled on the reference aerials (lap ~25 300 m, driven
// clockwise). Imagery: Rheinland-Pfalz DOP20 orthophotos, 20 cm (©GeoBasis-DE / LVermGeoRP,
// dl-de/by-2-0), viewed at ~0.8 m/px.
// The GP section's entries are src/tracks/land/nurburgring.js's (matched there at ~0.3 m/px),
// moved onto this lap by position, the widths 1 m wider (this road is 12 m, the GP track's 14 m;
// the barriers stay where they are). Those on bits of the GP lap this one doesn't drive (the
// Mercedes-Arena, the Veedol-Schikane and the last corner) are left out, and so is the
// Mercedes-Arena's stand, which faces the arena (the 24h Variante runs behind it).
const GREEN = 0x2f9e6e; // the green paint strips beyond the kerbs
const strip = (paint, m, beyond) => ({ paint: [paint, paint], strip: m, pattern: 'solid', ...(beyond ? { beyond } : {}) });

export default {
  // the Caracciola-Karussell: a ~200 degree left-hander at a constant ~34 m radius, its inside a
  // concrete bowl since 1932. No official figure; ~17 degrees is quoted for the concrete. The game
  // tilts the whole road, so a little less.
  banking: [
    [16000, 0, 165, 15, 30],
  ],
  surfaces: {
    gravel: 0xd3c6aa, // pale beige Eifel gravel, as on the GP section
    paint: [GREEN, GREEN],
    paintPattern: 'solid',
    widen: 0,
    width: [
      // ---- the Nordschleife (Sabine-Schmitz-Kurve to Hohenrain): Armco a few metres off the
      // road almost everywhere, hedges and woods right behind it; wider where the aerials show
      // open grass or a run-off. Later entries win.
      [4880, 'both', 0, 19840, 4],
      // Hatzenbogen-Hatzenbach: woods close on the left; a grass bank up to a service road on the right
      [4900, 'R', 0, 250, 10],
      [5150, 'R', 0, 450, 20],
      [5600, 'R', 0, 500, 7],
      // Flugplatz to Schwedenkreuz: open fields
      [7200, 'both', 0, 500, 7],
      // Aremberg: a run-off outside the right-hander
      [7880, 'L', 0, 150, 22],
      // Adenauer Forst: run-off outside the chicane
      [9180, 'L', 0, 140, 15],
      // Metzgesfeld: open grass both sides
      [9400, 'both', 0, 600, 8],
      // Kallenhard: run-off outside
      [10150, 'R', 0, 180, 18],
      // Wehrseifen-Breidscheid: a run-off outside the turn into the village
      [11400, 'L', 0, 160, 10],
      // Klostertal: grass outside the bend
      [15550, 'both', 0, 170, 12],
      // Karussell: grass outside
      [15990, 'R', 0, 200, 8],
      // Hohe Acht and Hedwigshöhe: open ground, spectator banks
      [17000, 'both', 0, 250, 8],
      // Brünnchen: the spectator area and car park on the right
      [18200, 'R', 0, 250, 10],
      // Pflanzgarten: a spectator area on the right
      [19250, 'R', 0, 120, 8],
      // Schwalbenschwanz and the Mini-Karussell: a wide grass field inside the loop
      [20550, 'L', 0, 450, 15],
      [20550, 'R', 0, 450, 6],
      // Döttinger Höhe: the long straight past the industrial estate, grass verges both sides
      [21800, 'both', 0, 2500, 6],
      // Antoniusbuche to the Hohenrain-Schikane: run-off round the chicane
      [24480, 'both', 0, 240, 12],
      // ---- the GP-Strecke (from src/tracks/land/nurburgring.js)
      [24998, 'L', 0, 150, 10],
      [25148, 'L', 0, 168, 6],
      [0, 'L', 0, 271, 7],
      [0, 'R', 0, 260, 5],
      [271, 'L', 0, 76, 17],
      [347, 'L', 0, 23, 33],
      [370, 'L', 0, 30, 56],
      [737, 'L', 0, 194, 13],
      [737, 'R', 0, 224, 16],
      [931, 'L', 0, 130, 21],
      [961, 'R', 0, 120, 46],
      [1061, 'L', 0, 40, 26],
      [1101, 'L', 0, 37, 36],
      [1138, 'L', 0, 75, 46],
      [1213, 'L', 0, 48, 36],
      [1261, 'L', 0, 30, 19],
      [1081, 'R', 0, 201, 21],
      [1292, 'L', 0, 270, 19],
      [1282, 'R', 0, 280, 26],
      [1562, 'L', 0, 70, 31],
      [1562, 'R', 0, 70, 16],
      [1632, 'L', 0, 40, 46],
      [1673, 'L', 0, 50, 81],
      [1723, 'L', 0, 50, 96],
      [1773, 'L', 0, 19, 61],
      [1792, 'L', 0, 183, 31],
      [1632, 'R', 0, 159, 26],
      [1792, 'R', 0, 260, 26],
      [1975, 'L', 0, 77, 16],
      [2052, 'L', 0, 160, 26],
      [2212, 'L', 0, 204, 31],
      [2052, 'R', 0, 40, 21],
      [2092, 'R', 0, 258, 33],
      [2416, 'L', 0, 226, 13],
      [2350, 'R', 0, 293, 16],
      [2642, 'R', 0, 125, 19],
      [2642, 'L', 0, 125, 26],
      [2768, 'L', 0, 65, 21],
      [2768, 'R', 0, 65, 16],
      [2833, 'L', 0, 40, 36],
      [2873, 'L', 0, 66, 48],
      [2938, 'L', 0, 51, 46],
      [2989, 'L', 0, 45, 36],
      [3034, 'L', 0, 75, 21],
      [2833, 'R', 0, 202, 21],
      [3109, 'L', 0, 204, 11],
      [3034, 'R', 0, 278, 9],
      [3313, 'L', 0, 36, 31],
      [3349, 'L', 0, 65, 46],
      [3414, 'L', 0, 79, 41],
      [3493, 'L', 0, 60, 21],
      [3313, 'R', 0, 431, 31],
      [3553, 'L', 0, 191, 26],
      [3880, 'L', 0, 160, 43],
      [24857, 'L', 0, 33, 26],
      [24890, 'L', 0, 108, 15],
    ],
    paved: [
      [7880, 'L', 0, 150, 'asphalt'], // Aremberg: the paved run-off outside
      [1632, 'R', 0, 159, strip(GREEN, 4, 'grass')],
      [2212, 'L', 0, 103, 'asphalt'],
      [3743, 'R', 0, 117, strip(GREEN, 4, 'grass')],
    ],
    traps: [
      [961, 'R', 0, 130, 6],
      [1061, 'L', 0, 231, 2],
      [1562, 'L', 0, 413, 2],
      [1632, 'R', 0, 159, 5],
      [2052, 'L', 0, 170, 2],
      [2092, 'R', 0, 258, 3],
      [2299, 'L', 0, 117, 3],
      [2823, 'L', 0, 286, 1.5],
      [3313, 'L', 0, 230, 1.5],
      [3743, 'R', 0, 167, 5],
    ],
    sausages: [],
  },
  bridges: [[724, 'foot'], [2504, 'foot'], [1850, 'gantry'], [25128, 'foot']],
  stands: [
    [25158, 'L', 0, 154, 16],
    [0, 'L', 0, 200, 16],
    [250, 'L', 0, 170, 16],
    [781, 'L', 0, 350, 10],
    [1332, 'L', 0, 350, 12],
    [1798, 'L', 0, 207, 10],
  ],
  kerb: { colors: [0xd0201c, 0xf2f2f2] },
  ground: 'grass',
  notes: `Nürburgring 24h layout (25.378 km), driven clockwise: the GP-Strecke without the Mercedes-Arena,
then the Nordschleife from the Sabine-Schmitz-Kurve (T13) round to Hohenrain and back onto the start
straight. Rheinland-Pfalz DOP20 orthophotos at ~0.8 m/px: the Armco itself is rarely visible, so
the barrier distances follow what lines the road (woods and hedges right behind it almost
everywhere; open grass where marked).
- 4880-6400 Hatzenbogen, Hatzenbach, Hocheichen: woods; a grass bank and service road on the right.
- 6400-7700 Quiddelbacher Höhe, Flugplatz: woods, then open fields to Schwedenkreuz.
- ~7950 Aremberg: run-off outside. 8100-9100 the Fuchsröhre descent through the woods.
- 9200-10400 Adenauer Forst, Metzgesfeld, Kallenhard: run-offs at the corners, open grass between.
- 10400-12200 Spiegelkurve, Wehrseifen, Breidscheid and Exmühle (the lowest point, through the edge
  of the village), Bergwerk at ~12300.
- 12700-15500 the long climb through the Kesselchen, all woods. 16000-16150 the Karussell.
- 16300-19500 Hohe Acht, Wippermann, Eschbach, Brünnchen (spectator car park), Pflanzgarten.
- 20500-21000 Schwalbenschwanz and the Mini-Karussell round a grass field; 21800-24300 Döttinger
  Höhe; ~24600 the Hohenrain-Schikane, then the start straight.`,
};
