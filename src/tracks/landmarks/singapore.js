// Landmarks of the Marina Bay Street Circuit (src/landmarks.js has the format).
//
// The Singapore Flyer: OSM way 51761904 (building=retail, 'Singapore Flyer', start_date 2008) outlines its terminal, a
// 127 m x 104 m blob. The wheel stands on it: its axle is placed over the outline's centre and its plane along the outline's long
// axis (map bearing 70 degrees). Those two are guesses (the wheel's own outline is not mapped). Its size is the Flyer's published
// one, from memory of the Wikipedia article (a 150 m wheel, 165 m to the top, 28 capsules), not from this repository's data:
// re-check it before relying on it.
//
// More of Marina Bay (#188), all from OSM:
//   - the Esplanade's two shells (w256163011, w256163012: height=35, building:colour #5d7877, building:material=metal), flat-topped boxes in
//     the generated data, are lofts that close to a rounded top: the "durians" without their spikes (the shader pattern is not built);
//   - the Old Supreme Court's dome: its building:part ways give a round drum (w334127039, 19 m across, to 26 m), the dome
//     (w334127038, 17 m across, 'round hipped', height=36) and the lantern (w334127041, height=42), on the part at 22 m (w334127042);
//   - the Fullerton Hotel (w46595395) carries building:height=37 and building:colour #c7c3b7, which the land fetch does not read (it
//     took the 25 m default).
// Not built: the Merlion (8.6 m, a statue and a fountain: too small to see from the road), the Supertrees (the data has the garden's
// outline, not the trees' places), Anderson Bridge (its arches would stand over the road).
export default {
  // the two covered stretches of Raffles Boulevard (Esri World Imagery; Commons photos of the boulevard): the first under a
  // broad paved footbridge deck, the second under a low block with blue sports courts on its roof; landscaped banks beside
  // the road. No generic hotel over them
  tunnelHotel: false,
  tunnelRoofs: [{ top: 'plaza', flank: 'planted' }, { top: 'courts', flank: 'planted' }],
  hide: [{ pts: [[-1005.5,-146.5],[-1017.7,-152.1],[-1026.7,-156.2],[-1029.7,-157.3],[-1033.1,-158.1],[-1037.6,-158.7],[-1041.9,-158.6],[-1045.3,-158.1],[-1048.1,-157.2],[-1052.4,-155.6],[-1060.1,-148.1],[-1064.3,-141.6],[-1067.3,-129.6],[-1066.8,-119],[-1063.5,-110.6],[-1057.1,-102.1],[-1052.6,-99.9],[-1046.2,-96.6],[-998.4,-85.1],[-990.7,-84.9],[-985.4,-87.8],[-979.7,-95.3],[-975.6,-103.3],[-971.6,-116.2],[-971.5,-123.3],[-974.2,-131.2],[-978.6,-136.2]] }, { pts: [[-1012.5,-27.9],[-1016.1,-19.7],[-1018.9,-13.5],[-1019.1,-3.8],[-1015.5,4.9],[-1011.3,12],[-1004.6,19.5],[-996.5,23],[-986,24.8],[-976.7,23.1],[-967.4,18],[-960.8,11.6],[-956.4,1.5],[-949.4,-22.2],[-940.9,-55.9],[-941.1,-62.3],[-943.1,-67],[-945.9,-69.9],[-954.9,-76.2],[-964.4,-80.3],[-975.6,-82.5],[-984.4,-81.4],[-990.6,-77.4],[-993.4,-72.3]] }],
  items: [
    {
      name: 'Esplanade north shell', kind: 'loft', solid: true, h: 35, tip: 0.1, curve: 2.4, rings: 8, base: 'ground', color: 0x5d7877,
      pts: [[-1005.5,-146.5],[-1017.7,-152.1],[-1026.7,-156.2],[-1029.7,-157.3],[-1033.1,-158.1],[-1037.6,-158.7],[-1041.9,-158.6],[-1045.3,-158.1],[-1048.1,-157.2],[-1052.4,-155.6],[-1060.1,-148.1],[-1064.3,-141.6],[-1067.3,-129.6],[-1066.8,-119],[-1063.5,-110.6],[-1057.1,-102.1],[-1052.6,-99.9],[-1046.2,-96.6],[-998.4,-85.1],[-990.7,-84.9],[-985.4,-87.8],[-979.7,-95.3],[-975.6,-103.3],[-971.6,-116.2],[-971.5,-123.3],[-974.2,-131.2],[-978.6,-136.2]],
      src: 'osm w256163011 (outline, height=35, building:colour #5d7877)',
      guess: 'the closing profile (a rounded top, no spikes)',
    },
    {
      name: 'Esplanade south shell', kind: 'loft', solid: true, h: 35, tip: 0.1, curve: 2.4, rings: 8, base: 'ground', color: 0x5d7877,
      pts: [[-1001.2,-28.0],[-1003.5,-22.6],[-1005.4,-18.6],[-1005.5,-12.3],[-1003.1,-6.7],[-1000.4,-2.0],[-996.1,2.8],[-990.8,5.1],[-984.0,6.3],[-977.9,5.2],[-971.9,1.9],[-967.6,-2.3],[-964.7,-8.9],[-960.2,-24.3],[-954.7,-46.2],[-954.8,-50.3],[-956.1,-53.4],[-957.9,-55.3],[-963.8,-59.4],[-969.9,-62.0],[-977.2,-63.5],[-982.9,-62.7],[-987.0,-60.1],[-988.8,-56.8]],
      src: 'osm w256163012 (outline, height=35, building:colour #5d7877)',
      guess: 'the closing profile (a rounded top, no spikes); the outline scaled to 65% about its centre, as the circuit runs right beside the full outline and a loft may not reach the corridor',
    },
    {
      name: 'Old Supreme Court dome', kind: 'dome', at: [-1441.5, -85.6], base: 'ground', r: 8.6, drum: [22, 26], h: 36, color: 0xe3dfd2, capColor: 0x8d9a94,
      src: 'osm building:part ways w334127039 (drum, 19 m across, 26 m), w334127038 (dome, 17 m across, height=36, roof:shape=round hipped), w334127041 (lantern, height=42) on w334127042 (22 m)',
      guess: 'the colours (stone drum, weathered grey-green dome)',
    },
    {
      name: 'Fullerton Hotel', kind: 'footprint', at: [-1250.7, -476.4], base: 'ground', h: 37, color: 0xc7c3b7, style: 'masonry',
      src: 'osm w46595395 (building:height=37, building:colour #c7c3b7)',
    },
    {
      name: 'Singapore Flyer', kind: 'wheel', at: [-127.1, -118.9], r: 75, hub: 90, bearing: 70, cabins: 28, base: 'ground',
      color: 0xe6e9ec, cabinColor: 0xcfd8de, led: 0xffe2a0,
      src: 'osm w51761904 (the terminal outline): the axle position and the plane direction',
      guess: 'the plane direction; radius 75 m, axle 90 m, 28 capsules from the published figures (150 m wheel, 165 m top)',
    },
  ],
};
