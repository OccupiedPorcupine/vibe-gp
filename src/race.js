// Lap timing based on distance along the track centreline.
import { bloomBoost } from './materials.js';
import { SectorBoard, SectorClock, sectorBounds } from './sectors.js';

export class LapTimer {
  constructor() {
    this.board = new SectorBoard(); // sector bests: this car's own, or the session's (shared with the AI: see attach)
    this.shared = false;
    this.trackId = null;
    this.reset();
  }

  /** Time against the other cars' sector bests (a race's board), or alone (null). */
  attach(board) {
    this.shared = !!board;
    this.board = board ?? new SectorBoard();
    this.sec = null;
  }

  reset() {
    this.sec = null; // the sector clock, made on the first update (it needs the lap length)
    this.progress = null; // cumulative metres from the line, for the sector clock
    this.prevS = null;
    if (!this.shared) this.board.reset();
    this.lap = 0; // 0 = out-lap, not yet crossed the line
    this.lapStart = 0;
    this.time = 0;
    this.last = null;
    this.best = null;
    this.halfway = false;
    this.prevF = null;
    this.ahead = false; // started up the road from the line (a grid ahead of it, TrackPath.gridAt): the first crossing ends a part lap
    this.flash = null; // { text, until }
  }

  /** s = distance along the lap (m), length = lap length (m). Line is at s = 0. */
  update(s, length, dt) {
    this.time += dt;
    this.sectors(s, length);
    const f = s / length;
    if (this.prevF !== null) {
      // halfway checkpoint stops lap cheating by reversing over the line
      if (f > 0.4 && f < 0.6) this.halfway = true;
      const crossedForward = this.prevF > 0.9 && f < 0.1;
      const crossedBackward = this.prevF < 0.1 && f > 0.9;
      if (crossedForward) this.crossLine();
      if (crossedBackward) this.halfway = false;
    } else this.ahead = f > 0 && f < 0.5;
    this.prevF = f;
  }

  /** Feed the sector clock: the car's distance from the line, counted on from where it started. */
  sectors(s, length) {
    if (!this.sec || this.sec.L !== length) {
      this.sec = new SectorClock(this.board, length, sectorBounds(this.trackId, length), { profile: true });
      this.progress = null;
    }
    if (this.progress === null) this.progress = s > length / 2 ? s - length : s;
    else {
      let d = s - this.prevS;
      if (d > length / 2) d -= length;
      if (d <= -length / 2) d += length;
      this.progress += d;
    }
    this.prevS = s;
    this.sec.feed(this.progress, this.time);
  }

  /** Time gained (-) or lost (+) against the session's best lap at this point, or null. */
  get delta() {
    return this.sec && this.progress !== null ? this.sec.delta(this.progress, this.time) : null;
  }

  crossLine() {
    if (this.lap === 0) {
      // the out lap (or, from a grid up the road from the line, the part lap from it) isn't timed
      this.lap = 1;
      this.lapStart = this.time;
      this.halfway = false;
      if (!this.ahead) this.flash = { text: 'GO!', until: this.time + 1.5 };
      return;
    }
    if (!this.halfway) return;
    const lapTime = this.time - this.lapStart;
    this.last = lapTime;
    const isBest = this.best === null || lapTime < this.best;
    if (isBest) this.best = lapTime;
    this.flash = { text: `${isBest ? 'BEST LAP ' : 'LAP '}${formatTime(lapTime)}`, until: this.time + 3, best: isBest };
    this.lap++;
    this.lapStart = this.time;
    this.halfway = false;
  }

  get current() {
    return this.lap === 0 ? null : this.time - this.lapStart;
  }
}

const RED_STEP = 0.6; // s between each red coming on
const GREEN_AT = 3.6; // s after the reset: all five turn green and the car is let go
const GREEN_FOR = 3; // s the green stays on before the gantry goes dark
const RED = 0xff1a1a, GREEN = 0x00ff30;

/** The start sequence on the gantry lamps (materials from Track); holds the car until green. */
export class StartLights {
  reset(lamps, cores = [], glows = []) {
    this.lamps = lamps;
    this.cores = cores;
    this.glows = glows;
    this.time = 0;
    this.paint();
  }

  get holding() {
    return this.time < GREEN_AT;
  }

  /** How far the sequence has got: the number of reds lit, then 6 once it is green. */
  get step() {
    return this.holding ? Math.floor(this.time / RED_STEP) : 6;
  }

  update(dt) {
    const before = this.step;
    this.time += dt;
    this.paint();
    if (this.step !== before) this.onStep?.(!this.holding);
  }

  paint() {
    const reds = this.holding ? this.step : 0;
    const green = !this.holding && this.time < GREEN_AT + GREEN_FOR;
    this.lamps.forEach((lamp, i) => {
      // the lamps run right to left from the driver's seat: fill from the driver's left
      const lit = green || i >= 5 - reds, hex = green ? GREEN : RED;
      lamp.emissive.setHex(lit ? hex : 0x000000);
      // the face keeps its deep colour (ACES turns a red brighter than 1.5 salmon); under the bloom pass a small hot core in it, well over
      // the bloom's 1.45 threshold, carries the glow. Without the pass the face is held down (any brighter and the tone mapping bleaches it)
      lamp.emissiveIntensity = bloomBoost.value ? 0.9 : green ? 0.7 : 0.5;
      const core = this.cores[i];
      if (core) {
        core.emissive.setHex(lit ? (green ? GREEN : 0xff0000) : 0x000000);
        core.emissiveIntensity = bloomBoost.value ? 4 : 0;
      }
      const air = this.glows[i];
      if (air) {
        air.tint.value.setHex(green ? GREEN : 0xff0000); // the glow in the air around the lamp (src/beams.js)
        air.level.value = lit ? 1 : 0;
      }
    });
  }
}

export function formatTime(t) {
  if (t === null || t === undefined) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
