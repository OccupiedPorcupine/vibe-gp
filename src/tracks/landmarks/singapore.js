// Landmarks of the Marina Bay Street Circuit (src/landmarks.js has the format).
//
// The Singapore Flyer: OSM way 51761904 (building=retail, 'Singapore Flyer', start_date 2008) outlines its terminal, a
// 127 m x 104 m blob. The wheel stands on it: its axle is placed over the outline's centre and its plane along the outline's long
// axis (map bearing 70 degrees). Those two are guesses (the wheel's own outline is not mapped). Its size is the Flyer's published
// one, from memory of the Wikipedia article (a 150 m wheel, 165 m to the top, 28 capsules), not from this repository's data:
// re-check it before relying on it.
export default {
  items: [
    {
      name: 'Singapore Flyer', kind: 'wheel', at: [-127.1, -118.9], r: 75, hub: 90, bearing: 70, cabins: 28, base: 'ground',
      color: 0xe6e9ec, cabinColor: 0xcfd8de, led: 0xffe2a0,
      src: 'osm w51761904 (the terminal outline): the axle position and the plane direction',
      guess: 'the plane direction; radius 75 m, axle 90 m, 28 capsules from the published figures (150 m wheel, 165 m top)',
    },
  ],
};
