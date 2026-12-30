// Landmarks of Suzuka (src/landmarks.js has the format).
//
// The Circuit Wheel (サーキットホイール, the Ferris wheel of the amusement park inside the circuit): OSM way 184107083
// (attraction=big_wheel) is a 47 m x 16 m outline, which is the wheel seen from above: its plane runs along the outline's long
// axis (map bearing 143 degrees, from the outline's principal axis) and the axle is over its centre. The radius, the axle height
// and the cabin count are guesses from that 47 m (a wheel a little under it in diameter, boarding at ground level).
export default {
  items: [
    {
      name: 'Circuit Wheel', kind: 'wheel', at: [-90.2, 246.2], r: 21, hub: 24, bearing: 143, cabins: 20, base: 'ground',
      color: 0xe8ecef, cabinColor: 0xd9a441, led: 0xff9a3c,
      src: 'osm w184107083 (attraction=big_wheel): outline centre and long axis',
      guess: 'radius, axle height and cabin count, from the 47 m outline',
    },
  ],
};
