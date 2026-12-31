// All selectable tracks, in menu order: the test oval, then the 2026 Formula 1 calendar in
// round order (Bahrain and Jeddah were cancelled in March 2026 but keep their slots), then the
// circuits that are not on it: Imola, Sepang, the Nürburgring and its 24h layout with the Nordschleife.
import oval from './oval.js';
import suzuka from './suzuka.js';
import bahrain from './bahrain.js';
import jeddah from './jeddah.js';
import albertpark from './albertpark.js';
import shanghai from './shanghai.js';
import redbullring from './redbullring.js';
import lusail from './lusail.js';
import portimao from './portimao.js';
import istanbul from './istanbul.js';
import montreal from './montreal.js';
import miami from './miami.js';
import monaco from './monaco.js';
import barcelona from './barcelona.js';
import silverstone from './silverstone.js';
import spa from './spa.js';
import hungaroring from './hungaroring.js';
import zandvoort from './zandvoort.js';
import monza from './monza.js';
import baku from './baku.js';
import singapore from './singapore.js';
import cota from './cota.js';
import mexico from './mexico.js';
import interlagos from './interlagos.js';
import lasvegas from './lasvegas.js';
import yasmarina from './yasmarina.js';
import imola from './imola.js';
import sepang from './sepang.js';
import nurburgring from './nurburgring.js';
import nordschleife from './nordschleife.js';

import suzukaLand from './land/suzuka.js';
import bahrainLand from './land/bahrain.js';
import jeddahLand from './land/jeddah.js';
import albertparkLand from './land/albertpark.js';
import shanghaiLand from './land/shanghai.js';
import redbullringLand from './land/redbullring.js';
import lusailLand from './land/lusail.js';
import portimaoLand from './land/portimao.js';
import istanbulLand from './land/istanbul.js';
import montrealLand from './land/montreal.js';
import miamiLand from './land/miami.js';
import monacoLand from './land/monaco.js';
import barcelonaLand from './land/barcelona.js';
import silverstoneLand from './land/silverstone.js';
import spaLand from './land/spa.js';
import hungaroringLand from './land/hungaroring.js';
import zandvoortLand from './land/zandvoort.js';
import monzaLand from './land/monza.js';
import bakuLand from './land/baku.js';
import singaporeLand from './land/singapore.js';
import cotaLand from './land/cota.js';
import mexicoLand from './land/mexico.js';
import interlagosLand from './land/interlagos.js';
import lasvegasLand from './land/lasvegas.js';
import yasmarinaLand from './land/yasmarina.js';
import imolaLand from './land/imola.js';
import sepangLand from './land/sepang.js';
import nurburgringLand from './land/nurburgring.js';
import nordschleifeLand from './land/nordschleife.js';

// land.ground -> the scenery flags that pick the ground material (track.js)
function groundFlags(ground) {
  if (!ground) return {};
  return { paved: ground === 'paved', desert: ground === 'desert', dunes: ground === 'dunes', cityGround: ground === 'city' };
}

/**
 * Merge a circuit's hand-matched run-off and surroundings (src/tracks/land/<id>.js) into its
 * generated definition: `surfaces` replaces its src/tracks/runoff.js entry, `scenery` and
 * `kerb` override the generated ones, and the whole file is kept as def.land. The
 * OpenStreetMap land around it (src/tracks/land/osm/<id>.js, megabytes on a big city
 * circuit) is only loaded when the circuit is: def.loadLandOsm(), see Track.create.
 */
function withLand(def, land, loadOsm) {
  // (the woods far out, osm/<id>-far.js: a second, smaller file, for circuits in forest)
  const loadFar = FAR[def.id];
  const loadLandOsm = loadFar
    ? async () => {
        const [osm, far] = await Promise.all([loadOsm(), loadFar()]);
        return { default: { ...osm.default, far: far.default } };
      }
    : loadOsm;
  // (the skyline, horizon/<id>.js: a missing file, for a circuit scripts/fetch-horizon.mjs hasn't run for, makes noise ridges)
  const loadHorizon = () => import(`./horizon/${def.id}.js`);
  // (its landmarks, landmarks/<id>.js: hand-written, for the circuits that have one yet)
  const loadLandmarks = LANDMARKS[def.id];
  def = { ...def, loadLandOsm, loadHorizon, ...(loadLandmarks && { loadLandmarks }) };
  if (!land || !Object.keys(land).length) return def;
  return {
    ...def,
    ...(land.surfaces && { surfaces: land.surfaces }),
    ...(land.kerb && { kerb: land.kerb }),
    scenery: { ...def.scenery, ...groundFlags(land.ground), ...land.scenery },
    land,
  };
}

const FAR = {
  spa: () => import('./land/osm/spa-far.js'), montreal: () => import('./land/osm/montreal-far.js'),
  suzuka: () => import('./land/osm/suzuka-far.js'), hungaroring: () => import('./land/osm/hungaroring-far.js'),
  zandvoort: () => import('./land/osm/zandvoort-far.js'), nurburgring: () => import('./land/osm/nurburgring-far.js'),
  nordschleife: () => import('./land/osm/nordschleife-far.js'), barcelona: () => import('./land/osm/barcelona-far.js'),
  singapore: () => import('./land/osm/singapore-far.js'),
  monza: () => import('./land/osm/monza-far.js'), albertpark: () => import('./land/osm/albertpark-far.js'),
  silverstone: () => import('./land/osm/silverstone-far.js'),
  baku: () => import('./land/osm/baku-far.js'),
  cota: () => import('./land/osm/cota-far.js'),
  bahrain: () => import('./land/osm/bahrain-far.js'),
  miami: () => import('./land/osm/miami-far.js'),
  shanghai: () => import('./land/osm/shanghai-far.js'),
  redbullring: () => import('./land/osm/redbullring-far.js'),
  lusail: () => import('./land/osm/lusail-far.js'),
  portimao: () => import('./land/osm/portimao-far.js'),
  istanbul: () => import('./land/osm/istanbul-far.js'),
  mexico: () => import('./land/osm/mexico-far.js'),
};

// The circuits' landmark files (src/landmarks.js has the format), each its own small chunk
const LANDMARKS = {
  monaco: () => import('./landmarks/monaco.js'), jeddah: () => import('./landmarks/jeddah.js'), yasmarina: () => import('./landmarks/yasmarina.js'), suzuka: () => import('./landmarks/suzuka.js'), singapore: () => import('./landmarks/singapore.js'), lasvegas: () => import('./landmarks/lasvegas.js'), baku: () => import('./landmarks/baku.js'), albertpark: () => import('./landmarks/albertpark.js'), montreal: () => import('./landmarks/montreal.js'), cota: () => import('./landmarks/cota.js'), monza: () => import('./landmarks/monza.js'), sepang: () => import('./landmarks/sepang.js'), silverstone: () => import('./landmarks/silverstone.js'),
  hungaroring: () => import('./landmarks/hungaroring.js'), nurburgring: () => import('./landmarks/nurburgring.js'), nordschleife: () => import('./landmarks/nordschleife.js'),
};

export const TRACKS = [
  oval, ...[
    [bahrain, bahrainLand, () => import('./land/osm/bahrain.js')], [jeddah, jeddahLand, () => import('./land/osm/jeddah.js')], [albertpark, albertparkLand, () => import('./land/osm/albertpark.js')], [shanghai, shanghaiLand, () => import('./land/osm/shanghai.js')], [redbullring, redbullringLand, () => import('./land/osm/redbullring.js')], [lusail, lusailLand, () => import('./land/osm/lusail.js')], [portimao, portimaoLand, () => import('./land/osm/portimao.js')], [istanbul, istanbulLand, () => import('./land/osm/istanbul.js')], [suzuka, suzukaLand, () => import('./land/osm/suzuka.js')],
    [montreal, montrealLand, () => import('./land/osm/montreal.js')], [miami, miamiLand, () => import('./land/osm/miami.js')], [monaco, monacoLand, () => import('./land/osm/monaco.js')],
    [barcelona, barcelonaLand, () => import('./land/osm/barcelona.js')], [silverstone, silverstoneLand, () => import('./land/osm/silverstone.js')], [spa, spaLand, () => import('./land/osm/spa.js')], [hungaroring, hungaroringLand, () => import('./land/osm/hungaroring.js')], [zandvoort, zandvoortLand, () => import('./land/osm/zandvoort.js')],
    [monza, monzaLand, () => import('./land/osm/monza.js')],
    [baku, bakuLand, () => import('./land/osm/baku.js')],
    [singapore, singaporeLand, () => import('./land/osm/singapore.js')],
    [cota, cotaLand, () => import('./land/osm/cota.js')], [mexico, mexicoLand, () => import('./land/osm/mexico.js')],
    [interlagos, interlagosLand, () => import('./land/osm/interlagos.js')], [lasvegas, lasvegasLand, () => import('./land/osm/lasvegas.js')], [yasmarina, yasmarinaLand, () => import('./land/osm/yasmarina.js')], [imola, imolaLand, () => import('./land/osm/imola.js')],
    [sepang, sepangLand, () => import('./land/osm/sepang.js')],
    [nurburgring, nurburgringLand, () => import('./land/osm/nurburgring.js')], [nordschleife, nordschleifeLand, () => import('./land/osm/nordschleife.js')],
  ].map(([def, land, loadOsm]) => withLand(def, land, loadOsm)),
];
