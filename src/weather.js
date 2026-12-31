// Changing conditions (?rain=auto, #139): the rain comes and goes on a fixed, seeded schedule.
//  - A pure state machine (no three.js, no physics): `rain` (how hard it falls, 0..1), `wet` (how wet the ground is: it
//    soaks up fast and dries slowly) and `sky` (how overcast and dim the day is: it follows over ~30 s). main.js reads these
//    once a frame and drives the visual uniforms (src/materials.js `wetness`/`rainI`, the light, haze, cloud and the grade).
//    Nothing in the physics or the AI reads them, so the digests don't move.
//  - The schedule is a loop of keyframes [seconds, level]: dry, a drizzle, heavy rain, easing off, dry again. Its timings are
//    stretched by a seeded factor per segment (?wseed=N, default 1), so a seed repeats exactly; `time` runs with the race
//    (not while paused).
//  - Dev hook (window.__game.weather): set(0..1) holds the weather at that level at once (rain, wet and sky all snap to it,
//    for shots); set(null) goes back to the schedule. Level 1 is exactly what ?rain=1 draws. ?wlevel=0..1 does the same from load.
import { RAIN, RAIN_AUTO } from './materials.js';

const KEYS = [[0, 0], [45, 0], [80, 0.35], [140, 0.35], [175, 1], [265, 1], [305, 0.15], [365, 0], [420, 0]];
const WET_UP = 1 / 25, WET_DOWN = 1 / 80, SKY_UP = 1 / 30, SKY_DOWN = 1 / 45; // per second

function rng(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const toward = (v, target, up, down, dt) => (target > v ? Math.min(target, v + up * dt) : Math.max(target, v - down * dt));

export class Weather {
  constructor(auto = RAIN_AUTO, seed = +(new URLSearchParams(location.search).get('wseed') ?? 1) || 1) {
    this.auto = auto;
    this.time = 0;
    // (no ?rain: everything 0, the dry game; ?rain=1: heavy all race)
    this.rain = auto ? 0 : RAIN ? 1 : 0; this.wet = this.rain; this.sky = this.rain;
    this.forced = null;
    const r = rng(seed), keys = [];
    let t = 0;
    for (let i = 0; i < KEYS.length; i++) {
      if (i) t += (KEYS[i][0] - KEYS[i - 1][0]) * (0.75 + 0.5 * r());
      keys.push([t, KEYS[i][1]]);
    }
    this.keys = keys;
    this.length = t;
    const hold = new URLSearchParams(location.search).get('wlevel'); // ?wlevel=0..1 holds the weather there from the start (shots, benches)
    if (auto && hold != null && Number.isFinite(+hold)) this.set(+hold);
  }

  /** The scheduled level (0..1) at `time` seconds. */
  levelAt(time) {
    const k = this.keys, x = time % this.length;
    let i = 1;
    while (i < k.length - 1 && k[i][0] < x) i++;
    const [t0, a] = k[i - 1], [t1, b] = k[i];
    const u = t1 > t0 ? Math.min(1, Math.max(0, (x - t0) / (t1 - t0))) : 1;
    return a + (b - a) * (u * u * (3 - 2 * u));
  }

  set(v) {
    this.forced = v == null ? null : Math.min(1, Math.max(0, v));
    if (this.forced != null) { this.rain = this.wet = this.sky = this.forced; }
  }

  update(dt) {
    if (!this.auto) return; // ?rain=1: always heavy
    if (this.forced != null) return;
    this.time += dt;
    this.rain = this.levelAt(this.time);
    // a drizzle already wets the road through; the ground dries slowly
    this.wet = toward(this.wet, Math.min(1, this.rain * 2.2), WET_UP, WET_DOWN, dt);
    this.sky = toward(this.sky, Math.max(this.rain, this.wet * 0.7), SKY_UP, SKY_DOWN, dt);
  }
}
