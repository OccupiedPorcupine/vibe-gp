// The pit building's upper floors, per circuit (#338): the 8 m ground storey (the garages) is built by Track.buildPitLane;
// this is what stands on it, over the same footprint (the lane's outer wall line, PIT.garageDepth deep), never wider.
// `tiers`: [{ to: top (m above the lane, 8 = the ground storey's roof), setback: m back from the lane face }], bottom up.
// A circuit with no entry gets the generic block: two upper floors' worth, 12.6 m in all.
//
// The OSM buildings here are far bigger than that footprint (Singapore's is 72 m deep, the Silverstone Wing 236 x 311 m), so only
// their heights are used: the outline is clipped to the existing footprint, which stays as it is.
export const GENERIC_PIT = { tiers: [{ to: 12.6, setback: 0 }], src: 'generic (no pit building mapped in OSM for this circuit): two upper floors on the 8 m ground storey' };

const PIT_BUILDINGS = {
  singapore: {
    tiers: [{ to: 15, setback: 0 }],
    src: 'osm w49890775 "F1 Pit Building" height=15 (72 x 330 m, clipped to the garage-block footprint)',
  },
  silverstone: {
    tiers: [{ to: 23, setback: 0 }, { to: 27, setback: 8 }],
    src: 'osm w227332429 "Silverstone Wing" (height=30, 3 levels) and its building:part ways over the garages (heights 23 and 27, skillion roofs); the clipped footprint is 16 m deep',
    guess: 'the 23 m front and the 27 m set back 8 m: OSM gives the two part heights, not where one stops',
  },
};

PIT_BUILDINGS.albertpark = {
  tiers: [{ to: 11, setback: 0 }],
  src: 'osm w993669986 "Pavilion" at the start line (building:levels=3, no height tag; about 50 x 49 m)',
  guess: 'the 11 m (3 levels at about 3.6 m); the Pavilion is far shorter than the 264 m garage block, so the height is applied along the whole block',
};

export function pitBuildingSpec(id) {
  return PIT_BUILDINGS[id] ?? GENERIC_PIT;
}
