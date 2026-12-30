// Landmarks of Silverstone (src/landmarks.js has the format).
//
// The glass bridge from the Wing over the pit straight, at about lap 140: OSM way w1412628537 (building=bridge, building:material=glass,
// height=18.5, min_height=14.5, roof:shape=flat, layer=1). The way is a long narrow strip, about 70 m by 4.8 m (the 59 x 45 m in the
// #188 research was a misreading), so it is built as a `link`: its underside is 14.5 m above the road, well over the 6 m LINK_CLEAR,
// and nothing of it stands in the corridor. The outline is OSM's, projected equirectangular at 52.0717 with the origin on the start
// line (the circuit file's `geo`), rounded to 0.1 m. The deck's west end is carried 13 m beyond OSM's, over the stand's roof, to a stair and lift tower
// behind the stand (the OSM way ends over the stand, which the game builds without a hotel to land on), so it does not hang in the air. The deck's west end is carried 12 m beyond OSM's, over the stand's roof, to a stair and lift tower
// behind the stand (the OSM way ends over the stand, which the game builds without a hotel to land on), so it does not hang in the air. The deck's west end is carried 10 m beyond OSM's, over the stand's roof, to a stair and lift tower
// behind the stand (the OSM way ends over the stand, which the game builds without a hotel to land on), so it does not hang in the air. The deck's west end is carried 20 m beyond OSM's, over the stand's roof, to a stair and lift tower
// behind the stand (the OSM way ends over the stand, which the game builds without a hotel to land on), so it does not hang in the air. The deck's west end is carried 14 m beyond OSM's, over the stand's roof, to a stair and lift tower
// behind the stand (the OSM way ends over the stand, which the game builds without a hotel to land on), so it does not hang in the air. The deck's west end is carried 8 m beyond OSM's, over the stand's roof, to a stair and lift tower
// behind the stand (the OSM way ends over the stand, which the game builds without a hotel to land on), so it does not hang in the air. The Wing itself (w227332429) is #338's, not here.
export default {
  items: [
    {
      name: 'Wing bridge', kind: 'link', pts: [[38.8, 137.9], [105.4, 88.7], [106.8, 90.7], [108.2, 92.6], [41.8, 141.6], [40.2, 139.7]],
      h0: 14.5, h: 18.5, base: 'road', color: 0xcfe3ea, style: 'glass',
      src: 'osm w1412628537 (building=bridge, min_height=14.5, height=18.5, glass); the west end extended 13 m',
      guess: 'the road is taken as the ground the min_height is measured from; the pale glass colour; the west extension',
    },
    {
      name: 'Wing bridge landing tower', kind: 'block', pts: [[38.2, 137.7], [43.0, 134.1], [46.6, 138.9], [41.7, 142.5]],
      h: 18.5, color: 0xb9bcc0, style: 'masonry',
      src: 'next to osm w227342443 (Hilton Garden Inn, 20.2 m), at the end of w1412628537',
      guess: 'the whole tower: a stair and lift core where the bridge lands, 6 m square, up to the deck\'s top; OSM maps none',
    },
  ],
};
