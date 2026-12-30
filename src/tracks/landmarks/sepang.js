// Landmarks of the Sepang International Circuit (src/landmarks.js has the format).
//
// The main grandstand's roof. OSM maps the stand as w144247993 (building=grandstand, 34 864 m2, no roof tag) and its roof as two building:part=roof
// ways: w1488468671 (29 280 m2, 2 levels) and w1488468670 (3 264 m2, 3 levels), over most of it. The roofs are built, not the stand's whole
// outline. The stand is double-fronted (Wikipedia "Sepang International Circuit"; repsol.com: a V-shaped main stand inspired by the hibiscus, an
// umbrella-like roof): one front on the main straight (the lap at 5536 m, to the north) and the other on the back straight (3159 m, to the south), which
// the lap distances to its two edges confirm; the sheet's axis is taken across the stand's diagonal, perpendicular to its long direction. So each roof is a V: low along the spine, high toward both fronts.
// Not built: the stand-alone roof w107364078 (building=roof, layer=1): the lap runs under it (the road passes through its west part), so it would sit over the corridor,
// and K1 / F (grandstands with no roof part in OSM).
// The sheet's heights are guesses: 13 m over the ground along the spine to 22 m at the fronts, on a 1.3 power curve (the game's own stands have a slab roof at
// about 10-11 m under it); it is a light grey sheet on slim posts 30 m apart. The sources do not give its profile.
export default {
  items: [
    {
      name: 'Main grandstand roof', kind: 'canopy', v: true, h0: 13, h1: 22, curve: 1.3, t: 0.5, posts: 30, color: 0xd9dcdf, underColor: 0xf2f2f0,
      low: [47, -148], high: [7, 8],
      pts: [[-319.4,-60.4],[-321.2,-35.7],[252.8,7.5],[265.3,5.9],[272.8,0.8],[270.9,-2.9],[268.8,-10.6],[268.7,-19.2],[271.1,-28.2],[273.1,-32.1],[277.9,-38.2],[272.3,-43.6],[260.7,-48.5],[-305.3,-153.4],[-309.8,-129.1],[256,-24],[254.8,-17.2]],
      src: 'osm w1488468671 (building:part=roof, 2 levels, outline simplified to 0.5 m); the V from WP Sepang International Circuit and repsol.com (double-fronted, hibiscus)',
      guess: 'the heights (13 m on the spine, 22 m at the fronts), the 1.3 curve, the posts and the colours',
    },
    {
      name: 'Main grandstand roof, east end', kind: 'canopy', v: true, h0: 13, h1: 22, curve: 1.3, t: 0.5, posts: 30, color: 0xd9dcdf, underColor: 0xf2f2f0,
      low: [300, 17], high: [300, -48],
      pts: [[270.9,-2.9],[275.1,4.3],[277.9,7.4],[284.6,12.6],[288.4,14.4],[292.4,15.8],[300.7,16.9],[309.1,15.8],[313.1,14.5],[320.4,10.3],[323.6,7.5],[326.4,4.3],[330.6,-3],[332.8,-11.1],[333.1,-15.4],[332.8,-19.6],[330.6,-27.7],[326.4,-35],[323.6,-38.2],[320.4,-41],[313.1,-45.2],[304.9,-47.4],[300.7,-47.6],[292.4,-46.5],[288.4,-45.2],[284.6,-43.3],[277.9,-38.2],[273.1,-32.1],[271.1,-28.2],[269.6,-24.1],[268.5,-14.3]],
      src: 'osm w1488468670 (building:part=roof, 3 levels, outline simplified to 0.5 m)',
      guess: 'as the main roof (the east end\'s fronts are taken as the same two sides)',
    },
  ],
};
