// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Red Bull Ring: the run-off comes from its src/tracks/runoff.js entry, not matched to imagery here.
export default {
  // The named grandstands on their OpenStreetMap footprints (building=grandstand ways, ids in the comments; (c) OpenStreetMap
  // contributors, ODbL): [lap metres at the middle, side, from, to, rows, back, crowd fill], the along-track extent of each
  // footprint, `back` the gap between the barrier and its near edge less the usual 7 m. The start/finish stand keeps the
  // default fill, the rest 0.5.
  stands: [
    [94, 'L', -209, 209, 12, 0], // Start/Ziel Tribüne (w312030921)
    [443, 'L', -51, 51, 12, 16, 0.5], // Steiermark Tribüne (w312030917)
    [659, 'L', -120, 120, 12, 0, 0.5], // Red Bull Tribüne (w118364945)
    [876, 'L', -97, 97, 12, 0, 0.5], // Red Bull Tribüne (w604402038)
    [1415, 'L', -46, 46, 12, 12, 0.5], // Tribüne 13 (w1228485529)
    [2202, 'L', -72, 72, 12, 12, 0.5], // Tribüne Nord (w565072384)
    [3138, 'L', -33, 33, 12, 8, 0.5], // Tribüne Mitte (w1077517159)
    [3854, 'L', -28, 28, 12, 12, 0.5], // Tribüne Ost (w1077423719)
    [3959, 'L', -69, 69, 12, 8, 0.5], // Tribüne T10 (w1077423720)
  ],
  notes: `Red Bull Ring, Spielberg: Styrian hillside meadows and spruce woods rising round the bowl, the paddock and campsites on the flat below.`,
};
