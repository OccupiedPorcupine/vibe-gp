// Landmarks of the Hungaroring (src/landmarks.js has the format). Outlines are the OpenStreetMap ways', in the track's map metres;
// generic geometry.
//
// The Szent László lookout tower and chapel (OSM w416441745: building=chapel, man_made=tower, tower:type=observation, height=20,
// building:levels=2, start_date 2001, Makovecz Imre; (c) OpenStreetMap contributors, ODbL) stands on the hill about 800 m from the circuit
// (lap ~2200 m). The generated land data has it as a 7 x 7 m box; this is a slim tower with a pointed roof in its place. The
// tower's roof shape (a steep pyramid), the stone colour and the roof colour are guesses; only the height, the size and the place are the data.
export default {
  hide: [{ at: [927.3, 1494.9], r: 8 }],
  items: [
    {
      name: 'Szent László lookout tower', kind: 'tower', at: [927.3, 1494.9], w: 7.4, h: 20, base: 'ground', color: 0xb9b2a0,
      cap: 'pyramid', capH: 7, capColor: 0x7a4b36,
      src: 'osm w416441745 (height=20, 7.4 m across)',
      guess: 'the pointed roof, the colours',
    },
  ],
};
