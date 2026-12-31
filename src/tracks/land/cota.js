// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Circuit of the Americas: the run-off comes from its src/tracks/runoff.js entry (auto 'mixed'), not matched to imagery here.
export default {
  scenery: { ground: 'dryfresh', lowTrees: 0.6, dryTrees: true }, // low live oak and mesquite scrub (the z15 tile shows scattered scrub, not woods); // Esri World Imagery z15/z17: tan-olive Texas scrub, pale caliche earth, little lush grass
  // The named grandstands on their OpenStreetMap footprints (building=grandstand ways, ids in the comments; (c) OpenStreetMap
  // contributors, ODbL): [lap metres at the middle, side, from, to, rows, back, crowd fill], the along-track extent of each
  // footprint, `back` the gap between the barrier and its near edge less the usual 7 m. The long one by the pit straight keeps
  // the default fill, the rest 0.5. Footprints under 40 m (w1183793500, w998801547) are left off.
  stands: [
    [351, 'R', -38, 38, 12, 11, 0.5], // unnamed (w460658890)
    [3394, 'R', -66, 66, 12, 10, 0.5], // unnamed (w460683347)
    [3992, 'R', -34, 34, 12, 0, 0.5], // unnamed (w460658891)
    [4074, 'R', -88, 88, 12, 0, 0.5], // Turn 15 Grandstands (w460658892)
    [5333, 'R', -156, 156, 12, 0], // unnamed (w460658889)
  ],
  notes: `Circuit of the Americas, Austin: open Texas ranch land south-east of the city, the steep
    climb to the T1 hairpin under the observation tower, wide painted asphalt run-off, and the
    stadium section's grandstands.`,
};
