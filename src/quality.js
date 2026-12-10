// Graphics quality.
//  - MOBILE: the light profile (no crowd, sparser trackside objects, no live mirrors, smaller
//    shadows and decal textures). Touch devices get it, and so does Settings > Graphics: Low.
//  - TOUCH: a touch device (fewer AI cars by default).
//  - QualityGovernor: with Graphics on Auto or Low, steps down a ladder of cheaper settings
//    (resolution, mirrors, shadow map, monitors, detail distances) while frames stutter, so a
//    weaker device keeps the game smooth. It never steps back up within a session.
// ?quality=mobile or ?quality=full overrides the profile, to compare the two on one device.
const forced = new URLSearchParams(location.search).get('quality');
let saved = null;
try {
  saved = JSON.parse(localStorage.getItem('vibegp.settings') || '{}').graphics ?? null;
} catch {
  /* storage unavailable: auto */
}
export const TOUCH = matchMedia('(pointer: coarse)').matches;
/** 'auto' | 'high' | 'low' (Settings > Graphics; read once, changing it reloads the game). */
export const GRAPHICS = forced === 'mobile' ? 'low' : forced === 'full' ? 'high' : ['auto', 'high', 'low'].includes(saved) ? saved : 'auto';
export const MOBILE = forced ? forced === 'mobile' : GRAPHICS === 'low' || (GRAPHICS === 'auto' && TOUCH);
/**
 * Anisotropic filtering for textures on the ground. From the driver's eye (~1 m up) the
 * ground ahead is seen at a grazing angle, where plain mipmapping blurs it to mush past a
 * few tens of metres. Both backends clamp this to what the GPU supports.
 */
export const ANISOTROPY = MOBILE ? 4 : 16;

// The quality governor (Graphics on Auto or Low; High turns it off). Once a second it judges
// the frames drawn that second by their 90th percentile, which a mean hides: one frame in ten
// missing vsync is the stutter players see. Three slow seconds in a row take one step down
// a ladder of rungs (main.js), each a setting that needs no shader recompiled. It never steps
// back up within a session (a phone that throttles as it heats would see-saw); loading a
// track starts again from the player's settings.
//
// A frame is judged against the display's own frame interval, not a fixed 60 Hz one: with
// frames capped at 30 fps (a 30 Hz screen, Chrome's battery saver, iOS Low Power Mode) every
// frame takes 33 ms however light the scene, and judged against 60 Hz every second would be
// slow and every rung taken. The interval is read off the warm-up's frames: the median of
// the fastest quarter (the frames that made the next vsync), snapped to a common refresh
// rate. A device steady at 30 fps on a 60 Hz screen reads the same as a 30 fps cap and is
// left alone too: it's steady, and the governor is there for stutter.
const BUDGET = 1000 / 60; // ms a frame at 60 Hz: the strictest budget (a 120 Hz screen isn't pushed to 120 fps)
const SLOW = 1.3; // a second whose 90th percentile frame is slower than this many intervals is slow
const RATES = [30, 48, 50, 60, 72, 90, 120, 144]; // Hz a measured interval is snapped to
const SNAP = 0.1; // within this share of a rate's interval; anything else is judged at 60 Hz
const MIN_SAMPLES = 60; // warm-up frames needed to trust the measured interval
const SLOW_SECONDS = 3; // slow seconds in a row before a step
const WARMUP = 20; // s on track before the first judgement (shaders and textures still coming in)
const AFTER_STEP = 5; // s after a step before judging again
const AFTER_QUIET = 3; // s after a pause, a menu, a hidden tab or loading
const HITCH = 0.5; // s: a frame this long is a pause (a tab switched back to, a debugger), not a slow frame
const NOTE_EVERY = 60; // s: the HUD says so at most this often

/**
 * The display's frame interval (ms) from frame times (ms): the median of the fastest quarter,
 * snapped to the nearest common refresh rate. Null if too few frames or no rate is close (a
 * device that renders slower than its screen without vsync): then 60 Hz, as before.
 */
export function frameInterval(ms) {
  if (ms.length < MIN_SAMPLES) return null;
  const sorted = [...ms].sort((a, b) => a - b);
  const fast = sorted[Math.floor(sorted.length / 8)]; // the median of the fastest quarter
  let best = null;
  for (const hz of RATES) {
    const iv = 1000 / hz;
    if (Math.abs(fast - iv) <= SNAP * iv && (best === null || Math.abs(fast - iv) < Math.abs(fast - best))) best = iv;
  }
  return best;
}

/**
 * rungs: [{ name, apply(), undo(), available?() }], cheapest visible change first. A rung
 * that isn't available (already off in this profile) is passed over. onStep(rung, note):
 * a step was taken; note: the HUD may say so (at most once a minute).
 */
export class QualityGovernor {
  constructor(rungs, { onStep } = {}) {
    this.rungs = rungs;
    this.onStep = onStep;
    this.applied = [];
    this.lastNote = -Infinity;
    this.time = 0;
    this.reset();
  }

  /** A new session (a track loaded): back to the player's settings, and warm up again. */
  reset() {
    for (const r of this.applied.reverse()) r.undo();
    this.applied = [];
    this.next = 0; // the next rung to try
    this.wait = WARMUP;
    this.frames = [];
    this.clock = 0;
    this.slow = 0;
    this.p90 = null; // ms, the last second judged
    this.samples = []; // the warm-up's frame times (ms), for the display's frame interval
    this.interval = null; // ms, measured at the end of the warm-up (null: not yet, or 60 Hz)
    this.measured = false;
  }

  /** ms: the frame budget a second is judged against (never stricter than 60 Hz). */
  get budget() {
    return Math.max(BUDGET, this.interval ?? BUDGET);
  }

  /**
   * Once a frame with its real duration (s, before main.js clamps it: a long hitch is a pause);
   * quiet: paused, in a menu, loading, the phone upright or the tab hidden.
   */
  update(dt, quiet = false) {
    if (quiet || !(dt > 0) || dt > HITCH) {
      // nothing to judge, and the first frames back are no guide either; slow seconds from
      // before the pause don't count toward a step after it
      this.wait = Math.max(this.wait, AFTER_QUIET);
      this.frames.length = 0;
      this.clock = 0;
      this.slow = 0;
      return;
    }
    this.time += dt;
    if (this.wait > 0) {
      this.wait -= dt;
      if (!this.measured) this.samples.push(dt * 1000);
      return;
    }
    if (!this.measured) {
      // the warm-up is over: read the display's frame interval off its frames
      this.interval = frameInterval(this.samples);
      this.measured = true;
      this.samples = [];
    }
    this.frames.push(dt * 1000);
    if ((this.clock += dt) < 1) return;
    this.clock = 0;
    const sorted = this.frames.sort((a, b) => a - b);
    this.p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
    this.frames.length = 0;
    this.slow = this.p90 > SLOW * this.budget ? this.slow + 1 : 0;
    if (this.slow >= SLOW_SECONDS) this.step();
  }

  /** One rung down (the next one this profile hasn't already got). */
  step() {
    this.slow = 0;
    this.wait = AFTER_STEP;
    while (this.next < this.rungs.length) {
      const r = this.rungs[this.next++];
      if (r.available && !r.available()) continue;
      r.apply();
      this.applied.push(r);
      const note = this.time - this.lastNote >= NOTE_EVERY;
      if (note) this.lastNote = this.time;
      this.onStep?.(r, note);
      return true;
    }
    return false; // already at the bottom
  }

  /**
   * For the perf overlay: the rungs taken this session (names), the last judged p90, and the
   * display rate measured (Hz; null until the warm-up is over or if none was clear).
   */
  get status() {
    const hz = this.interval ? Math.round(1000 / this.interval) : null;
    return { level: this.applied.length, rungs: this.applied.map((r) => r.name), p90: this.p90, hz, bottom: this.next >= this.rungs.length };
  }
}
