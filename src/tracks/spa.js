// Spa-Francorchamps, current Grand Prix configuration (7.004 km), driven clockwise.
// Start/finish on the pit straight between the Bus Stop chicane and La Source; the lap runs
// La Source hairpin -> downhill past the pits -> Eau Rouge/Raidillon -> Kemmel straight (south-east)
// -> Les Combes -> Malmedy -> Bruxelles -> Speaker's Corner -> Pouhon -> Fagnes -> Campus -> Stavelot
// -> Courbe Paul Frere -> flat-out Blanchimont -> Bus Stop chicane.
// Reference: OpenStreetMap highway=raceway ways operated by Circuit de Spa-Francorchamps
// (Overpass, (c) OpenStreetMap contributors, ODbL), projected to metres about 50.437N 5.970E,
// lightly smoothed and resampled (denser through corners).
import elevation from './elevation/spa.js';

export default {
  id: 'spa',
  name: 'Spa-Francorchamps',
  grade: 'overcast', // the colour grade (src/grade.js): cooler and softer under the northern European sky
  country: 'Belgium',
  realLength: 7004, // metres, official lap length
  width: 10,
  // road width (m) along the lap from the start line, blended between the knots (TrackPath.hwAt);
  // the width between the painted edge lines, measured off aerial imagery (Esri World Imagery,
  // current capture, zoom 19) by scripts/research/aerial-width.mjs: 50 m blocks, rounded to 0.5 m (+-1 m),
  // no stretch below the FIA's 10 m reference width (the list of licensed circuits of 2025-05-06); see the comment in
  // scripts/circuits.mjs's other width entries
  widths: [
    { at: 10, width: 14 }, // pit straight, the grid and La Source, kept at the old 14 m (the lane is laid out against it; 14-17 m measured)
    { at: 360, width: 14 }, // the lane's exit is at 354 m: 14 m as far as it runs beside it
    { at: 400, width: 12 }, // the run to Eau Rouge: 11-12.2 m measured
    { at: 540, width: 10.5 }, // 10.5-11 m measured
    { at: 600, width: 10 }, // Eau Rouge and Raidillon: 7.6-9.8 m measured, 10 m here, the FIA reference width (floor)
    { at: 1130, width: 10 }, // 10 m
    { at: 1180, width: 10.5 }, // 10.5-10.8 m measured
    { at: 1290, width: 10.5 }, // 10.5 m
    { at: 1320, width: 10 }, // 8 m measured at the start of the Kemmel straight: 10 m, the floor
    { at: 1440, width: 10 }, // 10 m
    { at: 1470, width: 11 }, // Kemmel straight: 11-11.6 m measured
    { at: 2070, width: 11 }, // 11 m
    { at: 2110, width: 10 }, // 8.2-11 m measured through Les Combes and Malmedy: 10 m, the floor
    { at: 3120, width: 10 }, // 7.7-10 m measured through Bruxelles and Speaker's Corner: 10 m, the floor
    { at: 3180, width: 10.5 }, // 10.4-11 m measured
    { at: 3300, width: 10.5 }, // 10.5 m
    { at: 3340, width: 10 }, // Pouhon to Stavelot and Courbe Paul: 7.7-10.9 m measured, 10 m, the floor
    { at: 5480, width: 10 }, // 10 m
    { at: 5520, width: 10.5 }, // 10-10.6 m measured
    { at: 5740, width: 10.5 }, // 10.5 m
    { at: 5780, width: 10 }, // Blanchimont: 10 m
    { at: 6040, width: 10 }, // 10 m
    { at: 6080, width: 11 }, // the run to the Bus Stop: 10.8-11.3 m measured
    { at: 6300, width: 11 }, // 11 m
    { at: 6370, width: 12 }, // 12 m measured before the Bus Stop
    { at: 6450, width: 12 }, // 12 m
    { at: 6490, width: 11 }, // Bus Stop: 10.8-11.6 m measured
    { at: 6540, width: 14 }, // the pit entry (6552 m) to the lane exit: the old 14 m
  ],
  // projection origin of the points (equirectangular), for scripts/fetch-elevation.mjs
  geo: { lat: 50.437, lon: 5.97 },
  elevation, // m above sea level around the lap (real terrain, see the generated file)
  // red/yellow kerbs, the colours of Wallonia (the circuit's signature, not the usual red/white)
  kerb: { colors: [0xd0201c, 0xf5c400] },
  scenery: { forestFloor: true }, // (the trees come from terrainCore's SCENERY.spa)
  points: [
    [-383.2, 856.9], [-417.7, 917.8], [-452.4, 978.6], [-457.3, 987.3], [-462.2, 996], [-467.8, 1004.5],
    [-472.5, 1013.8], [-471, 1024.6], [-463.2, 1030.6], [-452.9, 1030], [-443.6, 1025.5], [-427.1, 1016.8],
    [-363.8, 986.9], [-302.4, 953.4], [-244, 915], [-190.4, 870.1], [-143.5, 819.6], [-97.9, 766.5],
    [-52.6, 713], [-7.5, 659.6], [7.3, 641.9], [23, 623.8], [40.1, 608.6], [63.6, 593.4],
    [80.4, 582.6], [96.2, 570.4], [109.4, 555.5], [121.3, 535.9], [132.5, 507.1], [138.9, 474.8],
    [141.7, 455], [145.9, 435.5], [154, 416.3], [170.5, 388.9], [208.2, 330], [245.9, 270.9],
    [284.4, 212.5], [312.7, 163.2], [327.9, 122], [346.6, 54.5], [365.8, -12.8], [385, -80.1],
    [404.2, -147.4], [423.4, -214.7], [442.5, -282], [461.7, -349.4], [480.8, -416.7], [499.9, -484],
    [519.2, -551.3], [522.7, -562.8], [525.6, -572.4], [528.4, -582], [531.1, -591.6], [533.3, -601.3],
    [534.3, -611.1], [533.5, -620.9], [530.6, -630.3], [525.8, -638.9], [519.4, -646.3], [511.7, -652.4],
    [503.3, -657.7], [495.1, -663.3], [487.8, -670], [481.8, -677.8], [477.4, -686.6], [474.9, -696.1],
    [474.4, -705.9], [476, -718.7], [482.1, -745], [488.1, -769.3], [490.8, -780], [493.4, -790.6],
    [495.7, -801.4], [497.1, -811.2], [497, -822], [494.6, -832.6], [490.2, -842.5], [483.9, -851.3],
    [475.4, -859.5], [458.4, -871.9], [400.9, -911.8], [343.4, -951.7], [286, -991.7], [260.5, -1009.4],
    [252.3, -1015.1], [244.1, -1020.8], [235.8, -1026.3], [227.1, -1031.2], [217.9, -1034.6], [208.2, -1036],
    [198.3, -1035.5], [188.8, -1033.2], [179.9, -1029], [172.1, -1023], [165.7, -1015.6], [161, -1006.9],
    [158, -997.6], [157, -987.8], [157.7, -978], [160.4, -968.5], [165, -959.8], [171.2, -952.2],
    [180.3, -944.5], [197.9, -933.1], [257.1, -895.8], [265.7, -890.6], [274.2, -885.4], [282.5, -879.8],
    [290.2, -873.6], [296.7, -866.2], [301.5, -857.7], [304.6, -848.3], [305.8, -838.6], [305, -828.7],
    [301.9, -816.2], [290.5, -782.1], [269, -715.5], [249.4, -648.3], [237.2, -583.5], [224.4, -514.7],
    [212.3, -445.7], [206.8, -413.2], [203.2, -394.5], [198.5, -377.2], [190.4, -360.2], [179.8, -345.8],
    [167.5, -334.1], [153.7, -324.4], [139.3, -317.6], [122.9, -313.6], [98.1, -311.1], [70.1, -308.9],
    [42.2, -308.8], [15.7, -313.6], [-8.6, -322.5], [-31.9, -335.9], [-50.8, -352.2], [-67.4, -372],
    [-80.1, -394.7], [-98.5, -439], [-124.8, -503.8], [-151.1, -568.7], [-177.5, -633.5], [-188, -659.5],
    [-193.5, -673.4], [-199.4, -687.2], [-206.1, -699.4], [-215.3, -711.2], [-225.7, -720.3], [-238.5, -727.8],
    [-251.7, -732.2], [-266.4, -734.3], [-280.2, -733.5], [-295.6, -729.6], [-308.3, -723.8], [-320.2, -716.5],
    [-333, -708.8], [-345.7, -703.2], [-359.2, -700], [-373.1, -699.5], [-387.8, -701.7], [-400.9, -706.3],
    [-413.6, -714], [-424.6, -724], [-434.9, -737.4], [-459.8, -776.1], [-497.7, -834.9], [-519.4, -869.7],
    [-524.7, -878.1], [-530.7, -887.3], [-536.7, -895.3], [-543.6, -902.4], [-551.6, -908.1], [-560.5, -912.3],
    [-570.1, -914.6], [-579.9, -915], [-589.6, -913.4], [-599.7, -909.6], [-610.8, -902.9], [-637.5, -883.6],
    [-694, -842.4], [-709.2, -829.4], [-720.5, -815.6], [-729.4, -800], [-735.3, -783.1], [-737.8, -765.4],
    [-736.8, -744.5], [-731.6, -723.2], [-718.3, -687.6], [-699.1, -642.6], [-673.3, -601], [-631.9, -549.8],
    [-582.5, -500.2], [-543.3, -464.6], [-499.2, -435.3], [-437.3, -402.7], [-375.3, -370.2], [-321.7, -341.2],
    [-285.8, -315.9], [-255.5, -286.8], [-229.3, -252.8], [-204, -206.4], [-175.3, -142.5], [-147.2, -78.4],
    [-139.6, -54.7], [-136.6, -30], [-138, -6.1], [-144.1, 18], [-161.6, 64.9], [-186.5, 130.3],
    [-211.3, 195.7], [-230.9, 260.8], [-241.6, 329.9], [-247.1, 399.7], [-253, 469.4], [-253.8, 479.4],
    [-253.7, 489.2], [-251, 498], [-244.8, 504], [-235.8, 506.2], [-226, 506.1], [-216.1, 505.8],
    [-206.5, 506.9], [-198.9, 511.4], [-195, 519.1], [-195.6, 528.2], [-199.5, 537], [-206.5, 547.9],
    [-241.5, 608.4], [-276.3, 669.2], [-310.9, 730], [-345.6, 790.8], [-380.2, 851.7],
  ],
  corners: [
    { name: 'La Source', at: 7 },
    { name: 'Eau Rouge', at: 21 },
    { name: 'Raidillon', at: 25 },
    { name: 'Les Combes', at: 55 },
    { name: 'Malmedy', at: 75 },
    { name: 'Bruxelles', at: 92 },
    { name: "Speaker's Corner", at: 110 },
    { name: 'Pouhon', at: 125 },
    { name: 'Fagnes', at: 149 },
    { name: 'Campus', at: 158 },
    { name: 'Stavelot', at: 174 },
    { name: 'Courbe Paul Frère', at: 184 },
    { name: 'Blanchimont', at: 205 },
    { name: 'Bus Stop', at: 218 },
  ],
  // Pit lane: OSM way 323851541, registered onto the centreline above (fit residual 0.7 m median).
  // Entry on the right straight after the Bus Stop; the lane runs up the right of the start straight
  // past the pit building, turns inside La Source and rejoins on the right on the way down to Eau Rouge.
  pitlane: {
    points: [
      [-227.8, 507], [-217.2, 502.4], [-207, 501], [-198.2, 499.8], [-193.4, 500], [-188.4, 500.8],
      [-184.3, 502.1], [-181.9, 503.2], [-179.6, 504.9], [-176.3, 508.1], [-174.1, 511.2], [-172.4, 514.7],
      [-170.8, 519.7], [-170.3, 523.6], [-170.5, 529.1], [-171.3, 533.4], [-172.9, 537.9], [-180.2, 553.8],
      [-187.3, 567.7], [-199.3, 589], [-213.6, 614], [-217.4, 620.7], [-221.4, 625.9], [-235.2, 641.2],
      [-249.1, 656.3], [-252.7, 660.3], [-257.9, 665.6], [-264.2, 676.1], [-270, 686.9], [-312.4, 760.5],
      [-417.8, 947.9], [-426.8, 963.5], [-430.2, 970.8], [-431.2, 977.2], [-430.8, 981.8], [-429.3, 986],
      [-426.7, 990.1], [-422.5, 993.3], [-417.8, 995.7], [-410.8, 997.4], [-403.4, 997.3], [-394.7, 994.6],
      [-385.9, 991.2], [-373.2, 985.7], [-359.9, 979], [-346.2, 972.8], [-326.3, 966.8],
    ],
  },
};
