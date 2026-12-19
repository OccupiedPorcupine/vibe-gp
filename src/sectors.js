// Sector timing: three timed sectors per lap, S1/S2/S3, the last ending at the start line.
// Not the marshal sectors of src/flags.js (yellow-flag zones about 200 m long).
//
// A SectorClock is fed one car's cumulative progress (metres from the start line, negative
// on the grid) and the time each step. It times the moment the car first reaches each
// boundary (interpolated inside the step), so a sector is the difference of two crossing
// times and the three of a lap add up to its lap time exactly. A SectorBoard, shared by every
// car of a session, tells whether a sector time is the best of all cars (purple), the car's
// own best (green) or slower (yellow).
import { SECTORS } from './tracks/sectors.js';

/** Sector ends in lap metres, [S1 end, S2 end]. */
export function sectorBounds(id, L) {
  const f = SECTORS[id] ?? [1 / 3, 2 / 3];
  return [f[0] * L, f[1] * L];
}

const JUMP_SPEED = 120; // m/s: a step covering more than this (plus 10 m) over its time is a reset or teleport, not driving
const PROFILE = 20; // m between the samples of a lap's time profile (the running delta)

export class SectorBoard {
  constructor() {
    this.reset();
  }

  reset() {
    this.best = [Infinity, Infinity, Infinity]; // the best of every car, per sector
  }

  /** Colour of a sector time `d` for `clock` (called before the bests are updated). */
  judge(clock, k, d) {
    if (d < this.best[k]) return 'purple';
    return d < clock.best[k] ? 'green' : 'yellow';
  }
}

export class SectorClock {
  /** @param {SectorBoard} board  @param {number} L lap length  @param {number[]} bounds [S1 end, S2 end] in lap metres */
  constructor(board, L, bounds, { profile = false } = {}) {
    this.board = board;
    this.L = L;
    this.edges = [0, bounds[0], bounds[1]];
    this.profileOn = profile;
    this.reset();
  }

  reset() {
    this.p = null; // last progress and time fed
    this.t = 0;
    this.next = 0; // index of the next boundary to cross: lap = floor(j / 3), at edges[j % 3] (0 = the line)
    this.times = new Map(); // boundary index -> crossing time (the last few)
    this.bad = new Set(); // boundaries crossed in a jump
    this.cur = [null, null, null]; // this lap's sector times so far
    this.curCol = [null, null, null];
    this.last = [null, null, null]; // the last lap's
    this.lastCol = [null, null, null];
    this.best = [Infinity, Infinity, Infinity]; // own best per sector
    this.lapTime = null; // last lap (null if any of it wasn't timed cleanly)
    this.bestLap = null;
    this.bestProfile = null;
    this.profile = [];
    this.lapIndex = -1;
    this.sectorEnd = null; // { k, time, col }: the latest sector to finish (the HUD flashes it)
  }

  get ideal() {
    const s = this.best[0] + this.best[1] + this.best[2];
    return Number.isFinite(s) ? s : null;
  }

  edge(j) {
    return Math.floor(j / 3) * this.L + this.edges[j % 3];
  }

  /** Feed the car's progress (m, cumulative) at `time` (s). */
  feed(p, time) {
    if (this.p === null) {
      // first sight: the next boundary ahead of the car
      this.p = p;
      this.t = time;
      while (this.edge(this.next) <= p) this.next++;
      if (p >= 0) this.next = Math.max(this.next, 1); // started mid-lap: the lap's own start isn't timed
      return;
    }
    const jumped = Math.abs(p - this.p) > JUMP_SPEED * Math.max(0, time - this.t) + 10; // (a long frame hitch at speed isn't a jump)
    while (p >= this.edge(this.next) && this.p < this.edge(this.next)) {
      const e = this.edge(this.next);
      const t = p === this.p ? time : this.t + ((time - this.t) * (e - this.p)) / (p - this.p);
      this.cross(this.next, t, jumped);
      this.next++;
    }
    if (this.profileOn && this.lapIndex >= 0 && !jumped) {
      const i = Math.floor((p - this.lapIndex * this.L) / PROFILE);
      const t0 = this.times.get(this.lapIndex * 3);
      if (t0 !== undefined && i >= 0 && i < 1 + Math.ceil(this.L / PROFILE)) for (let j = this.profile.length; j <= i; j++) this.profile[j] = time - t0;
    }
    if (p > this.p || jumped) this.p = p;
    this.t = time;
  }

  cross(j, t, jumped) {
    this.times.set(j, t);
    if (jumped) this.bad.add(j);
    this.times.delete(j - 8);
    this.bad.delete(j - 8);
    const a = this.times.get(j - 1);
    if (a === undefined) return this.lineCrossed(j); // the sector's start wasn't timed (a mid-lap start)
    const k = (j - 1) % 3;
    const d = t - a;
    const valid = !this.bad.has(j) && !this.bad.has(j - 1);
    const col = valid ? this.board.judge(this, k, d) : 'invalid';
    if (valid) {
      this.best[k] = Math.min(this.best[k], d);
      this.board.best[k] = Math.min(this.board.best[k], d);
    }
    this.cur[k] = d;
    this.curCol[k] = col;
    this.sectorEnd = { k, time: d, col, at: t };
    if (k === 2) {
      // the lap is done (at its own start line: j is the next lap's)
      const start = this.times.get(j - 3);
      const clean = start !== undefined && this.cur.every((v, i) => v !== null && this.curCol[i] !== 'invalid');
      this.last = [...this.cur];
      this.lastCol = [...this.curCol];
      this.lapTime = start !== undefined ? t - start : null;
      if (clean && (this.bestLap === null || this.lapTime < this.bestLap)) {
        this.bestLap = this.lapTime;
        this.bestProfile = this.profile.slice();
      }
    }
    this.lineCrossed(j);
  }

  /** At the line a new lap starts: its sectors begin empty. */
  lineCrossed(j) {
    if (j % 3 !== 0) return;
    this.lapIndex = j / 3;
    this.profile = [];
    this.cur = [null, null, null];
    this.curCol = [null, null, null];
  }

  /** Time gained (-) or lost (+) against the best lap at this point of the current lap, or null. */
  delta(p, time) {
    if (!this.profileOn || !this.bestProfile || this.lapIndex < 0) return null;
    const t0 = this.times.get(this.lapIndex * 3);
    if (t0 === undefined) return null;
    const x = (p - this.lapIndex * this.L) / PROFILE;
    const i = Math.floor(x), bp = this.bestProfile;
    if (x < 0 || i + 1 >= bp.length) return null;
    return time - t0 - (bp[i] + (bp[i + 1] - bp[i]) * (x - i));
  }
}

/** A sector time as seconds with three decimals, or m:ss.sss from a minute. */
export function formatSector(t) {
  if (t === null || t === undefined || !Number.isFinite(t)) return '--.---';
  if (t >= 60) {
    const m = Math.floor(t / 60);
    return `${m}:${(t - m * 60).toFixed(3).padStart(6, '0')}`;
  }
  return t.toFixed(3);
}
