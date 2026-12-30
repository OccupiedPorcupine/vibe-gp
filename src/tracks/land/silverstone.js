// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Silverstone: the gravel traps and the run-off come from its src/tracks/runoff.js entry
// (Abbey, Brooklands, Luffield, Copse, Maggotts-Becketts-Chapel, Stowe), not matched to imagery here.
export default {
  // The named grandstands on their OpenStreetMap footprints (building=grandstand ways, ids in the comments;
  // (c) OpenStreetMap contributors, ODbL). [lap metres at the middle, side, from, to, rows, back, crowd fill; 0.5 on all but the pit-straight stands]: the along-track
  // extent of each footprint, `back` the gap between the barrier and its near edge less the usual 7 m. Overlapping
  // ones (Luffield, Luffield Corner) are one run. The placement check leaves out any that would stand on another
  // part of the track, the pit lane or water or on a steep slope. Abbey, Luffield, Stirling B and Becketts stand
  // further back than their footprints (`back` 12, 12, 8, 8 m: tangent stands at the inside of a bend would
  // otherwise cross another stretch of track); International Paddock (s 578, behind the pit building) is left out,
  // it is within the pit lane's clearance. Village B and Wellington (small, 34 and 21 m) are left off for the cost.
  stands: [
    [16, 'L', -48, 48, 12, 1], // Hamilton Straight A (w1387956625)
    [363, 'L', -71, 71, 12, 12, 0.5], // Abbey (w227342458)
    [497, 'L', -33, 33, 12, 19], // The View (w227342454)
    [578, 'R', -52, 52, 12, 19, 0.5], // International Paddock (w227342495)
    [739, 'L', -70, 70, 12, 12, 0.5], // Farm Curve (w227342449; its western 16 m left off)
    [2280, 'L', -114, 115, 12, 12, 0.5], // Luffield (w227342456) and Luffield Corner (w1560504709), which overlap: one run
    [2459, 'L', -64, 64, 12, 0, 0.5], // Woodcote A (w227342450)
    [2549, 'L', -45, 45, 12, 0, 0.5], // Woodcote B (w227342459)
    [2698, 'L', -48, 48, 12, 27], // National Pit Straight (w227342452)
    [3026, 'L', -31, 31, 12, 8, 0.5], // Stirling B (w1560504711)
    [3086, 'L', -36, 36, 12, 0, 0.5], // Copse A (w227342440)
    [3129, 'L', -29, 29, 12, 25, 0.5], // Copse B (w227342441)
    [3176, 'L', -35, 35, 12, 27, 0.5], // Copse C (w227342444)
    [3252, 'L', -21, 21, 12, 30, 0.5], // Copse D (w1560504713)
    [3988, 'L', -94, 94, 12, 8, 0.5], // Becketts (w227342446)
    [4090, 'L', -43, 43, 12, 25, 0.5], // Chapel (w1430486596)
  ],
  notes: `Silverstone, Northamptonshire: a former RAF airfield in open farmland with tree lines,
    wide asphalt run-off and gravel at the fast corners, the Wing pits and paddock on the
    Hamilton Straight and the old pits on the National straight.`,
};
