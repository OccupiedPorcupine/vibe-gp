// Landmarks of Silverstone (src/landmarks.js has the format).
//
// The glass bridge from the Wing over the pit straight, at about lap 140: OSM way w1412628537 (building=bridge, building:material=glass,
// height=18.5, min_height=14.5, roof:shape=flat, layer=1). The way is a long narrow strip, about 70 m by 4.8 m (the 59 x 45 m in the
// #188 research was a misreading), so it is built as a `link`: its underside is 14.5 m above the road, well over the 6 m LINK_CLEAR,
// and nothing of it stands in the corridor. The outline is OSM's, projected equirectangular at 52.0717 with the origin on the start
// line (the circuit file's `geo`), rounded to 0.1 m. The Wing itself (w227332429) is #338's, not here.
export default {
  items: [
    {
      name: 'Wing bridge', kind: 'link', pts: [[49.3, 130.2], [105.4, 88.7], [106.8, 90.7], [108.2, 92.6], [52.3, 133.9], [50.7, 132]],
      h0: 14.5, h: 18.5, base: 'road', color: 0xcfe3ea, style: 'glass',
      src: 'osm w1412628537 (building=bridge, min_height=14.5, height=18.5, glass)',
      guess: 'the road is taken as the ground the min_height is measured from; the pale glass colour',
    },
  ],
};
