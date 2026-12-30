// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Silverstone: the gravel traps and the run-off come from its src/tracks/runoff.js entry
// (Abbey, Brooklands, Luffield, Copse, Maggotts-Becketts-Chapel, Stowe), not matched to imagery here.
export default {
  // The named grandstands on their OpenStreetMap footprints (building=grandstand ways, ids in the comments;
  // (c) OpenStreetMap contributors, ODbL). [lap metres at the middle, side, from, to, rows, back, crowd fill]: the along-track
  // extent of each footprint, `back` the gap between the barrier and its near edge less the usual 7 m. Overlapping
  // ones (Luffield, Luffield Corner) are one run. The placement check leaves out any that would stand on another
  // part of the track, the pit lane or water or on a steep slope: Abbey (s 364), International Paddock (578, pit
  // side), Luffield's east half (2340), Stirling B (3028) and Becketts' west half (3944) do not fit.
  stands: [
    [16, 'L', -48, 48, 12, 1], // Hamilton Straight A (w1387956625)
    [363, 'L', -71, 71, 12, 0, 0.6], // Abbey (w227342458)
    [497, 'L', -33, 33, 12, 19], // The View (w227342454)
    [578, 'R', -52, 52, 12, 19, 0.6], // International Paddock (w227342495)
    [739, 'L', -78, 78, 12, 12, 0.6], // Farm Curve (w227342449)
    [911, 'L', -34, 34, 12, 0, 0.6], // Village B (w227342447)
    [1712, 'R', -21, 21, 12, 0, 0.6], // Wellington (w804928143)
    [2280, 'L', -114, 115, 12, 0, 0.6], // Luffield (w227342456) and Luffield Corner (w1560504709), which overlap: one run
    [2459, 'L', -64, 64, 12, 0, 0.6], // Woodcote A (w227342450)
    [2549, 'L', -45, 45, 12, 0, 0.6], // Woodcote B (w227342459)
    [2698, 'L', -48, 48, 12, 27], // National Pit Straight (w227342452)
    [3026, 'L', -31, 31, 12, 0, 0.6], // Stirling B (w1560504711)
    [3086, 'L', -36, 36, 12, 0, 0.6], // Copse A (w227342440)
    [3129, 'L', -29, 29, 12, 25, 0.6], // Copse B (w227342441)
    [3176, 'L', -35, 35, 12, 27, 0.6], // Copse C (w227342444)
    [3252, 'L', -21, 21, 12, 30, 0.6], // Copse D (w1560504713)
    [3988, 'L', -94, 94, 12, 0, 0.6], // Becketts (w227342446)
    [4090, 'L', -43, 43, 12, 25, 0.6], // Chapel (w1430486596)
  ],
  notes: `Silverstone, Northamptonshire: a former RAF airfield in open farmland with tree lines,
    wide asphalt run-off and gravel at the fast corners, the Wing pits and paddock on the
    Hamilton Straight and the old pits on the National straight.`,
};
