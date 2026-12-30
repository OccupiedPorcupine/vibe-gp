// Landmarks of the Circuit of the Americas (src/landmarks.js has the format).
//
// The Observation Tower: OSM way 847781224 (building=yes, height=76.5, a 136 m2 outline at map (188.4, 261.0), about 56 m beside the
// stadium section, lap ~4350) is drawn today as a 76.5 m flat-topped box. It is a slim concrete shaft with a flat viewing deck near the top
// (Wikipedia "Circuit of the Americas": a 251 ft / 76.5 m tower), so it is built as a solid of revolution: the shaft, the deck disc,
// the lantern. The red cable "veil" from the deck down to the ground is a stand-in on High: tubes from the deck rim to a ground ring (photos: Wikimedia Commons, "Circuit of the Americas" category, the observation tower).
// Not built, and why: the Germania Insurance Amphitheater (osm w847781223, 635 m2 outline, no height tag): its generated box stays as it is,
// as the outline is the stage only and the bowl and the roof's shape are not in the data.
// Generic procedural geometry: no logos, no signage, no copied art.
export default {
  hide: [{ at: [188.4, 261], r: 9 }],
  items: [
    {
      name: 'Observation Tower', kind: 'spire', at: [188.4, 261], color: 0xcfcdc7,
      profile: [[7, 0], [4.8, 9], [3.6, 60], [3.8, 64], [10, 65.5], [10.5, 69], [4, 70.5], [3, 72], [1.2, 73], [0.4, 76.5]],
      low: [[6, 0], [3.6, 60], [10, 65.5], [10.5, 69], [3, 72], [0.4, 76.5]],
      veil: { n: 18, rim: 10.3, y: 66, ring: 27, curve: 2, twist: 0.6, seg: 5, t: 0.5, color: 0xb02a2a }, // (High only)
      src: 'osm w847781224 (centre, height=76.5); photos of the tower on Wikimedia Commons (Circuit of the Americas); WP Circuit of the Americas: 251 ft (76.5 m) observation tower',
      guess: 'the veil (18 tubes, a 27 m ground ring, the curve and the quarter-turn twist; the photos show red cables falling from the deck rim to a ring of anchors, the count and shape are not read off them) and the profile (shaft radius from the 136 m2 outline, the deck disc about 10 m across and its height band 65-70 m)',
    },
  ],
};
