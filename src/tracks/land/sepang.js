// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Lap metres from the start line (lap ~5537 m, driven clockwise; the start line is on the main
// straight heading west, so the pit lane is on the driver's RIGHT and the main grandstand on the LEFT).
export default {
  surfaces: { gravel: 0xb9a07a },
  // The big two-sided main grandstand stands on the infield between the main straight and the back
  // straight: it faces the pits along the main straight (left of the car) and the back straight's
  // run to the T15 hairpin (the back straight's left, 4500 m on).
  stands: [
    [2, 'L', -430, 560, 16], // main straight, opposite the pits
    [4620, 'L', 0, 420, 14], // its other face, along the back straight
  ],
  notes: `Sepang, Malaysia: flat tropical lowland, oil-palm plantation and jungle round the edges,
    wide asphalt run-off and gravel at the hairpins.`,
};
