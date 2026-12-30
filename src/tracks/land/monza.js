// Run-off and surroundings for this circuit: see src/tracks/land/README.md.
// Monza: the gravel and sausage kerbs come from its src/tracks/runoff.js entry ('mixed', with the
// yellow sausages in the three chicanes), not matched to imagery here.
export default {
  // The named grandstands on their OpenStreetMap footprints (building=grandstand ways, ids in the comments; (c) OpenStreetMap
  // contributors, ODbL): [lap metres at the middle, side, from, to, rows, back, crowd fill], the along-track extent of each
  // footprint, `back` the gap between the barrier and its near edge less the usual 7 m. The main-straight stands keep the
  // default fill, the rest 0.5. Footprints under 40 m (the Ascari B, Ascari Due and Parabolica side stands) are left off.
  stands: [
    [150, 'L', -110, 110, 12, 3], // Tribuna Laterale Destra (w34404645)
    [519, 'L', -30, 30, 12, 25, 0.5], // Tribuna Parabolica interna (w194457681)
    [792, 'R', -42, 42, 12, 102, 0.5], // Tribuna Parabolica (w179794158)
    [4176, 'R', -24, 24, 12, 0, 0.5], // Tribuna Uscita Ascari A (w194457688)
    [4318, 'L', -30, 30, 12, 0, 0.5], // Tribuna Ascari (w231260684)
    [5059, 'R', -72, 72, 12, 14, 0.5], // Tribuna Prima Variante Esterna (w231026019)
    [5397, 'R', -46, 46, 12, 72, 0.5], // Tribuna Alta Velocità (w231026018)
    [5585, 'R', -42, 42, 12, 0], // Tribuna Piscina (w231257063)
    [5696, 'L', -38, 38, 12, 0], // Tribuna Laterale Sinistra (w193647795)
    [5700, 'R', -36, 36, 12, 14, 0.5], // tribune (w194742580)
    [5778, 'L', -36, 36, 12, 0], // Tribuna Centrale (w193647796)
  ],
  notes: `Autodromo Nazionale di Monza: in the walled royal park north of Monza, woods all round,
    the old banked oval crossing over the lap between the Lesmos and Ascari, asphalt and gravel
    run-off at the chicanes and the Parabolica.`,
};
