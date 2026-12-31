// Landmarks of the Nürburgring Grand Prix circuit (src/landmarks.js has the format).
//
// The Nürburg castle's keep (the Bergfried, OSM w420780891: historic=ruins, castle:tower=yes, defensive=Bergfried, height=20, 95 steps;
// (c) OpenStreetMap contributors, ODbL): a 9.4 x 9.7 m stone tower on the hill about 1 km from the circuit (lap ~4560 m), beyond the 900 m of
// the generated land data, so it isn't drawn today. A crenellated stone tower of that size: the colour and the crenellation are guesses.
export default {
  items: [
    {
      name: 'Nürburg castle keep', kind: 'tower', at: [579.1, 1403.9], w: 9.5, h: 20, base: 'ground', color: 0x8f8b80,
      cap: 'crenel', capH: 1.6, capColor: 0x7d796f,
      src: 'osm w420780891 (height=20, 9.4 x 9.7 m)',
      guess: 'the stone colour and the crenellated top (it is a ruin)',
    },
  ],
};
