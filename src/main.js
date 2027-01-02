import * as THREE from 'three/webgpu';
import { uniform, mix, pmremTexture, vec3, float, dot } from 'three/tsl';
import { Track } from './track.js';
import { TRACKS } from './tracks/index.js';
import { Car, MIRROR_LAYER, SHADOW_LAYER, PARKED, setLodScale } from './car.js';
import { carAssetSettled } from './carAsset.js';
import { CarPhysics, FUEL } from './physics.js';
import { Input } from './input.js';
import { bindTouch } from './touch.js';
import { MOBILE, TOUCH, GRAPHICS, QualityGovernor } from './quality.js';
import { CameraRig } from './camera.js';
import { LapTimer, StartLights, formatTime } from './race.js';
import { Hud, MAP_MODES, TOWER_MODES } from './hud.js';
import { Settings } from './settings.js';
import { setHorizon } from './horizon.js';
import { RAIN, RAIN_AUTO, wetSpec, wetness, rainI, cloudCover, skyNode, nightSkyNode, twilightSkyNode, hazeNode, haze, setLayerOffsets, sunDirU } from './materials.js';
import { setFloodMask, nightU, floodU, setGlow, FloodlightPool } from './night.js';
import { setLandMaps, setShadeCentre, shadeDay, SUN_DIR, SHADOW_HALF } from './land.js';
import { sunFor, RACE_HOURS, nightAmount, sunsetGlow } from './sun.js';
const SHADOW_AHEAD = 13; // m: the shadow box's centre ahead of the viewed car
import { LoadingBar, nextFrame } from './loading.js';
import { CARDS } from './tracks/cards.js';
import { TEAMS, teamById, teamLogoCanvas, teamGarage } from './teams.js';
import { BoxMarker } from './boxMarker.js';
import { ShapeOverlay } from './shapeOverlay.js';
import { PitStop } from './pitStop.js';
import { PitCrews } from './pitCrew.js';
import { COMPOUND_LIST, COMPOUNDS } from './tyres.js';
import { DAMAGE } from './damage.js';
import { Sound } from './sound.js';
import { Race, LEVELS as AI_LEVELS, AIDriver, Entry, racingLine, STYLES, raceLaps, marshalLift } from './ai.js';
import { MarshalCrane } from './marshals.js';
import { SafetyCarView } from './safetyCarView.js';
import { YELLOW } from './flags.js';
import { FreeCam } from './freecam.js';
import { IncidentMonitor } from './incidents.js';
import { Director } from './director.js';
import { stepDebris } from './debris.js';
import { PauseMenu } from './pause.js';
import { createPerf } from './perf.js';
import { createPost } from './post.js';
import { volBackend } from './beams.js';
import { buildRain } from './rain.js';
import { Spray } from './spray.js';
import { Weather } from './weather.js';
import { mixPreset } from './grade.js';

// Night races: the key light is the floodlights, nearly overhead (short shadows under the
// car, the way an evenly floodlit circuit looks), and a moon low in the sky.
const FLOOD_DIR = [0.12, 1, 0.18];
// ?rain=1 (#139): a grey day: the key light at 45%, the haze 2.2x thicker (about 1 km of sight), a full cloud sheet
// ?rain=auto (#139): the rain comes and goes (src/weather.js); `sky` 0..1 dims the day, thickens the haze and clouds it over (1 = ?rain=1)
const weather = new Weather();
const CLOUD0 = cloudCover.value;
// Sunlit asphalt read navy (#436): the sun's share of the light was too small beside the sky's (sun and sky are about equal on a flat
// surface; outdoors the sun is several times the sky), so dark surfaces took the blue of the sky. A clear sky now lifts the key light
// and lowers the sky light (SUN_CLEAR / ENV_CLEAR), both fading out as the sky clouds over (rain and overcast stay as they were).
const SUN_CLEAR = 0.8, ENV_CLEAR = 0.45;
const lightK = () => (1 - 0.55 * weather.sky) * (1 + SUN_CLEAR * (1 - weather.sky));
const envK = () => (1 - 0.3 * weather.sky) * (1 - ENV_CLEAR * (1 - weather.sky));
const hazeK = () => 1 + 1.2 * weather.sky;
if (RAIN) cloudCover.value = CLOUD0 + (1 - CLOUD0) * weather.sky;
const MOON_DIR = [-0.5, 0.35, -0.6];
const FLOOD_DIR_N = (() => { const l = Math.hypot(...FLOOD_DIR); return FLOOD_DIR.map((v) => v / l); })();

const bestKey = (id) => `vibegp.best.${id}`;
function loadBest(id) {
  try {
    const v = parseFloat(localStorage.getItem(bestKey(id)));
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}
const TEAM_KEY = 'vibegp.team';
function loadTeam() {
  const fromUrl = new URLSearchParams(location.search).get('team');
  if (TEAMS.some((t) => t.id === fromUrl)) return teamById(fromUrl);
  try {
    return teamById(localStorage.getItem(TEAM_KEY));
  } catch {
    return TEAMS[0];
  }
}

/**
 * Mirror the current team / race track in the query string (?team=…&track=…) so a reload
 * (e.g. Vite HMR after an edit) drops straight back into the same race. `track: null`
 * removes the param, which is what the menu does, so reloading there shows the menu.
 */
function setUrlParams(params) {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(params)) {
    if (v == null) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}
function saveTeam(id) {
  try {
    localStorage.setItem(TEAM_KEY, id);
  } catch {
    /* storage unavailable: team choice just isn't remembered */
  }
}

function saveBest(id, t) {
  try {
    localStorage.setItem(bestKey(id), String(t));
  } catch {
    /* storage unavailable: best lap just isn't remembered */
  }
}

async function start() {
  // Reversed-Z depth: a float depth buffer cleared to 1 at the near plane and 0 at the far,
  // which keeps its precision in the distance (an ordinary one spends it close to the
  // camera, so far-off flat layers z-fight). three.js falls back to ordinary depth on WebGL2
  // without EXT_clip_control. ?depth=classic turns it off and ?webgl=1 forces the WebGL2
  // backend, to compare the two.
  const urlRender = new URLSearchParams(location.search);
  const renderer = new THREE.WebGPURenderer({
    antialias: true,
    reversedDepthBuffer: urlRender.get('depth') !== 'classic',
    forceWebGL: urlRender.has('webgl'),
    trackTimestamp: urlRender.get('perf') === '1', // GPU time in the ?perf=1 overlay (src/perf.js)
  });
  // Graphics (Settings): High draws at the screen's resolution (up to 2x); Auto does too but
  // steps quality down while frames stutter (the governor below); Low starts at 1x and its
  // lighter profile, and steps down as well
  const maxRatio = Math.min(devicePixelRatio, GRAPHICS === 'low' ? 1 : 2);
  const minRatio = Math.min(maxRatio, GRAPHICS === 'low' ? 0.5 : 0.6);
  renderer.setPixelRatio(maxRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('app').appendChild(renderer.domElement);
  await renderer.init();
  volBackend.depth = !!renderer.backend.isWebGPUBackend; // the beams need the depth buffer (src/beams.js)

  // ?perf=1: frame / render-call / draw-call overlay and window.__perfReport (src/perf.js)
  // (the governor is declared below; this only runs once frames are drawn)
  const perf = createPerf(renderer, {
    quality: () => {
      const st = quality?.status;
      return st ? `${GRAPHICS}${st.hz ? ` ${st.hz} Hz` : ''} step ${st.level}${st.bottom ? ' (lowest)' : ''}${st.rungs.length ? `: ${st.rungs.at(-1)}` : ''}` : GRAPHICS;
    },
  });

  // (after init: the WebGL2 backend turns reversed depth off if it can't do it)
  const backend = `${renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2 (fallback)'}, ${renderer.reversedDepthBuffer ? 'reversed-Z' : 'standard'} depth`;
  document.getElementById('backend').textContent = backend;
  setLayerOffsets(!renderer.reversedDepthBuffer); // the flat ground layers' polygon offset (materials.js layered)

  const scene = new THREE.Scene();
  // Image-based lighting: the prefiltered sky dome is the main light for every surface
  // (diffuse irradiance + glossy reflections). The sun disc is left out of the environment;
  // the directional light below supplies it instead, so it can cast shadows without being
  // counted twice. One environment for day races and one for night races.
  // (built when a circuit asks for it, not at start-up: the day one depends on the circuit's sun, and
  // a day circuit never needs the night one)
  const envOf = (node) => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.backgroundNode = node;
    const t = pmrem.fromScene(envScene, 0.0, 0.1, 100, { size: 512 }).texture;
    pmrem.dispose();
    return t;
  };
  // (the day environment is rebuilt when a circuit's sun differs from the last one: setSun)
  const dayEnv = () => {
    const g = new THREE.PMREMGenerator(renderer);
    const t = g.fromScene(Object.assign(new THREE.Scene(), { backgroundNode: skyNode(sunDirU, { sunDisc: false, ridges: false }) }), 0.0, 0.1, 100, { size: 512 }).texture;
    g.dispose();
    return t;
  };
  const ATMOSPHERE = {
    day: {
      sky: skyNode(sunDirU),
      env: null, // setSun
      envIntensity: envK(),
      // aerial perspective (hazeNode): haze in the colour of the sky behind, thinning with
      // height; ~35% at 1 km, ~57% at 2 km, and all haze before the end of the terrain
      haze: 0.00042 * hazeK(),
      key: { dir: SUN_DIR, color: 0xfff2dd, intensity: 2.2 },
      exposure: 1.15, // (Neutral tone mapping has no 1/0.6 gain like ACES: this matches ACES's mean brightness by day)
    },
    night: {
      sky: nightSkyNode(MOON_DIR),
      env: null, // setAtmosphere, on the first night race
      envIntensity: 1.0,
      // dark haze: the unlit land beyond the floodlights melts into the night
      haze: 0.0006,
      // keep the overhead key restrained so white lines/kerbs don't bloom; the point-light pool supplies the pools & reflections
      key: { dir: FLOOD_DIR, color: 0xf4f6ff, intensity: 1.1 },
      exposure: 1.4, // (and by night, where Neutral read about a third darker than ACES)
    },
  };
  scene.fogNode = hazeNode(sunDirU, nightU);

  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 4000);
  // Graphics: High draws the main view through post-processing (src/post.js); null elsewhere
  const post = createPost(renderer, scene, camera);
  camera.layers.enable(MIRROR_LAYER); // mirror glass is only drawn by the main view

  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  sun.castShadow = true;
  const SHADOW_SIZE = MOBILE ? 1024 : 2048;
  sun.shadow.mapSize.setScalar(SHADOW_SIZE);
  const sc = sun.shadow.camera;
  sc.left = -SHADOW_HALF; sc.right = SHADOW_HALF; sc.top = SHADOW_HALF; sc.bottom = -SHADOW_HALF; sc.near = 1; sc.far = 160;
  // the shadow pass draws the AI cars' low-poly stand-ins (car.js) as well as layer 0; with
  // a layer of its own enabled it no longer copies the main camera's layers
  sc.layers.enable(SHADOW_LAYER);
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.01;
  scene.add(sun, sun.target);

  // ---- the quality governor (Graphics on Auto or Low; quality.js): when frames stutter it
  // steps down this ladder, cheapest visible change first, and never back up until the next
  // track is loaded. Every rung is a setting the shaders don't depend on: nothing recompiles.
  // (Turning shadows off would recompile every lit material, so it isn't a rung.)
  let mirrorEvery = 1; // frames per mirror redraw (the two mirrors take turns)
  let mirrorsOn = true;
  let previewEvery = 1; // frames per redraw of the incident monitor and director mode's tiles
  // a resolution rung: down to k of the screen's ratio (never under minRatio); passed over
  // when it wouldn't lower the ratio any further. Undo puts back the ratio it replaced.
  const resolution = (k) => {
    const to = () => Math.max(minRatio, maxRatio * k);
    let before = maxRatio;
    return {
      name: `resolution ${Math.round(k * 100)}%`,
      available: () => to() < renderer.getPixelRatio() - 1e-3,
      apply: () => { before = renderer.getPixelRatio(); renderer.setPixelRatio(to()); },
      undo: () => renderer.setPixelRatio(before),
    };
  };
  // the governor's probe, run once when frames come at 30 (48, 50) fps: the lowest
  // resolution for 2 s, to tell a GPU-bound device from a frame cap (quality.js)
  let probeRatio = maxRatio;
  const probe = {
    apply: () => { probeRatio = renderer.getPixelRatio(); renderer.setPixelRatio(minRatio); },
    undo: () => renderer.setPixelRatio(probeRatio),
  };
  const quality = GRAPHICS === 'high' ? null : new QualityGovernor([
    // a mirror redraw is the whole scene again (135-175 draws). The two take turns, so each is
    // redrawn every other frame (30 Hz at 60 fps); this makes it every fourth (15 Hz): hard to see
    { name: 'each mirror at 15 Hz', available: () => !MOBILE, apply: () => (mirrorEvery = 2), undo: () => (mirrorEvery = 1) },
    resolution(0.85),
    { name: 'shadow map 1024', available: () => SHADOW_SIZE > 1024, apply: () => sun.shadow.mapSize.setScalar(1024), undo: () => sun.shadow.mapSize.setScalar(SHADOW_SIZE) },
    resolution(0.7),
    { name: 'mirrors off', available: () => !MOBILE, apply: () => { mirrorsOn = false; car.clearMirrors(renderer); }, undo: () => (mirrorsOn = true) },
    { name: 'monitors at half rate', apply: () => (previewEvery = 2), undo: () => (previewEvery = 1) },
    { name: 'nearer detail cut-offs', apply: () => setLodScale(0.6), undo: () => setLodScale(1) },
    // last, for a device short of fill rate: on down to minRatio (0.6 on Auto, 0.5 on Low),
    // as far as the old adaptive resolution went
    resolution(0.5),
    resolution(0.3),
  ], {
    probe,
    onStep: (rung, note) => {
      if (import.meta.env.DEV) console.info(`quality: ${rung.name}`);
      if (note) timer.flash = { text: 'GRAPHICS SCALED DOWN', until: timer.time + 2 };
    },
  });
  let frameNo = 0, previewTurn = 0, previewDt = 0;
  let keyDir = SUN_DIR;
  // point lights at the floodlight towers nearest the camera (night races only)
  const floods = new FloodlightPool();
  scene.add(floods.group);
  if (RAIN) scene.add(buildRain()); // (?rain=1: the falling drops, src/rain.js)
  const spray = RAIN && new URLSearchParams(location.search).get('spray') !== '0' ? new Spray() : null; // (and the spray behind cars, src/spray.js)
  if (spray) scene.add(spray.mesh);

  // the circuit's sun (src/sun.js): its direction for the sky, haze, environment and the key light,
  // the light a little warmer and dimmer the lower the sun. Night races keep the default sun
  // (their key is the floodlight). The day environment is rebuilt only when the sun moved.
  let sunKey = '';
  const skyU = uniform(0);
  function setSun(def) {
    const s = def ? sunFor(def) : { dir: SUN_DIR, elevation: 54.5 };
    const key = s.dir.map((v) => v.toFixed(4)).join() + (def?.dusk ? 'd' : '');
    sunDirU.value.set(...s.dir);
    const k = Math.min(1, Math.max(0, (s.elevation - 15) / 40)); // 0 at 15 degrees, 1 from 55
    ATMOSPHERE.day.key.dir = s.dir;
    ATMOSPHERE.day.key.color = new THREE.Color(0xffe0b8).lerp(new THREE.Color(0xfff2dd), k).getHex();
    ATMOSPHERE.day.key.intensity = 2.2 * (0.78 + 0.22 * k);
    if (key !== sunKey) {
      sunKey = key;
      ATMOSPHERE.day.env?.dispose?.();
      if (!RAIN_AUTO || def?.dusk) {
        ATMOSPHERE.day.env = dayEnv(); // (a dusk race swaps its own environment, updateDusk: no crossfade there)
        ATMOSPHERE.day.envMix = null;
      } else {
        // ?rain=auto: bake the sky twice, clear and overcast, and crossfade between them by the weather (a rebake mid-race
        // is a 300-700 ms frame; the blend is free). The overcast one is what ?rain=1 bakes.
        const c = cloudCover.value;
        cloudCover.value = CLOUD0;
        ATMOSPHERE.day.env = dayEnv();
        cloudCover.value = 1;
        const wet = dayEnv();
        cloudCover.value = c;
        ATMOSPHERE.day.envWet?.dispose?.();
        ATMOSPHERE.day.envWet = wet;
        ATMOSPHERE.day.envMix = mix(pmremTexture(ATMOSPHERE.day.env), pmremTexture(wet), skyU);
      }
    }
  }

  // ---- a twilight race (def.dusk, Yas): the sun sets by the race clock, the sky, haze, key light,
  // floodlights and their beams follow it. The sun's clock is the leader's share of the race
  // distance over a real race's ~1h40 (RACE_HOURS), so the sunset falls at the same stage of the
  // race at any lap count; in practice and the menu it holds at the start.
  let duskDef = null, duskEnvKey = '', gradeAt = -1;
  const sunsetU = uniform(0);
  const mixc = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), Math.min(1, Math.max(0, t)));
  const duskEnv = () => {
    const g = new THREE.PMREMGenerator(renderer);
    const sky = twilightSkyNode(sunDirU, MOON_DIR, nightU, sunsetU, { disc: false, ridges: false });
    // the sun is low from the start (6 degrees), so the sky's blue is nearly all the light a dark surface gets, and the pit-straight
    // asphalt read navy (#428): the lit environment is pulled toward a warm grey, less so as the night sky takes over
    const grey = vec3(dot(sky, vec3(0.2126, 0.7152, 0.0722))).mul(vec3(1.0, 0.9, 0.78));
    const lit = mix(sky, grey, float(0.6).mul(float(1).sub(nightU)));
    const t = g.fromScene(Object.assign(new THREE.Scene(), { backgroundNode: lit }), 0.0, 0.1, 100, { size: 256 }).texture;
    g.dispose();
    return t;
  };
  const duskFixed = new URLSearchParams(location.search).get('dusk'); // ?dusk=<0..1>: hold the race clock there (shots, QA)
  function raceFraction() {
    if (duskFixed !== null) return Math.min(1, Math.max(0, +duskFixed || 0));
    if (!race || !track) return 0;
    let m = 0;
    for (const e of race.entries) if (e.progress > m) m = e.progress;
    return Math.min(1, m / (race.laps * track.path.length));
  }
  function updateDusk(frac) {
    const s = sunFor(duskDef, frac * RACE_HOURS), el = s.elevation, n = nightAmount(el);
    sunDirU.value.set(...s.dir);
    nightU.value = n;
    wetSpec.value = 0.35 + 0.65 * n;
    sunsetU.value = sunsetGlow(el);
    scene.environmentIntensity = 1; // (the dusk environment keeps full strength: the sun is low, the sky is nearly all the light there is, see #428)
    floodU.value = Math.min(1, Math.max(0, (n - 0.2) / 0.55)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, (n - 0.2) / 0.55)));
    const dayHaze = 0.00042 * hazeK();
    haze.density.value = dayHaze + (ATMOSPHERE.night.haze - dayHaze) * n;
    shadeDay.value = 1 - n;
    // one directional light: the sun while it is up (warm and low near the horizon), the
    // floodlight key as it goes down, the two crossing in intensity
    const w = Math.min(1, Math.max(0, (el + 2) / 7)), ws = w * w * (3 - 2 * w);
    const k = Math.min(1, Math.max(0, (el - 15) / 40));
    const nk = ATMOSPHERE.night.key;
    const dir = [0, 1, 2].map((i) => FLOOD_DIR_N[i] + (s.dir[i] - FLOOD_DIR_N[i]) * ws);
    const len = Math.hypot(...dir);
    keyDir = dir.map((v) => v / len);
    sun.color.copy(mixc(nk.color, mixc(0xff9a55, 0xfff2dd, k), ws));
    sun.intensity = 2.2 * lightK() * (0.78 + 0.22 * k) * ws + nk.intensity * n * (1 - ws);
    renderer.toneMappingExposure = ATMOSPHERE.day.exposure + (ATMOSPHERE.night.exposure - ATMOSPHERE.day.exposure) * n; // the exposure follows the dusk (day to night)
    // grazing sun: bigger shadow biases so the long shadows neither acne nor float off their casters
    const grazing = Math.min(4, Math.max(1, 0.5 / Math.max(Math.sin(el * Math.PI / 180), 0.12)));
    sun.shadow.normalBias = 0.01 * grazing; // (from the day's base, the box's 0.0002 / 0.01 above)
    sun.shadow.bias = -0.0002 * grazing;
    if (Math.abs(n - gradeAt) > 0.004) { gradeAt = n; applyGrade(); } // the grade follows the dusk (a twilight race starts on the day look)
    const key = `${Math.round(n * 8)}:${Math.round(el / 4)}`; // (not the weather: a rebake is a 300+ ms frame, so the dusk environment doesn't follow the sky)
    if (key !== duskEnvKey) {
      duskEnvKey = key;
      scene.environment?.dispose?.();
      scene.environment = duskEnv();
    }
  }

  let atmoNight = false;
  /** ?rain=auto: step the weather and drive the visual uniforms (nothing in the physics or the AI reads them). */
  function applyWeather(dt) {
    if (!RAIN) return;
    weather.update(dt);
    wetness.value = weather.wet;
    rainI.value = weather.rain;
    cloudCover.value = CLOUD0 + (1 - CLOUD0) * weather.sky;
    if (!atmoNight) {
      scene.environmentIntensity = envK();
      if (!duskDef) {
        skyU.value = weather.sky; // (the day environment crossfades clear to overcast, see setSun)
        sun.intensity = ATMOSPHERE.day.key.intensity * lightK();
        haze.density.value = 0.00042 * hazeK();
      }
    }
    if (Math.abs(weather.sky - gradeSky) > 0.004) applyGrade();
  }

  function setAtmosphere(night) {
    atmoNight = night;
    const a = night ? ATMOSPHERE.night : ATMOSPHERE.day;
    if (night && !a.env) a.env = envOf(nightSkyNode(MOON_DIR, { stars: false, ridges: false }));
    scene.backgroundNode = a.sky;
    scene.environment = a.env;
    scene.environmentNode = !night && a.envMix ? a.envMix : null; // (?rain=auto: the clear/overcast crossfade)
    scene.environmentIntensity = a.envIntensity;
    haze.density.value = a.haze;
    // the haze is densest at the circuit's lowest ground (heights are from the start line)
    haze.base.value = track ? track.path.py.reduce((m, y) => Math.min(m, y), Infinity) : 0;
    sun.color.setHex(a.key.color);
    sun.intensity = night ? a.key.intensity : a.key.intensity * lightK();
    keyDir = a.key.dir;
    renderer.toneMappingExposure = a.exposure;
    nightU.value = night ? 1 : 0;
    wetSpec.value = night ? 1 : 0.35;
    floodU.value = 1;
    shadeDay.value = night ? 0 : 1;
    duskDef = null;
    sun.shadow.normalBias = 0.01;
    sun.shadow.bias = -0.0002;
  }

  const input = new Input();
  bindTouch(input);
  const rig = new CameraRig(camera);
  const freecam = new FreeCam(camera, renderer.domElement);
  // free cam: a picture-in-picture monitor pops up for crashes, spins and retirements, and
  // replays them (src/incidents.js). The camera joins the scene to carry the monitor's quad.
  scene.add(camera);
  const carOf = (e) => (e.isPlayer ? car : e.car);
  const monitor = new IncidentMonitor(camera, carOf);
  monitor.onPick = (e) => watch(e);
  // M: director mode, the view as a monitor wall: the main view on one car, every car's
  // onboard monitor and the highlights (src/director.js). Click a monitor to switch cars.
  const director = new Director(camera);
  director.onPick = (e) => watch(e);
  /** V: free camera on / off (C also leaves it, back to the view it left). */
  function toggleFree() {
    if (freecam.active) {
      freecam.stop();
      rig.initialised = false;
      timer.flash = { text: `${rig.mode.toUpperCase()} CAMERA`, until: timer.time + 1.2 };
    } else {
      freecam.start();
      timer.flash = { text: 'FREE CAM · WASD FLY · SPACE UP · SHIFT DOWN · DRAG TO LOOK · YOUR CAR DRIVES ITSELF', until: timer.time + 4 };
    }
  }
  // free cam: the driving keys fly the camera, so the player's car drives itself on the AI's
  // line (a race's, or one worked out for the circuit the first time it's needed)
  let autopilot = null;
  let soloLine = null;
  function autopilotStep(dt) {
    // wrecked: it waits for you where it is, brakes on (parked: the brake doesn't select reverse)
    if (physics.damage.undrivable) return { steer: 0, throttle: 0, brake: 1, parked: true };
    if (!autopilot || autopilot.race !== race || autopilot.physics !== physics || autopilot.path !== track.path) {
      if (!race && soloLine?.path !== track.path) soloLine = { path: track.path, line: racingLine(track.path) };
      const entry = race?.player ?? new Entry({ team: car.team, physics, isPlayer: true });
      autopilot = {
        race, physics, path: track.path, field: race?.entries ?? [entry],
        driver: new AIDriver(entry, race?.line ?? soloLine.line, { pace: 0.9, reaction: 0, seed: 4242, style: { ...STYLES.smooth, mistakes: 0 } }),
      };
      autopilot.driver.race = race; // it keeps to the flags (src/flags.js) for you
    }
    return autopilot.driver.drive(autopilot.field, race ? race.sinceGreen : startLights.holding ? 0 : 99, dt);
  }

  // ---- a wrecked car (CarDamage.undrivable: broken suspension or a dead engine). The car
  // driven by hand (yours, or the AI car you've taken the wheel of with G) is left where it
  // is: WRECKED goes up as it happens, saying what you can do, and stays (giving way to other
  // messages for a moment) until the car is repaired. R restarts the race in your own car,
  // and puts the car you've taken over back on the track. Your car driving itself (free cam,
  // watching, director mode) waits where it is too (autopilotStep). With damage off nothing
  // is ever wrecked ----
  let wreck = null; // the hand-driven car's physics while it's wrecked
  const wreckFlash = () => ({ text: driving ? 'WRECKED · R TO PUT IT BACK' : TOUCH ? 'WRECKED · MENU TO RESTART' : 'WRECKED · R TO RESTART', warn: true, wreck: true });
  function wreckCheck() {
    const p = driving ? watching.physics : freecam.active || watching || director.on ? null : physics;
    if (!p?.damage.undrivable) {
      if (wreck && timer.flash?.wreck) timer.flash = null; // repaired, or not yours to drive any more
      wreck = null;
      return;
    }
    // as it happens (over the part it broke), and again whenever the screen is clear
    if (wreck !== p || !(timer.time < timer.flash?.until)) timer.flash = { ...wreckFlash(), until: timer.time + 3 };
    else if (timer.flash.wreck) timer.flash.until = timer.time + 3;
    wreck = p;
  }

  // ---- watching another car: in free cam, click it in the timing tower. The camera views
  // (C) ride on that car instead, [ and ] step to the car ahead / behind, G takes the wheel
  // (your own car drives itself meanwhile) and V goes back to free cam ----
  let watching = null; // the race entry being watched (an AI car), or null
  let driving = false; // the player is driving the watched car
  let aidsKept = null; // the watched car's own assists, while the player drives it with theirs
  function takeWheel(on) {
    if (!watching || on === driving) return;
    const p = watching.physics;
    if (on) {
      if (watching.retired || watching.finished) {
        timer.flash = { text: `${watching.racer.surname.toUpperCase()} IS ${watching.retired ? 'OUT' : 'FINISHED'}`, until: timer.time + 1.5, warn: true };
        return;
      }
      aidsKept = { tc: p.tc, abs: p.abs };
      p.tc = settings.get('tc');
      p.abs = settings.get('abs');
    } else {
      Object.assign(p, aidsKept);
      watching.driver.resume(); // its AI carries on from here
    }
    driving = on;
    timer.flash = on
      ? { text: `YOU'RE DRIVING ${watching.racer.surname.toUpperCase()}'S ${watching.team.name.toUpperCase()} · G HANDS IT BACK`, until: timer.time + 3 }
      : { text: `BACK TO ${watching.racer.surname.toUpperCase()}`, until: timer.time + 1.5 };
  }
  /** Watch race entry e (null or the player's own entry: back to your car). */
  function watch(e) {
    if (e === watching) return;
    takeWheel(false);
    watching?.car.setDriverView(false);
    watching?.car.setTcamView(false);
    rig.initialised = false;
    if (!e || e.isPlayer) {
      watching = hud.watching = null;
      if (e) timer.flash = { text: 'BACK TO YOUR CAR', until: timer.time + 1.5 };
      return;
    }
    watching = hud.watching = e;
    freecam.stop();
    timer.flash = { text: `WATCHING ${e.racer.surname.toUpperCase()} · G TO DRIVE IT`, until: timer.time + 3 };
  }
  /** [ / ]: watch the car one place ahead (-1) or behind (+1) of the one being watched. */
  function watchNext(step) {
    const order = race.order.filter((e) => !e.retired);
    const i = order.indexOf(watching);
    const next = order[(i + step + order.length) % order.length];
    watch(next.isPlayer ? order[(i + 2 * step + order.length) % order.length] : next);
  }
  const timer = new LapTimer();
  const startLights = new StartLights();
  const hud = new Hud();
  const pitStop = new PitStop();
  const boxMarker = new BoxMarker(); // big green arrow in the pit lane beside the player's box
  scene.add(boxMarker.group);
  const crane = new MarshalCrane(scene); // lifts retired cars off the track (no-resets mode)
  const safetyCar = new SafetyCarView(scene); // src/flags.js brings it out
  const shapes = new ShapeOverlay(scene); // the cars' collision boxes (key O), off to start with

  let track = null;
  let physics = null;
  let car = null;
  let crews = null;
  let showroom = null; // the ground under the car in the menu, until the first track loads
  let race = null; // AI opponents (src/ai.js), or null for a solo run

  // tyre compound for the next stop: keys 1-3 in the race, or click the HUD tyres
  const pickCompound = (c) => {
    (driving ? watching.pitStop : pitStop).nextCompound = c;
  };
  hud.onCompound = pickCompound;
  // a car clicked in the timing tower: watch it (from free cam, or another one already watched)
  hud.onPick = (e) => {
    if (freecam.active || watching || director.on) watch(e);
    else timer.flash = { text: 'PRESS V FOR FREE CAM, THEN CLICK A CAR TO WATCH IT', until: timer.time + 2.5 };
  };
  // front wing change at the next stop: key F in the race, or click the HUD button
  const toggleWing = () => {
    const p = driving ? watching.pitStop : pitStop;
    p.nextWing = !p.nextWing;
  };
  hud.onWing = toggleWing;
  // driver aids, collision damage and sound: toggled in the settings panel (gear, top right)
  const settings = new Settings();
  const applyGlow = () => {
    const k = settings.get('glow') / 100;
    setGlow(k);
    post?.setGlow(k);
  };
  applyGlow();
  // the colour grade (High; src/grade.js): the circuit's look (def.grade, or day / night), mixed in by Settings > Grade
  let gradeName = 'day', gradeSky = -1;
  const applyGrade = (def) => {
    if (def) gradeName = new URLSearchParams(location.search).get('gradeset') ?? def.grade ?? (def.night ? 'night' : 'day'); // (?gradeset=desert: try a preset)
    gradeSky = weather.sky;
    // (?rain=: any day-time look, desert or broadcast too, fades to the rain grade as the sky clouds over; 1 = fully)
    if (duskDef && gradeName === 'night') post?.blendGrade(RAIN ? mixPreset('day', 'rain', weather.sky) : 'day', 'night', nightU.value, settings.get('grade') / 100);
    else post?.setGrade(RAIN && gradeName !== 'night' ? mixPreset(gradeName, 'rain', weather.sky) : gradeName, settings.get('grade') / 100);
  };
  applyGrade();
  hud.setMapMode(settings.get('map'));
  hud.setTowerMode(settings.get('tower'));
  const sound = new Sound();
  sound.setMusic(settings.get('music'));
  sound.setSfx(settings.get('sound'));
  sound.setMusicVolume(settings.get('musicVol'));
  sound.setSfxVolume(settings.get('sfxVol'));
  startLights.onStep = (green) => sound.startBeep(green);
  // a phone held upright: the #rotate overlay covers the game (style.css), which waits for it
  const upright = matchMedia('(pointer: coarse) and (orientation: portrait) and (max-width: 600px)');
  sound.setPaused(upright.matches);
  upright.addEventListener('change', (e) => sound.setPaused(e.matches || paused));
  /** Push the saved settings onto the car physics (a new track makes a new CarPhysics). */
  const applySettings = () => {
    physics.tc = settings.get('tc');
    physics.abs = settings.get('abs');
    physics.damageOn = settings.get('damage');
  };
  /** The compound the player starts on (Settings > Race > Starting tyres; medium by default). */
  const startCompound = () => COMPOUNDS[settings.get('startTyre')] ?? COMPOUNDS.medium;
  const SETTING_NAMES = { tc: 'TRACTION CONTROL', abs: 'ABS', damage: 'DAMAGE', music: 'MUSIC', sound: 'SOUND EFFECTS', ai: 'AI OPPONENTS', aiPick: 'AI TEAMS', aiLevel: 'AI DIFFICULTY', laps: 'RACE LAPS', noResets: 'NO RESETS', safetyCar: 'SAFETY CAR', chaos: 'AI CHAOS', startTyre: 'STARTING TYRES', graphics: 'GRAPHICS', glow: 'GLOW', grade: 'COLOUR GRADE', musicVol: 'MUSIC VOLUME', sfxVol: 'SFX VOLUME', boxes: 'COLLISION BOXES', map: 'MAP', tower: 'TIMING TOWER' };
  settings.onChange = (id, on) => {
    if (id === 'glow') applyGlow();
    if (id === 'grade') applyGrade();
    if (id === 'map') hud.setMapMode(on);
    if (id === 'tower') hud.setTowerMode(on);
    if (id === 'music') sound.setMusic(on);
    if (id === 'sound') sound.setSfx(on);
    if (id === 'musicVol') sound.setMusicVolume(on);
    if (id === 'sfxVol') sound.setSfxVolume(on);
    if (id === 'boxes') shapes.toggle(on);
    if (!physics) return;
    applySettings();
    // switching damage off also repairs the car, and clears the bits it left on the track
    if (id === 'damage' && !on) {
      physics.damage.reset();
      car.clearDebris();
      for (const e of race?.ai ?? []) {
        e.physics.damage.reset();
        e.car.clearDebris();
      }
    }
    // a new field (or none) means a fresh start from the grid
    if (id === 'ai' || id === 'aiPick' || id === 'aiLevel' || id === 'laps' || id === 'startTyre') resetCar();
    if (id === 'chaos') race?.setChaos(raceOptions().chaos); // live, mid-race too
    // the graphics profile is read as the game starts (the scenery is built for it)
    if (id === 'graphics') setTimeout(() => location.reload(), 400);
    const value = on === true ? 'ON' : on === false ? 'OFF' : id.endsWith('Vol') || id === 'glow' || id === 'grade' ? `${on}%` : String(on).toUpperCase();
    timer.flash = { text: `${SETTING_NAMES[id]} ${value}`, until: timer.time + 1.5 };
  };

  // ---- AI opponents: ?ai=<count> (0 = none), ?laps=<n>, ?difficulty=easy|normal|hard|expert,
  // ?chaos=0..100 and ?resets=0 (no-resets mode) override Settings ----
  const query = new URLSearchParams(location.search);
  // The field: 11 teams of two make 22 cars (21 opponents, #152). FIELD_CAP is by device: desktop High / Auto the
  // lot, desktop Low 11 cars, phones and tablets 6.
  const FIELD_MAX = 21;
  const FIELD_CAP = Math.min(FIELD_MAX, TOUCH ? 5 : MOBILE ? 10 : 21);
  function raceOptions() {
    // ?ai= is the count asked for, up to FIELD_MAX whatever the device (to try a bigger field on a small one); the
    // setting (Off, 3, 5, 10) is held to the device's own cap
    const opponents = query.has('ai') ? Math.max(0, Math.min(FIELD_MAX, +query.get('ai') || 0)) : Math.min(FIELD_CAP, +settings.get('ai') || 0);
    const pick = query.has('pick') ? query.get('pick') : settings.get('aiPick') === 'top' ? 'first' : settings.get('aiPick');
    // ?laps= is laps as given; the setting is scaled on a very long lap (raceLaps)
    const laps = query.has('laps') ? Math.max(1, +query.get('laps') || 5) : raceLaps(+settings.get('laps') || 5, track?.path.length ?? 0);
    const level = query.get('difficulty') ?? settings.get('aiLevel');
    const chaos = Math.max(0, Math.min(100, +(query.get('chaos') ?? settings.get('chaos')) || 0)) / 100;
    // ?slot=<n>: start from the n-th grid slot (QA: the HUD mid-field or on pole), else the back of the grid
    const playerSlot = query.has('slot') ? Math.max(0, Math.min(opponents, (+query.get('slot') || 1) - 1)) : null;
    return { opponents, pick, laps, level: AI_LEVELS[level] ? level : 'normal', chaos, playerSlot };
  }
  // no-resets mode: crashed AI cars aren't put back on the track (applies at once, mid-race too)
  const aiResets = () => (query.has('resets') ? query.get('resets') !== '0' : !settings.get('noResets'));
  const raceKey = (o) => `${track.def.id}|${car.team.id}|${o.opponents}|${o.pick}|${o.laps}|${o.level}`;

  // AI cars by team, kept between races: a car doesn't depend on the track, and building
  // one means building its shaders again (most of the extra load time of a full grid)
  const aiCars = new Map();
  const aiCar = (team, seat = 0) => {
    const k = `${team.id}.${seat}`;
    if (!aiCars.has(k)) aiCars.set(k, new Car(team, { ai: true, seat }));
    return aiCars.get(k);
  };

  // three's compileAsync works 8 ms and then waits for the next frame, so a compile behind the
  // loading screen gets about half the main thread. While one is running here (a track's, or
  // the menu's warm-up) it works for 24 ms at a time: ~0.6 s shorter, and the loading bar
  // still moves (longest frame gap 33-47 ms). Never while racing: a compile triggered then
  // would cost frames (vite.config.js, plugin compile-yield-budget; issue #149).
  // Every compileAsync call site: warmCars (below), loadTrack, and post.compile() from both.
  if (!globalThis.__vgpCompileYieldPatched) console.warn('compile-yield-budget (vite.config.js) is not active: the shader compile will be ~0.6 s slower');
  let compileBudgetHolds = 0;
  async function withLoadingCompileBudget(fn) {
    globalThis.__vgpCompileYieldMs = +(query.get('compileyield') ?? 24); // (?compileyield=8: three's own, to compare)
    compileBudgetHolds++;
    try {
      return await fn();
    } finally {
      if (--compileBudgetHolds === 0) delete globalThis.__vgpCompileYieldMs; // (three's 8 ms again)
    }
  }

  // Warm the AI cars' shaders before a track is picked (issue #149). Building a team's car and
  // compiling its pipelines is the biggest part of a first load (~1.2 s on Spa), and it doesn't
  // depend on the track, so it runs once, at the menu, in the background: the cars sit in the
  // scene on a layer only the main camera is told to see for the synchronous start of
  // compileAsync (which projects and layer-tests the objects then), so the pipelines are built
  // for the real camera and render context and are reused when the race starts. Never drawn.
  const WARM_LAYER = 7;
  let warmPromise = null;
  function warmCars() {
    if (MOBILE || query.has('nowarm') || // ?nowarm=1: the old path, to compare
       raceOptions().opponents === 0) return Promise.resolve();
    return (warmPromise ??= (async () => {
      const yieldTask = () => new Promise((r) => setTimeout(r, 0));
      const saved = [];
      const groups = [];
      try {
        for (const team of TEAMS) {
          if (team.id === car.team.id) continue; // (the player drives that one)
          const c = aiCar(team);
          groups.push(c.group, c.debris);
          await yieldTask(); // one car per task: a block of ~12 ms, not 120
        }
        for (const g of groups) g.traverse((o) => { saved.push([o, o.layers.mask]); o.layers.set(WARM_LAYER); });
        scene.add(...groups);
        // one compile at a time (the post-processing one shares the renderer's precompile state);
        // each only needs the layer for its synchronous start
        const see = (compile) => {
          camera.layers.enable(WARM_LAYER);
          try {
            return compile();
          } finally {
            camera.layers.disable(WARM_LAYER);
          }
        };
        await withLoadingCompileBudget(async () => {
          await see(() => renderer.compileAsync(scene, camera));
          if (post) await see(() => post.compile());
        });
      } catch (e) {
        console.warn('car warm-up failed', e);
      } finally {
        camera.layers.disable(WARM_LAYER);
        scene.remove(...groups);
        for (const [o, mask] of saved) o.layers.mask = mask;
      }
    })());
  }

  /** Build (or clear) the AI field for the current track, team and settings. */
  function buildRace() {
    monitor.reset();
    watch(null);
    for (const e of race?.ai ?? []) {
      scene.remove(e.car.group, e.car.debris);
      e.car.clearDebris();
    }
    race = null;
    timer.attach(null);
    const opts = raceOptions();
    if (opts.opponents > 0) {
      race = new Race(track.path, car.team, physics, TEAMS, opts);
      race.key = raceKey(opts);
      timer.attach(race.board); // the player's sectors are judged against the AI's
      race.pitStops = race.ai.filter((e) => e.pitStop.box).map((e) => ({ k: e.pitStop.box.k, pitStop: e.pitStop, car: e.physics }));
      for (const e of race.ai) {
        e.car = aiCar(e.team, e.seat);
        scene.add(e.car.group, e.car.debris);
      }
      race.onFinish = (e, place) => {
        // (with a penalty to serve, the place on the road isn't the result yet: onResult)
        if (e.isPlayer) {
          // (a place still owed under yellow at the flag is a penalty too)
          const pen = (e.penalty ?? 0) + race.flags.debtsOf(e).length * YELLOW.penalty;
          if (pen) timer.flash = { text: `P${place} ON THE ROAD · +${pen} S PENALTY`, until: timer.time + 6, warn: true };
        } else if (place === 1 && !race.player.finished) timer.flash = { text: `CHEQUERED FLAG · ${e.racer.surname.toUpperCase()} WINS`, until: timer.time + 3 };
      };
      race.onResult = (e, place) => {
        if (e.isPlayer) timer.flash = { text: place === 1 ? 'YOU WIN!' : `FINISHED P${place}`, until: timer.time + 6, best: place === 1 };
      };
      // yellow flags (src/flags.js): what the stewards say to the car you're driving
      race.flags.onEvent = (e, kind, info) => {
        // the safety car, for everyone
        const sc = { sc: 'SAFETY CAR DEPLOYED · NO OVERTAKING', scIn: 'SAFETY CAR IN THIS LAP', restart: 'RESTART · NO OVERTAKING UNTIL THE LINE', green: 'GREEN FLAG · RACING' }[kind];
        if (sc) {
          timer.flash = { text: sc, until: timer.time + 3, warn: kind === 'sc' };
          return;
        }
        if (e !== (driving ? watching : race.player)) return;
        const other = info.other ? (info.other.isSC ? 'THE SAFETY CAR' : info.other.isPlayer ? 'YOUR CAR' : info.other.racer.surname.toUpperCase()) : '';
        // (under the safety car or a local yellow: as it was when the place was taken)
        const under = info.sc ?? race.flags.underSC ? 'THE SAFETY CAR' : 'YELLOW';
        const text = {
          owe: `OVERTAKING UNDER ${under} · LET ${other} BY`,
          given: 'PLACE GIVEN BACK',
          speeding: `SPEEDING UNDER ${under} · WARNING ${info.warnings}`,
          penalty: `+${info.seconds} S PENALTY · ${info.why === 'overtake' ? 'OVERTAKING' : 'SPEEDING'} UNDER ${under}`,
        }[kind];
        timer.flash = { text, until: timer.time + (kind === 'given' ? 1.5 : 3), warn: kind !== 'given' };
      };
      race.onRetire = (e) => {
        monitor.retired(e, freecam.active);
        timer.flash = { text: `${e.racer.surname.toUpperCase()} RETIRES`, until: timer.time + 2.5, warn: true };
      };
    }
    physics.wearScale = race?.wearScale ?? 1; // tyre wear for the race distance; alone, the track's normal rate
    Object.assign(physics, race?.fuel ?? { startFuel: FUEL.ref, fuelScale: 0 }); // fuel for it; alone, none burnt
    hud.setRace(race);
  }

  /** Every car on the track, as { car, physics } (the player's first). */
  const fleet = () => [{ car, physics }, ...(race?.ai ?? []).map((e) => ({ car: e.car, physics: e.physics }))];

  /**
   * A braking board a car (its physics) just ran into (boards.js): cut out of the furniture mesh,
   * its face and posts thrown on ahead of the car as debris that does no damage, and cleared
   * with the rest of the car's debris. The car's speed before it hit, m/s.
   */
  function breakBoard(board, physicsHit, speed) {
    const f = fleet().find((x) => x.physics === physicsHit);
    const furniture = track.furnitureMesh;
    if (!f || !furniture) return;
    furniture.hide(board.plan);
    const yaw = Math.atan2(board.plan.fx, board.plan.fz); // the board's box along its facing
    // it comes to rest lying face up (stood up from that: up turned to its facing)
    const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(board.plan.fx, 0, board.plan.fz));
    const vx = physicsHit.vel.x, vz = physicsHit.vel.z, k = speed > 0.1 ? 1 / speed : 0;
    furniture.pieces(board.plan).forEach((mesh, n) => {
      // the face is knocked on ahead of the car, the posts snap off and drop nearer
      const throwOn = n === 0 ? 0.6 + Math.random() * 0.25 : 0.3 + Math.random() * 0.2;
      const side = (Math.random() - 0.5) * 0.3 * speed;
      const v = new THREE.Vector3(vx * throwOn + vz * k * side, Math.min(6, 1.5 + speed * (n === 0 ? 0.06 : 0.03)) * (0.7 + Math.random() * 0.6), vz * throwOn - vx * k * side);
      const spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(Math.min(20, 4 + speed * 0.3));
      f.car.throwPiece(mesh, v, spin, physicsHit, { yaw, harmless: true, tilt });
    });
  }

  /** The player's starting spot: their grid slot in a race, pole when driving alone. */
  const playerGrid = () => (race ? race.playerGrid() : track.path.gridPose(0));

  /** Animate the pit crews, then draw the car (on the jacks / wheels off mid stop). */
  function syncCar(dt) {
    crews.update(dt, performance.now() / 1000, pitStop, physics, teamGarage(car.team), race?.pitStops);
    car.update(physics, dt, crews.lift);
    car.setWing(physics.damage, crews.wingMode, physics);
    car.setDamage(physics.damage, physics, dt);
    car.setWingProps(crews.wingProps);
    car.setCompound(crews.carCompound ?? physics.compound);
    crews.wheelOn.forEach((on, i) => car.setWheelVisible(i, on));
    for (const e of race?.ai ?? []) {
      const c = e.car, p = e.physics;
      // in its box: on the jacks, wheels coming off and on (its crew's doing)
      const out = e.pitStop.box ? crews.out(e.pitStop.box.k, p) : null;
      // near the main camera or the incident monitor's live one: full detail
      // (and with the onboard monitors on, near any car: every car is a camera then)
      const mc = monitor.liveCam;
      let dist = Math.hypot(p.position.x - camera.position.x, p.position.z - camera.position.z);
      if (mc) dist = Math.min(dist, Math.hypot(p.position.x - mc.position.x, p.position.z - mc.position.z));
      for (const v of director.viewpoints ?? []) if (v !== p.position) dist = Math.min(dist, Math.hypot(p.position.x - v.x, p.position.z - v.z));
      c.setLod(dist);
      c.setFullShadow(e === watching); // the car being watched casts its real shadow
      c.update(p, dt, (out?.lift ?? 0) + marshalLift(e)); // on the jacks, or the marshals' crane
      c.group.visible = !e.cleared;
      c.setWing(p.damage, 'car', p);
      c.setDamage(p.damage, p, dt);
      c.setCompound(out?.compound ?? p.compound);
      for (let i = 0; i < 4; i++) c.setWheelVisible(i, out ? out.wheelOn[i] : true);
    }
    crane.update(race?.entries, carOf);
    safetyCar.update(race, dt, camera);
  }

  /**
   * The pit wall on the radio as the tyres wear: once when they start to go off, and again
   * at the cliff (see wearGrip in tyres.js), when it's time to box.
   */
  let tyreCalled = 0;
  function tyreCall() {
    const wear = physics.wheels.reduce((a, w) => Math.max(a, w.wear), 0);
    if (wear < 0.5) tyreCalled = 0; // a new set
    const call = wear >= 0.72 ? 2 : wear >= 0.6 ? 1 : 0;
    if (call <= tyreCalled) return;
    tyreCalled = call;
    if (!track.path.pit) return;
    timer.flash = call === 2
      ? { text: `TYRES ARE GONE · ${Math.round((1 - wear) * 100)}% LEFT · BOX, BOX`, until: timer.time + 3, warn: true }
      : { text: `TYRES GOING OFF · ${Math.round((1 - wear) * 100)}% LEFT · PIT SOON`, until: timer.time + 2.5 };
  }

  /**
   * A big warning for the worst thing a hit broke (physics.damage.events since last
   * time): parts falling off first, then the things that hurt the car most.
   */
  function damageFlash() {
    const dmg = physics.damage;
    const ev = dmg.events;
    if (!ev.length) return;
    const SIDE = ['LEFT', 'RIGHT'], CORNER = ['LEFT-FRONT', 'RIGHT-FRONT', 'LEFT-REAR', 'RIGHT-REAR'];
    const crossed = (part, level) => ev.find((e) => e.part === part && e.before < level && e.level >= level);
    const grew = (part, by) => ev.find((e) => e.part === part && e.level - e.before >= by);
    const rules = [
      () => crossed('wing', DAMAGE.wingBreak) && (dmg.broken(0) && dmg.broken(1) ? 'FRONT WING GONE' : `${SIDE[crossed('wing', DAMAGE.wingBreak).side]} FRONT WING BROKEN`),
      () => crossed('rearWing', DAMAGE.rearWingBreak) && 'REAR WING GONE',
      () => ev.find((e) => e.part === 'wheel') && `${CORNER[ev.find((e) => e.part === 'wheel').side]} WHEEL LOST`,
      () => ev.find((e) => e.part === 'puncture') && `${CORNER[ev.find((e) => e.part === 'puncture').side]} PUNCTURE · BOX, BOX`,
      () => crossed('suspension', DAMAGE.suspensionBroken) && `${CORNER[crossed('suspension', DAMAGE.suspensionBroken).side]} SUSPENSION BROKEN`,
      () => crossed('engine', 0.5) && 'ENGINE DAMAGE · LOSING POWER',
      () => crossed('tyre', 0.5) && `${CORNER[crossed('tyre', 0.5).side]} TYRE DAMAGED`,
      () => crossed('mirror', 1) && `${SIDE[crossed('mirror', 1).side]} MIRROR GONE`,
      () => crossed('floor', 0.4) && 'FLOOR DAMAGE',
      () => crossed('sidepod', 0.4) && `${SIDE[crossed('sidepod', 0.4).side]} SIDEPOD DAMAGED`,
      () => grew('suspension', 0.15) && 'SUSPENSION DAMAGE',
      () => grew('rearWing', 0.15) && 'REAR WING DAMAGE',
      () => grew('wing', 0.1) && 'FRONT WING DAMAGE',
      () => grew('engine', 0.15) && 'ENGINE DAMAGE',
    ];
    let text = null;
    for (const r of rules) if ((text = r())) break;
    ev.length = 0;
    if (text) timer.flash = { text, until: timer.time + 2.2, warn: true };
  }

  /** Point the pit stop logic and the minimap at the player's team's box on this track. */
  function syncBox() {
    if (!track || !car) return;
    pitStop.setBox(track.path.pit, teamGarage(car.team));
    hud.setBox(pitStop.box);
    boxMarker.setBox(pitStop.box, track.path.pit);
  }

  function setTeam(team) {
    if (car?.team.id === team.id) return;
    if (car) {
      scene.remove(car.group, car.debris);
      car.dispose();
    }
    car = new Car(team);
    scene.add(car.group, car.debris);
    car.update(physics ?? PARKED, 0);
    saveTeam(team.id);
    setUrlParams({ team: team.id });
    hud.setTeam(team);
    syncBox();
  }
  setTeam(loadTeam());

  // Track loads build in steps behind the shared loading screen; a newer load supersedes
  // one still in progress. While a load runs, `track` is null and the loop idles.
  const loading = new LoadingBar();
  let loadToken = 0;
  let compiling = false; // a load is compiling shaders: the render loop waits for it
  async function loadTrack(def) {
    const token = ++loadToken;
    compiling = true;
    quality?.reset(); // a new session: back to the player's settings
    loading.show(def.name);
    perf?.trackLoading();
    await nextFrame();
    setPaused(false);
    if (track) {
      scene.remove(track.group, crews.group);
      track.dispose();
      crews.dispose();
      track = null;
    }
    // wait for the menu's warm-up if it has started (done by now, or nearly). One that hasn't
    // is cancelled: started now, it competes with Track.create for the main thread and a
    // direct ?track= link comes out slower than without it (3.2 s against 2.8 s on Spa)
    const warm = (warmPromise ??= Promise.resolve());
    const skyline = await def.loadHorizon?.().then((m) => m.default, () => null);
    const built = await Track.create(def, (f, label) => loading.progress(f * 0.85, label));
    if (token !== loadToken) {
      built.dispose(); // another track was picked meanwhile
      return;
    }
    await warm; // before buildRace puts the cars in the scene: they're compiled by then
    if (token !== loadToken) {
      built.dispose();
      return;
    }
    if (showroom) {
      scene.remove(showroom);
      showroom.geometry.dispose();
      showroom.material.dispose();
      showroom = null;
      document.getElementById('menu').classList.remove('showroom');
    }
    track = built;
    setHorizon(skyline, def.id);
    crews = new PitCrews(track.path.pit);
    scene.add(track.group, crews.group);
    setSun(def);
    setAtmosphere(!!def.night);
    if (def.dusk) {
      duskDef = def;
      scene.environmentNode = null; // (the dusk environment is scene.environment, swapped by updateDusk)
      scene.backgroundNode = twilightSkyNode(sunDirU, MOON_DIR, nightU, sunsetU);
      duskEnvKey = '';
      updateDusk(0);
    }
    applyGrade(def);
    setFloodMask(track.floodMask ?? null);
    setLandMaps(track.land ?? null);
    floods.setHeads(track.floodHeads);
    physics = new CarPhysics(track.path, track.path.gridPose(0));
    applySettings();
    sound.setTrack(def);
    car.clearDebris();
    track.boards.onBreak = breakBoard;
    rig.tvCams = track.tvCams;
    rig.track = track.path;
    rig.initialised = false;
    timer.reset();
    timer.trackId = def.id;
    startLights.reset(track.startLamps, track.startCores, track.startGlows);
    timer.best = loadBest(def.id);
    hud.setTrack(track.path, def);
    syncBox();
    buildRace();
    physics.compound = startCompound();
    physics.reset(playerGrid());
    applySettings();
    // compile the new materials' shaders now, behind the loading screen, rather than in a
    // stutter on the first frames. The render loop stays paused (`compiling`) until this is
    // done: a frame drawn meanwhile would create every pipeline synchronously, one at a
    // time, ahead of these asynchronous ones, which the GPU process can build in parallel.
    // the model-file body (not with ?car=code): give it a moment to arrive, so the race starts on it and its
    // materials are compiled with the rest (src/carAsset.js; a slower load is put on later)
    await carAssetSettled(3000);
    if (token !== loadToken) return;
    loading.progress(0.86, 'Compiling shaders');
    await nextFrame();
    try {
      await withLoadingCompileBudget(async () => {
        await renderer.compileAsync(scene, camera);
        await post?.compile(); // the same materials, for the post-processing's scene target
      });
    } catch (e) {
      console.warn('shader precompile failed', e);
    }
    if (token !== loadToken) return;
    // the first frames still build what the precompile can't reach (shadow and mirror
    // passes): let them run behind the loading screen, not as a hitch on the grid
    compiling = false;
    loading.progress(0.97, 'Ready');
    for (let k = 0; k < 3; k++) await nextFrame();
    if (token !== loadToken) return;
    loading.progress(1);
    loading.hide();
    perf?.trackLoaded();
  }

  function resetCar() {
    monitor.reset();
    watch(null);
    // a different team, field size, length or difficulty needs a new field; the same one is
    // dealt afresh (styles, tyres, reactions: a new race, not the last start again)
    if ((race?.key ?? null) !== (raceOptions().opponents > 0 ? raceKey(raceOptions()) : null)) buildRace();
    else if (race) {
      race.deal();
      race.reset();
    }
    for (const e of race?.ai ?? []) e.car.clearDebris();
    physics.compound = startCompound(); // a reset fits a fresh set of it
    physics.reset(playerGrid());
    applySettings(); // reset() puts the aids back to their defaults
    const best = timer.best;
    timer.reset();
    timer.best = best;
    startLights.reset(track.startLamps, track.startCores, track.startGlows);
    pitStop.reset();
    car.clearDebris();
    // the braking boards back up (their pieces went with the cars' debris)
    track.boards.reset();
    track.furnitureMesh?.restore();
    rig.initialised = false;
  }

  // ---- team + track selector ----
  const menu = new Menu(TEAMS, TRACKS, car.team, {
    onTeam: setTeam,
    onTrack: (def) => {
      if (!track || track.def.id !== def.id) loadTrack(def);
      else resetCar();
      menu.hide();
      setUrlParams({ team: car.team.id, track: def.id });
    },
  });
  const showMenu = (trackId) => {
    setPaused(false);
    menu.show(trackId);
    setUrlParams({ track: null });
  };

  // ---- pause: Esc / P in a race (MENU on touch screens), or the window losing focus ----
  let paused = false;
  const pauseMenu = new PauseMenu({
    resume: () => setPaused(false),
    restart: () => {
      setPaused(false);
      resetCar();
    },
    settings: () => settings.toggle(true),
    quit: () => showMenu(track.def.id),
  });
  // the gear button mid-race pauses it first: closing Settings goes back to the pause menu
  settings.onOpen = () => setPaused(true);
  /** Freeze (or unfreeze) the race: no simulation, camera or sound while paused. */
  function setPaused(on) {
    if (paused === on) return;
    if (on && (!track || menu.visible || compiling)) return; // only a race in progress pauses
    paused = on;
    if (on) pauseMenu.show(pauseInfo());
    else {
      pauseMenu.hide();
      settings.toggle(false);
      acc = 0; // pick up where it left off, not with the time spent paused
    }
    sound.setPaused(on || upright.matches);
  }
  /** One line about the race so far, for the pause menu. */
  function pauseInfo() {
    const where = track.def.name;
    if (race) {
      const me = race.player;
      const lap = me.finished ? 'Finished' : me.lap === 0 ? 'Out lap' : `Lap ${Math.min(me.lap, race.laps)} of ${race.laps}`;
      return `${where} · ${lap} · P${me.position} of ${race.entries.length}`;
    }
    return `${where} · ${timer.lap === 0 ? 'Out lap' : `Lap ${timer.lap}`} · Best ${formatTime(timer.best)}`;
  }
  // switching tab or window mid-race pauses it
  addEventListener('blur', () => setPaused(true));
  document.addEventListener('visibilitychange', () => document.hidden && setPaused(true));
  // ?track=<id> skips the menu and starts that race directly (team comes from ?team=)
  const urlTrack = TRACKS.find((t) => t.id === new URLSearchParams(location.search).get('track'));
  if (urlTrack) {
    loadTrack(urlTrack);
    menu.hide();
  } else {
    // the AI cars' shaders are warmed once the menu has shown a few frames (see warmCars)
    let n = 0;
    const later = () => (++n < 20 ? requestAnimationFrame(later) : 'requestIdleCallback' in window ? requestIdleCallback(warmCars, { timeout: 2000 }) : setTimeout(warmCars, 500));
    requestAnimationFrame(later);
    // no circuit is built until one is picked: the car alone on a plain ground under the day
    // sky, the ground wide enough for the haze to melt its edge into the horizon
    showroom = new THREE.Mesh(new THREE.CircleGeometry(3000, 64), new THREE.MeshStandardNodeMaterial({ color: 0x5c6066, roughness: 0.9 }));
    showroom.rotation.x = -Math.PI / 2;
    showroom.receiveShadow = true;
    scene.add(showroom);
    setSun(null);
    setAtmosphere(false);
    sun.position.set(keyDir[0] * 100, keyDir[1] * 100, keyDir[2] * 100);
    document.getElementById('menu').classList.add('showroom');
    showMenu();
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  const FIXED = 1 / 120;
  let acc = 0;
  let last = performance.now();
  let orbit = 0;
  let closeUp = 1; // 1 = orbit tight around the car (team row), 0 = wide circuit view

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    // the real frame time goes to the quality governor (a long hitch there reads as a pause);
    // the game steps at most 0.1 s at a time
    const frame = (now - last) / 1000;
    const dt = Math.min(frame, 0.1);
    last = now;
    perf?.frame(now, !!track && !compiling && !menu.visible && !paused);
    if (compiling || upright.matches) {
      // loading behind the loading screen, or paused (phone upright): quiet for the governor
      quality?.update(frame, true);
      return;
    }
    // Settings open: Esc closes it, and the keys don't reach the menus underneath
    const inSettings = settings.open;
    if (inSettings && (input.hit('Escape') || input.hit('KeyP'))) settings.toggle(false);
    if (!track) {
      if (!inSettings) menu.handleKeys(input);
      input.endFrame();
      orbit += dt * 0.3;
      camera.position.set(Math.cos(orbit) * 9.5, 3, Math.sin(orbit) * 9.5);
      camera.lookAt(0, -3, 0); // below the car: it sits in the gap above the menu cards
      if (!menu.coversScene) renderer.render(scene, camera);
      return;
    }

    if (menu.visible) {
      monitor.hide();
      if (!inSettings) menu.handleKeys(input);
      if (freecam.active) freecam.stop();
      // slow orbit behind the menu: close on the car while picking a team, wide for circuits
      closeUp += ((menu.row === 'team' ? 1 : 0) - closeUp) * Math.min(dt * 2.5, 1);
      orbit += dt * (0.12 + closeUp * 0.18);
      const s = track.path.poseAt(0);
      const p = physics.position;
      const cx = s.x + (p.x - s.x) * closeUp, cz = s.z + (p.z - s.z) * closeUp;
      const cy = s.y + (physics.height - s.y) * closeUp;
      const r = 60 + (7 - 60) * closeUp, h = 22 + (2.2 - 22) * closeUp;
      camera.position.set(cx + Math.cos(orbit) * r, cy + h, cz + Math.sin(orbit) * r);
      camera.lookAt(cx, cy + 0.5 * closeUp, cz);
      syncCar(0);
    } else if (paused) {
      if (!inSettings) pauseMenu.handleKeys(input); // the race stays frozen; the cars hold their poses
      syncCar(0);
    } else {
      if (!inSettings && (input.hit('Escape') || input.hit('KeyP'))) setPaused(true);
      if (input.hit('KeyV')) {
        if (watching) {
          watch(null); // free cam again, from where the camera is now
          toggleFree();
        } else toggleFree();
      }
      if (input.hit('KeyC')) {
        if (freecam.active) toggleFree();
        else rig.next();
      }
      if (watching && input.hit('KeyG')) takeWheel(!driving);
      if (watching && input.hit('BracketLeft')) watchNext(-1);
      if (watching && input.hit('BracketRight')) watchNext(1);
      if (input.hit('KeyR')) {
        if (driving) watching.driver.respawn(race.entries); // the car you're driving, back on the line
        else resetCar();
      }
      COMPOUND_LIST.forEach((c, i) => input.hit(`Digit${i + 1}`) && pickCompound(c));
      if (input.hit('KeyF')) toggleWing();
      if (import.meta.env.DEV && input.hit('KeyL')) (watching ? watching.physics : physics).launch({ vy: 6, pitchRate: -1.5 }); // debug: launch the viewed car
      if (input.hit('KeyO')) settings.set('boxes', !settings.get('boxes')); // the same switch as in Settings
      if (input.hit('KeyN')) settings.set('map', MAP_MODES[(MAP_MODES.indexOf(settings.get('map')) + 1) % MAP_MODES.length]); // the minimap's view
      if (input.hit('KeyT')) settings.set('tower', TOWER_MODES[(TOWER_MODES.indexOf(settings.get('tower')) + 1) % TOWER_MODES.length]); // the timing tower's view
      if (input.hit('KeyM')) {
        if (!race) timer.flash = { text: 'DIRECTOR MODE NEEDS AI OPPONENTS', until: timer.time + 2, warn: true };
        else {
          director.toggle();
          if (director.on) {
            // the main view on a car: the one being watched, or the leader
            freecam.stop();
            if (!watching) watch(race.order[0]);
            rig.initialised = false;
            timer.flash = { text: 'DIRECTOR MODE · CLICK A MONITOR TO SWITCH CARS · C VIEWS', until: timer.time + 3 };
          } else {
            watch(null);
            timer.flash = { text: 'DIRECTOR MODE OFF', until: timer.time + 1.5 };
          }
        }
      }
      if (input.hit('KeyB') && freecam.active && !monitor.replayLast(true)) {
        timer.flash = { text: 'NO CRASH TO REPLAY YET', until: timer.time + 1.5 };
      }

      acc += dt;
      const controls = input.state;
      while (acc >= FIXED) {
        startLights.update(FIXED);
        // your car drives itself while you watch (free cam, another car, director mode)
        const own = freecam.active || watching || director.on ? autopilotStep(FIXED) : controls;
        const held = pitStop.update(physics, own, FIXED);
        physics.step(startLights.holding ? { ...held, hold: true } : held, FIXED);
        damageFlash();
        if (pitStop.released) {
          timer.flash = { text: `PIT STOP ${pitStop.lastStop.toFixed(1)} s`, until: timer.time + 2.5 };
          if (race) race.player.stops++;
        }
        if (!watching) tyreCall();
        const prevBest = timer.best;
        timer.update(physics.trackS, track.path.length, FIXED);
        if (timer.best !== prevBest && timer.best !== null) {
          saveBest(track.def.id, timer.best);
          menu.refreshBest(track.def.id);
        }
        // the AI cars, then car-to-car contact (after the timer, so a finish flash wins)
        race?.stepAI(startLights.holding, FIXED, { damage: settings.get('damage'), resets: aiResets(), safetyCar: settings.get('safetyCar'), takeover: driving ? watching : null, controls });
        // debris from crashes: flying, sliding, and in the way of every car (debris.js)
        const cars = fleet();
        stepDebris(cars, track.path, FIXED);
        // the braking boards beside the track: a car that runs into one breaks it (boards.js)
        track.boards.step(cars.map((f) => f.physics));
        wreckCheck();
        acc -= FIXED;
      }
      syncCar(dt);
      track.furnitureMesh?.setFlags(race?.flags); // the marshal panels' yellow and SC (one byte a sector, uploaded on a change)
      monitor.inGame = freecam.active || director.on;
      monitor.update(race?.entries, dt, monitor.inGame, watching ? watching.physics : physics);
      if (freecam.active) freecam.update(input, dt);
      else if (watching) rig.update(watching.physics, dt, watching.car);
      else rig.update(physics, dt, car);
    }
    if (menu.visible && watching) watch(null);
    const camMode = freecam.active ? 'free' : rig.mode;
    // the car the camera, HUD and sound follow: yours, or the one being watched
    const view = watching ?? race?.player;
    const viewed = watching ? watching.physics : physics;
    // driver view: hide the helmet the eye sits in and run the steering wheel's display
    const driverView = !menu.visible && camMode === 'driver';
    if (driverView && watching) watching.car.ensureWheel();
    (watching?.car ?? car).setDriverView(driverView, driverView && {
      car: viewed,
      dt: paused ? 0 : dt,
      // (the lap delta is your own: the timer runs for the player's car)
      info: view ? { position: view.position, cars: race.entries.length, lap: view.lap, laps: race.laps, delta: watching ? null : timer.delta }
        : { lap: timer.lap, delta: timer.delta },
    });
    // T-cam: hide the camera pod it sits on
    (watching?.car ?? car).setTcamView(!menu.visible && camMode === 'cockpit');
    if (watching) {
      car.setDriverView(false);
      car.setTcamView(false);
    }
    input.endFrame();

    // keep the shadow frustum on the car, centred SHADOW_AHEAD m ahead along its heading: the cars to catch are in front, and the chase camera
    // only 6 m behind
    const p = viewed.position;
    const py = viewed.height;
    const cx = p.x + Math.sin(viewed.yaw) * SHADOW_AHEAD, cz = p.z + Math.cos(viewed.yaw) * SHADOW_AHEAD;
    sun.position.set(cx + keyDir[0] * 100, py + keyDir[1] * 100, cz + keyDir[2] * 100);
    sun.target.position.set(cx, py, cz);
    setShadeCentre(cx, cz);
    applyWeather(paused || menu.visible ? 0 : dt);
    if (duskDef) updateDusk((import.meta.env.DEV ? window.__duskFrac : undefined) ?? raceFraction()); // (dev: window.__duskFrac pins the dusk clock for shots)
    floods.update(camera.position, track?.floodStrength);
    track?.tunnelFill?.(camera.position, sun);

    boxMarker.update(dt, pitStop, !menu.visible && !driving);
    if (shapes.on) shapes.update(race ? race.entries.map((e) => e.physics) : [physics]);
    const label = watching ? `${camMode} · ${watching.racer.surname}${driving ? ' · YOU' : ''}` : camMode;
    hud.update(viewed, timer, label, driving ? watching.pitStop : watching ? null : pitStop, paused ? 0 : dt);
    hud.updateRace(now / 1000);
    hud.updateFlag(race, driving ? watching : watching ? null : race?.player);
    sound.update(viewed, { camera, mode: camMode, racing: !menu.visible && !paused });
    if (import.meta.env.DEV) {
      window.__game = { quality, shapes, rig, freecam, monitor, race, physics, timer, startLights, track, pitStop, crews, loadTrack, TRACKS, menu, car, setTeam, TEAMS, scene, sun, floods, renderer, sound, camera, post, spray, weather };
      // automated screenshots can pin the camera: window.__fixedCam = { x, y, z, tx, ty, tz[, fov] }
      const fc = window.__fixedCam;
      if (fc) {
        camera.position.set(fc.x, fc.y, fc.z);
        camera.lookAt(fc.tx, fc.ty, fc.tz);
        if (fc.fov && camera.fov !== fc.fov) {
          camera.fov = fc.fov;
          camera.updateProjectionMatrix();
        }
      }
    }
    spray?.update(race ? race.entries.map((e) => e.physics) : [physics], camera.position, weather.wet); // (after any pinned camera)
    // the incident monitor's and director mode's pictures first (reusing last frame's shadow
    // map), then the view
    if (menu.visible && director.on) director.toggle(false);
    director.update(race, now / 1000, watching ?? race?.player, freecam.active ? 'free cam' : rig.mode);
    frameNo++;
    previewDt = monitor.shown || director.on ? previewDt + (paused || menu.visible ? 0 : dt) : 0;
    if ((monitor.shown || director.on) && ++previewTurn >= previewEvery) {
      previewTurn = 0;
      sun.shadow.autoUpdate = false;
      monitor.render(renderer, scene, race ? race.entries.map(carOf) : [car], previewDt);
      director.render(renderer, scene, carOf);
      sun.shadow.autoUpdate = true;
      previewDt = 0;
    } else {
      // a frame without a redraw (half rate) still lines the pictures up with the camera
      if (monitor.shown) monitor.fit();
      director.fit();
    }
    quality?.update(frame, paused || menu.visible || document.hidden);
    if (menu.coversScene) return; // the circuit-select screen covers the view: draw nothing behind it
    if (post) post.render();
    else renderer.render(scene, camera);
    // mirrors show up next frame; skip them when the view is too far away to see them.
    // The shadow map was just drawn for this frame, so reuse it instead of redrawing per mirror.
    if (!MOBILE && mirrorsOn && frameNo % mirrorEvery === 0 && camera.position.distanceTo(car.group.position) < 40) {
      sun.shadow.autoUpdate = false;
      car.renderMirrors(renderer, scene);
      sun.shadow.autoUpdate = true;
    }
  });
}

/** A circuit's outline from its card data (src/tracks/cards.js), with the start line in red. */
function outlineSvg(c) {
  return `<svg preserveAspectRatio="xMidYMid meet" viewBox="${c?.viewBox ?? '0 0 1 1'}" aria-hidden="true">
    <path d="${c?.d ?? ''}" fill="none" stroke="currentColor" stroke-width="${c?.stroke ?? 1}" stroke-linejoin="round"/>
    ${c ? `<circle cx="${c.start[0]}" cy="${c.start[1]}" r="${c.stroke * 1.1}" fill="#e10600"/>` : ''}
  </svg>`;
}

/** A circuit's picture for the circuit-select screen: public/previews/<id>.jpg, made by scripts/track-previews.mjs. */
const previewUrl = (id) => `${import.meta.env?.BASE_URL ?? '/'}previews/${id}.jpg`;

/** The corner names worth showing (not just "Turn 4" or "T4"). */
const namedCorners = (def) => (def.corners ?? []).map((c) => c.name).filter((n) => !/^(turn\s*|t)\d+$/i.test(n.trim()));

/**
 * The circuit step's strip of cards along the bottom of the screen, and the focused circuit's
 * picture and details above it. The strip scrolls sideways (swipe, trackpad, a mouse drag) and
 * snaps a card to the middle, which becomes the focused one; a mouse wheel steps a card at a
 * time. The pictures load lazily: the focused circuit's and its neighbours'.
 */
class TrackCarousel {
  constructor(menu, row) {
    this.menu = menu;
    this.row = row;
    this.step = document.getElementById('step-track');
    this.layers = [...this.step.querySelectorAll('.tsel-layer')];
    this.front = 0;
    this.shownId = null;
    this.images = new Map(); // id -> { img, ready: Promise<boolean> }
    this.auto = false; // a scroll this class started is running: don't pick cards from it
    this.dragging = false;
    this.dragged = false;
    const $ = (id) => document.getElementById(id);
    this.info = { index: $('tsel-index'), country: $('tsel-country'), name: $('tsel-name'), stats: $('tsel-stats'), corners: $('tsel-corners') };
    $('tsel-total').textContent = String(menu.tracks.length).padStart(2, '0');

    // a sideways swipe or trackpad scroll moves the strip itself; the card that settles in the middle is picked
    row.addEventListener('scroll', () => {
      clearTimeout(this.settle);
      if (this.step.hidden || this.menu.el.hidden) return; // (hiding the strip resets its scroll: not a pick)
      this.settle = setTimeout(() => {
        this.auto = false;
        if (!this.dragging && !this.step.hidden && !this.menu.el.hidden) this.pickNearest();
      }, 150);
      if (!this.auto && !this.dragging) this.pickNearest();
    }, { passive: true });
    row.addEventListener('touchstart', () => { this.auto = false; }, { passive: true });

    // a mouse wheel (up and down) steps through the cards, wherever the pointer is on this step
    let acc = 0, last = 0;
    this.step.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // sideways: the strip scrolls natively
      e.preventDefault();
      acc += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1);
      const now = performance.now();
      if (Math.abs(acc) < 50 || now - last < 80) return; // (a trackpad's flood of small deltas: about a card per flick)
      this.stepBy(Math.sign(acc));
      acc = 0;
      last = now;
    }, { passive: false });

    // a mouse drag along the strip scrolls it, like a swipe (touch scrolls natively)
    row.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      const x0 = e.clientX, left0 = row.scrollLeft;
      const move = (ev) => {
        if (!this.dragging && Math.abs(ev.clientX - x0) < 6) return;
        if (!this.dragging) {
          this.dragging = true;
          this.auto = false;
          row.classList.add('dragging'); // (no snapping while it follows the mouse)
        }
        row.scrollLeft = left0 - (ev.clientX - x0);
        this.pickNearest();
      };
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        if (!this.dragging) return;
        this.dragging = false;
        row.classList.remove('dragging');
        this.dragged = true; // the click that ends the drag isn't a pick
        setTimeout(() => { this.dragged = false; }, 0);
        this.menu.focus('track', this.nearest());
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    });
    this.step.querySelector('.tsel-arrow.prev').addEventListener('click', (e) => e.detail && this.stepBy(-1));
    this.step.querySelector('.tsel-arrow.next').addEventListener('click', (e) => e.detail && this.stepBy(1));
    addEventListener('resize', () => !this.step.hidden && this.centre(this.menu.index.track, true));
  }

  /** One card along, stopping at the ends. */
  stepBy(dir) {
    const n = this.menu.tracks.length;
    this.menu.focus('track', Math.max(0, Math.min(n - 1, this.menu.index.track + dir)));
  }

  /** The card nearest the middle of the strip. */
  nearest() {
    const mid = this.row.scrollLeft + this.row.clientWidth / 2;
    let best = 0, bestD = Infinity;
    this.menu.trackCards.forEach((c, k) => {
      const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid);
      if (d < bestD) [best, bestD] = [k, d];
    });
    return best;
  }

  pickNearest() {
    const k = this.nearest();
    if (k !== this.menu.index.track) this.menu.focus('track', k, { scroll: false });
  }

  /** Scroll card i to the middle of the strip. */
  centre(i, instant = false) {
    const c = this.menu.trackCards[i];
    const left = Math.max(0, Math.min(this.row.scrollWidth - this.row.clientWidth, c.offsetLeft + c.offsetWidth / 2 - this.row.clientWidth / 2));
    if (Math.abs(this.row.scrollLeft - left) < 1) return;
    this.auto = true;
    this.row.scrollTo({ left, behavior: instant ? 'instant' : 'smooth' });
  }

  /** Circuit i's details over the picture, and (once the strip pauses on it) its picture. */
  show(i) {
    const def = this.menu.tracks[i], c = CARDS[def.id];
    const { info } = this;
    info.index.textContent = String(i + 1).padStart(2, '0');
    this.step.querySelector('.tsel-arrow.prev').disabled = i === 0;
    this.step.querySelector('.tsel-arrow.next').disabled = i === this.menu.tracks.length - 1;
    info.country.innerHTML = `${def.country || 'Test track'}${def.night ? ' <span class="night-tag">Night race</span>' : ''}`;
    info.name.textContent = def.name;
    const stat = (label, value, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${value}</dd></div>`;
    info.stats.innerHTML = (c ? stat('Lap', `${c.km}<small> km</small>`) : '')
      + (c?.elevation ? stat('Elevation change', `${c.elevation}<small> m</small>`) : '')
      + stat('Best lap', formatTime(loadBest(def.id)), 'best');
    const corners = namedCorners(def);
    info.corners.textContent = corners.length ? `${corners.slice(0, 4).join(' · ')}${corners.length > 4 ? ` · +${corners.length - 4} more` : ''}` : '';
    info.corners.hidden = !corners.length;
    clearTimeout(this.bgTimer);
    // (flicking through: wait for the strip to stop on a card before fetching its picture)
    this.bgTimer = setTimeout(() => this.background(i), this.shownId ? 120 : 0);
  }

  /** Crossfade to circuit i's picture, or its outline on a dark gradient when it has none. */
  background(i) {
    const { id } = this.menu.tracks[i];
    if (id === this.shownId) return;
    this.shownId = id;
    for (const k of [i - 1, i + 1]) if (this.menu.tracks[k]) this.load(this.menu.tracks[k].id); // the neighbours, for the next step
    this.load(id).then((ok) => {
      if (this.shownId !== id) return; // moved on meanwhile
      const next = this.layers[this.front ^ 1];
      next.classList.toggle('fallback', !ok);
      next.style.backgroundImage = ok ? `url("${previewUrl(id)}")` : '';
      next.innerHTML = ok ? '' : outlineSvg(CARDS[id]);
      next.classList.remove('shown');
      void next.offsetWidth; // restart its slow zoom
      next.classList.add('shown');
      this.layers[this.front].classList.remove('shown');
      this.front ^= 1;
    });
  }

  load(id) {
    let e = this.images.get(id);
    if (!e) {
      const img = new Image();
      img.decoding = 'async';
      e = { img, ready: new Promise((res) => { img.onload = () => res(true); img.onerror = () => res(false); }) };
      img.src = previewUrl(id);
      this.images.set(id, e);
    }
    return e.ready;
  }
}

/** Full-screen two-step menu: pick a car (team), Next, then pick a circuit and GO. */
class Menu {
  constructor(teams, tracks, team, { onTeam, onTrack }) {
    this.teams = teams;
    this.tracks = tracks;
    this.onTeam = onTeam;
    this.onTrack = onTrack;
    this.el = document.getElementById('menu');
    this.rows = {
      team: document.getElementById('menu-teams'),
      track: document.getElementById('menu-tracks'),
    };
    this.row = 'team';
    this.index = { team: 0, track: 0 };

    this.teamCards = teams.map((t, i) => {
      const card = document.createElement('button');
      card.className = 'team-card';
      // card highlight uses the team's most legible colour on a dark background
      card.style.setProperty('--c1', t.id === 'redbull' ? t.ui.secondary : t.ui.primary);
      card.style.setProperty('--c3', t.ui.accent);
      card.innerHTML = `
        <div class="team-name track-name">${t.name}</div>
        <div class="track-meta">${t.car} · #${t.number}</div>
        <div class="team-swatches">${[t.ui.primary, t.ui.secondary, t.ui.accent]
          .map((c) => `<i style="background:${c}"></i>`).join('')}</div>`;
      card.prepend(teamLogoCanvas(t));
      card.addEventListener('click', () => this.pickTeam(i));
      // mouse only: iOS fires hover events on a tap, and a change there can swallow the tap
      card.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && this.focus('team', i));
      this.rows.team.appendChild(card);
      return card;
    });

    this.trackCards = tracks.map((def, i) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'track-card';
      const c = CARDS[def.id]; // src/tracks/cards.js: `pnpm cards` after adding a track
      card.setAttribute('aria-label', `${def.name}, ${def.country || 'test track'}${c ? `, ${c.km} km` : ''}${def.night ? ', night race' : ''}`);
      card.innerHTML = `
        <span class="track-no">${String(i + 1).padStart(2, '0')}</span>
        ${outlineSvg(c)}
        <div class="track-name">${def.name}${def.night ? ' <span class="night-tag">Night</span>' : ''}</div>
        <div class="track-meta">${def.country || 'Test track'}${c ? ` · ${c.km} km` : ''}</div>
        <div class="track-best">Best <span>${formatTime(loadBest(def.id))}</span></div>`;
      // a tap or click picks it (centring it); a second one on the picked card, or a double-click, races
      // whether it was the picked card when pressed: a press on a card at the strip's edge can
      // scroll it to the middle, and so pick it, before the click arrives
      let wasPicked = false;
      card.addEventListener('pointerdown', () => { wasPicked = this.index.track === i && this.row === 'track'; });
      card.addEventListener('click', (e) => {
        // (Enter or Space on a card that has the keyboard focus: handleKeys answers those)
        if (e.detail === 0 || this.carousel.dragged) return; // the end of a drag along the strip isn't a click either
        if (wasPicked) this.go();
        else this.focus('track', i);
        wasPicked = false;
      });
      // Tab onto a card: it becomes the picked one (a mouse click's focus waits for the click)
      card.addEventListener('focus', () => card.matches(':focus-visible') && this.focus('track', i));
      this.rows.track.appendChild(card);
      return card;
    });
    this.carousel = new TrackCarousel(this, this.rows.track);

    this.steps = {
      team: document.getElementById('step-team'),
      track: document.getElementById('step-track'),
    };
    document.getElementById('btn-next').addEventListener('click', () => this.setStep('track'));
    document.getElementById('btn-back').addEventListener('click', () => this.setStep('team'));
    document.getElementById('btn-go').addEventListener('click', () => this.go());

    this.selectedTeam = Math.max(0, teams.findIndex((t) => t.id === team.id));
    this.focus('track', 0);
    this.focus('team', this.selectedTeam);
    this.markTeam();
    this.setStep('team');
  }

  /** Show one step of the menu: 'team' (pick a car) or 'track' (pick a circuit, then GO). */
  setStep(step) {
    document.activeElement?.blur?.(); // so Enter/Space don't also re-click the button that was just pressed
    for (const [name, el] of Object.entries(this.steps)) el.hidden = name !== step;
    this.el.classList.toggle('on-track-step', step === 'track');
    this.focus(step, step === 'team' ? this.selectedTeam : this.index.track, { instant: true });
    this.el.scrollTop = 0;
  }

  go() {
    this.onTrack(this.tracks[this.index.track]);
  }

  get visible() {
    return !this.el.hidden;
  }

  /** The circuit step hides the 3D view completely (its own pictures fill the screen): nothing to draw. */
  get coversScene() {
    return this.visible && !this.steps.track.hidden;
  }

  cardsOf(row) {
    return row === 'team' ? this.teamCards : this.trackCards;
  }

  show(currentId) {
    const i = this.tracks.findIndex((t) => t.id === currentId);
    if (i >= 0) this.focus('track', i);
    this.setStep('team');
    this.el.hidden = false;
    document.getElementById('hud').classList.add('menu-open');
  }

  hide() {
    this.el.hidden = true;
    document.getElementById('hud').classList.remove('menu-open');
  }

  /** Highlight card i of a row ('team' or 'track'); on the circuits, centre it and show its picture. */
  focus(row, i, { instant = false, scroll = true } = {}) {
    this.row = row;
    const cards = this.cardsOf(row);
    this.index[row] = (i + cards.length) % cards.length;
    cards.forEach((c, k) => c.classList.toggle('focused', k === this.index[row]));
    for (const [name, el] of Object.entries(this.rows)) el.classList.toggle('active', name === row);
    if (row !== 'track') return;
    this.trackCards.forEach((c, k) => c.setAttribute('aria-current', k === this.index.track ? 'true' : 'false'));
    if (this.steps?.track.hidden === false) {
      if (scroll) this.carousel.centre(this.index.track, instant);
      this.carousel.show(this.index.track);
    }
  }

  pickTeam(i) {
    this.selectedTeam = (i + this.teams.length) % this.teams.length;
    this.focus('team', this.selectedTeam);
    this.markTeam();
    // build the car after the highlight has painted, so the tap answers straight away
    nextFrame().then(() => this.onTeam(this.teams[this.selectedTeam]));
  }

  markTeam() {
    this.teamCards.forEach((c, k) => c.classList.toggle('selected', k === this.selectedTeam));
  }

  refreshBest(id) {
    const i = this.tracks.findIndex((t) => t.id === id);
    if (i >= 0) this.trackCards[i].querySelector('.track-best span').textContent = formatTime(loadBest(id));
    if (i === this.index.track && !this.steps.track.hidden) this.carousel.show(i);
  }

  handleKeys(input) {
    const onTeams = this.row === 'team';
    if (!onTeams && (input.hit('Backspace') || input.hit('Escape'))) {
      this.setStep('team');
      return;
    }
    const step = (input.hit('ArrowRight') || input.hit('KeyD') || input.hit('ArrowDown') || input.hit('KeyS') ? 1 : 0)
      - (input.hit('ArrowLeft') || input.hit('KeyA') || input.hit('ArrowUp') || input.hit('KeyW') ? 1 : 0);
    if (step) {
      if (onTeams) this.pickTeam(this.index.team + step);
      else this.focus('track', this.index.track + step);
    }
    const n = this.cardsOf(this.row).length;
    if (!onTeams && input.hit('Home')) this.focus('track', 0);
    if (!onTeams && input.hit('End')) this.focus('track', n - 1);
    for (let k = 0; k < n && k < 9; k++) {
      if (!input.hit(`Digit${k + 1}`)) continue;
      if (onTeams) this.pickTeam(k);
      else this.focus('track', k);
    }
    if (input.hit('Enter') || input.hit('Space')) {
      if (onTeams) this.setStep('track'); // car confirmed: move on to circuits
      else this.go();
    }
  }
}

start().catch((err) => {
  console.error(err);
  document.getElementById('error').textContent = `Failed to start: ${err.message}`;
});
