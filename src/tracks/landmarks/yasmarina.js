// Landmarks of the Yas Marina circuit (src/landmarks.js has the format).
//
// The Yas Viceroy hotel (opened 2009; Asymptote Architecture's design, under a steel-and-glass gridshell lit by changing LEDs at
// night): two curved wings either side of the road, joined by a bridge over the track at about lap 4440, which is the F1
// cars' tunnel-like passage under the hotel. The generated OSM building for it crosses the corridor, so the game drops it
// (land/yasmarina.js had only flat concrete outlines where it stands, and a bare 'road' bridge deck at 4440). Here the
// wings, the low podium and the link are built from the OSM building:part outlines, each at its mapped height:
//   - W Hotel Abu Dhabi wing: way 1228229328, height=47, 13 levels
//   - Marina Wing: way 520940413, height=52, 13 levels
//   - the podium under the west wing: way 1387292014, height=10, 3 levels
//   - the link: way 1387292013, min_height=9, height=18 (a round roof in OSM; flat here)
// Outlines are OSM's, simplified to 0.4 m and rounded to 0.1 m, in the track's map metres. The gridshell (a steel diagrid with LED nodes)
// is a stand-in on the two wings only: a lattice round the top two bays of the walls with a waving crest, on High (it is a few thousand
// triangles); the real one wraps the whole of both wings, the link and the space between. The real LEDs change colour: one colour here.
// Generic procedural geometry: no logos, no signage, no copied art.
export default {
  items: [
    {
      name: 'Hotel west wing', kind: 'block', pts: [[-47.6,-304.9], [-46.7,-308.6], [-43.7,-311.6], [-36.3,-315.1], [-31.6,-316.2], [-15.5,-317.8], [-1,-317.3], [15.3,-315.5], [83.2,-299.7], [82.8,-268.2], [79.1,-269], [49.6,-269.9], [-6.5,-273.1], [-24.9,-277.9], [-31.4,-281.5], [-38.4,-287.1], [-41.8,-291.1], [-47,-300.5]],
      h: 47, base: 'road', color: 0xaab6bf, style: 'glass', shell: { rows: 2, bay: 8, crown: 5, led: 0x35c9ff },
      src: 'osm w1228229328 (building:part, height=47)',
    },
    {
      name: 'Hotel east wing', kind: 'block', pts: [[117.9,-257.8], [114.2,-218.9], [114.6,-213.1], [116.4,-209.1], [118.7,-206.9], [121.4,-205.6], [126.3,-205.6], [129.2,-206.9], [132.2,-209.5], [135.1,-213.6], [141,-226.1], [146.5,-248.9], [151.9,-283], [153.8,-302.8], [153.8,-320.6], [153,-327.5], [151.7,-332.3], [148.7,-338.6], [146,-340.6], [142.3,-340.3], [135.2,-336.5], [130.5,-332.3], [126.5,-326.1], [121.2,-292.3]],
      h: 52, base: 'road', color: 0xaab6bf, style: 'glass', shell: { rows: 2, bay: 8, crown: 5, led: 0x35c9ff },
      src: 'osm w520940413 (Marina Wing, building:part, height=52)',
    },
    {
      name: 'Hotel podium', kind: 'block', pts: [[49.6,-269.9], [43.8,-265.1], [40.6,-264.2], [28.2,-266.5], [12.1,-268.4], [-2.4,-266.3], [-14.4,-262.9], [-25.5,-262.1], [-29.1,-263.5], [-34.4,-272], [-43.6,-290.6], [-52,-302.5], [-63.1,-307.2], [-112.5,-313.9], [-115.4,-315.9], [-116.9,-318.1], [-117.4,-320.8], [-111.2,-357.4], [-109,-361.3], [-105.6,-364.1], [-87.5,-364.5], [-77.6,-364], [-74.5,-363.1], [-71.6,-360.6], [-69.6,-343.4], [-69,-342.7], [47.5,-325.6], [57.6,-320.8], [63.6,-319.1], [76.8,-317], [81,-315.3], [81.8,-312.5], [83.2,-299.7], [15.3,-315.5], [-1,-317.3], [-15.5,-317.8], [-31.6,-316.2], [-38.8,-314.1], [-43.7,-311.6], [-46.7,-308.6], [-47.6,-302.6], [-45.2,-296.5], [-41.8,-291.1], [-38.4,-287.1], [-31.4,-281.5], [-24.9,-277.9], [-6.5,-273.1]],
      h: 10, base: 'road', color: 0xd8d0be, style: 'masonry',
      src: 'osm w1387292014 (building:part, height=10, 3 levels)',
    },
    {
      name: 'Hotel link', kind: 'link', pts: [[87.1,-267.4], [111.7,-262.9], [117.4,-259], [117.9,-257.8], [121.2,-292.3], [118,-289.4], [114.9,-288.2], [83.2,-299.7], [82.8,-268.2]],
      h0: 9, h: 18, base: 'road', color: 0x9fb0ba, style: 'glass',
      src: 'osm w1387292013 (building:part, min_height=9, height=18)',
      guess: 'the road is taken as the ground the min_height is measured from; a flat roof for the round one',
    },
  ],
};
