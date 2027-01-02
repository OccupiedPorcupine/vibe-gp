// Landmarks of the Circuit de Monaco (src/landmarks.js has the format). Map metres as the land files;
// heights in the track's metres (the start line's road is 0; the harbour's water is at about -10).
//
// Sizes and their sources (guesses marked):
//  - Casino de Monte-Carlo: OSM has it as a 7.4 m slab (building:levels=2, w161769674, the outline under
//    node n4416197079). PSS-Archi (MC-98000-16640) gives R+3 and about 15 m to the roof. Its towers'
//    and lantern's heights are guesses from photos (towers ~1.6x the walls).
//  - Hôtel de Paris: OSM 7.4 m (levels=2, the outline under n11339077004). PSS-Archi (MC-98000-10263)
//    gives R+8 and about 28 m, so 24 m walls under a 4 m mansard; fr.wikipedia lists 9 levels.
//  - Fairmont Monte-Carlo (over the tunnel, the hairpin's hotel): Wikipedia gives 7 floors; OSM has a
//    10.6 m block (outline under n9944534420). Its three steps down toward the sea are a guess.
//  - The Rock (Monaco-Ville): the terrain follows the lap's heights, so the Rock isn't in it. Its
//    outline here follows the OSM natural=cliff ways round it (and straight across the slope below
//    the Place du Palais, where none is mapped); its top, 58 m above the harbour, is from the Palace
//    square's ~60 m above sea level. The OSM buildings on it stand on its top.
//  - Prince's Palace: OSM r393226 (building=castle, 26.5 m from its levels). Walls of 16 m (three tall
//    storeys) and its towers' places and heights are guesses from aerial photos.
//  - Yachts: not in OSM; moored stern-to along the city file's piers and the harbour's quays.
export default {
  // the Fairmont below is the hotel over the tunnel (no generic block on its roof)
  tunnelHotel: false,
  // what's left of the tunnel's roof: the seafront terraces of the Fairmont and the Spélugues, red brick paving with pale
  // stone bands and planted beds (Esri World Imagery; Commons photos of the Fairmont and Boulevard Louis II), their
  // retaining walls dressed stone
  tunnelRoofs: [{ top: 'promenade', flank: 'masonry' }],
  items: [
    {
      name: 'Casino de Monte-Carlo', kind: 'footprint', at: [560, 455], base: 'road', h: 15, color: 0xe6d6b5,
      roof: { shape: 'mansard', h: 4, color: 0x6f8379 },
      src: 'osm w161769674 / n4416197079; PSS-Archi MC-98000-16640 (R+3, ~15 m)',
    },
    {
      name: 'Casino towers', kind: 'tower', at: [[535, 450], [551, 471], [568, 414], [585, 437]], base: 'road', w: 7, h: 24,
      cap: 'dome', capH: 6, color: 0xe6d6b5, capColor: 0x6fa38c,
      src: 'the two on Place du Casino and the two of the Salle Garnier on the sea side', guess: 'height, size and places from photos',
    },
    {
      name: 'Casino lantern', kind: 'dome', at: [558, 446], base: 'road', r: 6, drum: [15, 19], h: 28, color: 0xe6d6b5, capColor: 0x6fa38c,
      guess: 'size from photos',
    },
    {
      name: 'Hôtel de Paris', kind: 'footprint', at: [470, 420], base: 'road', h: 24, color: 0xf0e6d0,
      roof: { shape: 'mansard', h: 4, color: 0x6c7076 },
      src: 'outline under osm n11339077004; PSS-Archi MC-98000-10263 (R+8, ~28 m)',
    },
    {
      name: 'Fairmont Monte-Carlo', kind: 'footprint', at: [700, 500], h: 28, color: 0xeeeae0, bay: 4.2,
      terraces: { toward: [1, 0.25], steps: 3, drop: 3.2 },
      src: 'outline under osm n9944534420; WP Fairmont Monte Carlo (7 floors)', guess: 'the steps toward the sea',
    },
    {
      name: 'The Rock', kind: 'rock', top: 48, color: 0xa89a7f, topColor: 0x8f8c78,
      pts: [
        [-250, -390], [-235, -372], [-200, -338], [-165, -318], [-130, -310], [-90, -313], [-40, -318], [10, -322],
        [50, -324], [100, -326], [150, -323], [200, -316], [260, -306], [305, -316], [345, -345], [372, -392],
        [385, -440], [350, -472], [310, -512], [260, -560], [200, -600], [140, -600], [80, -590], [55, -556],
        [30, -536], [10, -526], [-10, -531], [-30, -548], [-55, -540], [-65, -500], [-90, -461], [-150, -431],
      ],
      src: 'osm natural=cliff ways w104864936, w360065739 and others round Monaco-Ville', guess: 'top height (Palace square ~60 m asl)',
    },
    {
      name: "Prince's Palace", kind: 'footprint', at: [-95, -410], h: 16, color: 0xe8d3a8, parapet: 'crenel',
      src: 'osm r393226 (building=castle)', guess: 'height (three tall storeys)',
    },
    {
      name: 'Palace towers', kind: 'tower', at: [[-102, -358], [-143, -401], [-38, -410], [-101, -476]], base: 'rock', w: 8, h: 23,
      cap: 'crenel', color: 0xe8d3a8, guess: 'places and height from aerial photos',
    },
    {
      name: 'Palace clock tower', kind: 'tower', at: [-96, -392], base: 'rock', w: 5, h: 30, cap: 'pyramid', capH: 5,
      color: 0xf0e4c8, capColor: 0x6b6f73, guess: 'place and height',
    },
    {
      name: 'Yachts in Port Hercule', kind: 'yachts', area: [[30, 235], [520, 235], [520, -330], [30, -330]],
      quay: [28, 72], pier: [14, 42], seed: 7, src: 'procedural; piers and quays from the city file (OSM man_made=pier, coastline)',
    },
  ],
};
