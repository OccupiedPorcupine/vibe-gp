// Landmarks of the Autodromo Nazionale Monza (src/landmarks.js has the format).
//
// The Sopraelevata, the old high-speed banking (1955), whose two banked turns the F1 circuit's Curva Grande and the Parabolica area
// sit beside: the concrete ways OSM maps as the oval's centreline (highway=raceway, historic=ruins, surface=concrete): "Sopraelevata
// Nord" w19982933, w725687994, w34404730 and "Sopraelevata Sud" w231256009, w19983025, simplified to 1 m. The bridge ways between them (w725687995,
// w34404729, w34404638: the oval carried over roads) are left as gaps, so the banking never blocks what passes under it, and
// the straight between the turns (w231256008, asphalt) is not drawn. A ribbon is also cut wherever its edges reach the circuit's corridor (the oval meets and
// crosses the F1 road near Curva Grande, the Parabolica and the 3290 m underpass), and the south one stops short of the Parabolica stands.
// Size: the banking's height is 6.2 m (the circuit's own brochure, monzanet.it "Experience Monza", the raised banking) and its steepest
// slope about 80% (38.7 degrees at the top: Wikipedia "Monza Circuit" and F1 history pieces give about 38 degrees; Wikipedia's infobox says 30);
// 15.5 m across with a parabolic profile gives exactly that slope at the outer edge: 2 x 6.2 / 15.5 = 0.8.
// The cross-section, the width, the pale concrete and the low lip are guesses.
export default {
  // the 3290 m underpass is the oval's bridge (Esri World Imagery: the banking's concrete crosses the circuit almost square,
  // in the park's woods): no hotel on it, its top the oval's concrete road with grass either side, grass banks
  tunnelHotel: false,
  tunnelRoofs: [{ top: 'banking', flank: 'grass' }],
  items: [
    {
      name: 'Sopraelevata', kind: 'banking', w: 15.5, rise: 6.2, color: 0xa9a69f,
      lines: [
        [[45.9,345.1],[52.4,412.3],[56.8,442.5],[73,510.5],[84.1,544.3],[97,575.4],[107.5,594.9],[126.4,623.5],[146.6,649.6],[167.7,671.3],[191.9,690.9],[219.7,709.7],[245.2,724],[280.1,739.5],[305.9,748.1],[330.2,753.6]], // w19982933
        [[363.3,757.2],[403.7,756.4],[433.2,752.5],[482.2,740.8],[511.6,731.2],[547.5,714],[574.1,698.1],[600.2,676.3],[618.9,656.6]], // w725687994
        [[632.7,640.4],[646.1,623.3],[660.2,599.5],[688.2,533.6],[702.4,445.1],[702,366.7]], // w34404730
        [[581.5,-658.5],[573.5,-708],[551.3,-788.2],[517.1,-860.3],[466.2,-927.1],[391.5,-973],[318.1,-998.5],[242.6,-1003]], // w231256009
        [[200,-1000.1],[145.8,-986.8],[112.1,-970.3],[80.7,-950.1],[53.9,-927.9],[26.3,-901.8],[4,-874.2],[-12.9,-846.6],[-27.4,-822.8],[-41.3,-778.3]], // w19983025, cut where the Parabolica stands begin (about 30 m short of them)
      ],
      src: 'osm Sopraelevata Nord / Sud concrete ways (ids above); height 6.2 m: monzanet.it Experience Monza brochure; slope ~80% (38.7 degrees): WP Monza Circuit, formula1.com banking history',
      guess: 'the width (15.5 m, chosen so a parabolic profile gives the 80% slope), the profile, the lip and the colour',
    },
  ],
};
