// Flags: local yellows around an incident. No three.js here, so the headless scripts run it.
//
// The lap is split into marshal sectors of about YELLOW.sector m. A car in trouble (stopped
// on or by the track, crashing into a wall, spinning, or retired and waiting for the
// marshals) puts out a yellow in its sector, shown from YELLOW.warn m before it. It stays
// out until YELLOW.hold s after the last car in trouble there has gone.
//
// In a yellow every car (the AI and the player) slows to at most YELLOW.slow of the AI
// line's speed, and doesn't overtake. A car that passes one still racing there has
// YELLOW.giveBack s to let it by again; if it doesn't, a time penalty. A car that is
// stopped, crawling, in the pit lane or that brought the yellow out may be passed. Speeding through a
// yellow earns a warning; YELLOW.warnings of them, a penalty.

/** How far the car is sliding: the angle between where it points and where it's going (rad). */
export function slipAngle(p) {
  const v = Math.hypot(p.vel.x, p.vel.z);
  if (v < 8) return 0;
  const a = Math.atan2(p.vel.x, p.vel.z) - p.yaw;
  return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
}

/** Spinning: sliding well sideways, or rotating fast, at speed (as incidents.js picks spins). */
export function spinning(p) {
  const v = Math.abs(p.speed);
  return (v > 10 && slipAngle(p) > 0.7) || (v > 8 && Math.abs(p.yawRate) > 2.6);
}

export const YELLOW = {
  sector: 200, // m: marshal sectors about this long
  warn: 150, // m before a yellow sector the flag is shown
  hold: 4, // s the flag stays out after the trouble there has gone
  reach: 6, // m past the asphalt edge a stopped car still brings out a yellow
  stopped: 3, // m/s: slower than this, a car on the track counts as stopped
  slow: 0.8, // share of the AI line's speed a car may carry in a yellow
  tolerance: 4, // m/s over that before it counts as speeding ...
  speedingFor: 1, // ... for this long (s): a warning
  warnings: 3, // speeding warnings that make a penalty
  penalty: 5, // s: overtaking under yellow, or one speeding warning too many
  giveBack: 10, // s to give back a place taken under yellow before it's a penalty
  near: 40, // m: two cars closer than this are watched for passes
  brake: 12, // m/s²: the cap allows for slowing to it at this rate (a car at yellow speeds has
  brakeLook: 200, // little downforce), looking this far (m) up the road
};

const lapDelta = (s1, s0, L) => {
  let d = s1 - s0;
  if (d > L / 2) d -= L;
  if (d <= -L / 2) d += L;
  return d;
};

export class Flags {
  constructor(race) {
    this.race = race;
    const L = race.path.length;
    this.n = Math.max(4, Math.round(L / YELLOW.sector));
    this.len = L / this.n;
    this.until = new Float64Array(this.n); // per sector: yellow until this time
    this.cause = new Array(this.n).fill(null); // per sector: the car in trouble there
    this.stats = { yellows: 0, passes: 0, givenBack: 0, overtakes: 0, speeding: 0, penalties: 0 }; // for scripts/ai-check.mjs
    this.onEvent = null; // (entry, kind: 'owe' | 'given' | 'speeding' | 'penalty', info) => void
    this.owe = new Map(); // entry -> { to, until }: a place taken under yellow, to give back
    this.reset();
  }

  reset() {
    this.time = 0;
    this.until.fill(0);
    this.cause.fill(null);
    const n = this.race.entries.length;
    this.order = new Int8Array(n * n); // +1: j ahead of i on the road (within near m), -1 behind, 0 not close
    this.lastS = new Float64Array(n).fill(NaN);
    this.watch = this.race.entries.map(() => ({ speeding: 0, warnings: 0 }));
    this.owe.clear();
    for (const k in this.stats) this.stats[k] = 0;
  }

  sectorOf(s) {
    const L = this.race.path.length;
    return Math.min(this.n - 1, Math.floor((((s % L) + L) % L) / this.len));
  }

  /** The yellow sector at lap distance s or just ahead of it (within YELLOW.warn m), or -1. */
  yellowAt(s) {
    const a = this.sectorOf(s);
    if (this.until[a] > this.time) return a;
    const b = this.sectorOf(s + YELLOW.warn);
    return this.until[b] > this.time ? b : -1;
  }

  /** Any yellow out on the circuit. */
  get any() {
    return this.until.some((t) => t > this.time);
  }

  /** The most a car may carry at lap distance s under a yellow (m/s). */
  capAt(s) {
    // the line's braking zones are built for its full speed (with the downforce that brings):
    // at a share of it the cap falls faster than a car at that speed can brake, so it's
    // eased into, at YELLOW.brake, from up to YELLOW.brakeLook m ahead
    let cap = Infinity;
    for (let d = 0; d <= YELLOW.brakeLook; d += 10) {
      const c = this.rawCap(s + d);
      if (c < Infinity) cap = Math.min(cap, Math.sqrt(c * c + 2 * YELLOW.brake * d));
    }
    return cap;
  }

  /** The cap at lap distance s itself (capAt eases into it). */
  rawCap(s) {
    return YELLOW.slow * this.race.line.vAt(s);
  }

  /** What's wrong with race entry e that needs a yellow: 'stopped' | 'crash' | 'spin' | 'retired', or null. */
  trouble(e) {
    const p = e.physics, P = this.race.path;
    if (e.finished || e.cleared || p.onPitLane) return null;
    if (p.ghost) return 'retired'; // the marshals are lifting it away
    const near = Math.abs(p.lateral) < P.hw + YELLOW.reach;
    if (e.retired) return near ? 'retired' : null;
    if (near && Math.abs(p.speed) < YELLOW.stopped) return 'stopped';
    if (p.wallHit > 0.35) return 'crash';
    if (spinning(p)) return 'spin';
    return null;
  }

  /** e brought out a yellow that's still out (it may be getting going again). */
  causing(e) {
    return this.cause.some((c, z) => c === e && this.until[z] > this.time);
  }

  /**
   * May a car pass e under a yellow? Yes if e is in trouble or brought the yellow out,
   * crawling, or in the pit lane.
   */
  passable(e) {
    const p = e.physics;
    return e.retired || e.finished || p.onPitLane || p.ghost || !!this.trouble(e) || this.causing(e) || p.speed < 0.5 * this.race.line.vAt(p.trackS);
  }

  /** Once per race step, after the cars have moved. */
  step(dt) {
    const race = this.race, L = race.path.length;
    if (race.sinceGreen <= 0) return;
    this.time += dt;
    for (const e of race.entries) {
      const why = this.trouble(e);
      if (!why) continue;
      const z = this.sectorOf(e.physics.trackS);
      if (!(this.until[z] > this.time)) this.stats.yellows++;
      this.until[z] = this.time + YELLOW.hold;
      this.cause[z] = e;
    }
    this.watchPasses(L);
    this.watchSpeed(dt);
    // places not given back in time (or that can't be: the other car stopped, pitted or is out)
    for (const [e, o] of this.owe) {
      const gone = o.to.retired || o.to.finished || o.to.physics.onPitLane || e.retired || e.finished;
      if (gone) this.owe.delete(e);
      else if (this.time > o.until) {
        this.owe.delete(e);
        this.stats.overtakes++;
        this.penalise(e, 'overtake', o.to);
      }
    }
  }

  /** The place race entry e has to give back ({ to, until }), or undefined. */
  owes(e) {
    return this.owe.get(e);
  }

  /** Passes under yellow: two cars swapping places on the road (see YELLOW.near). */
  watchPasses(L) {
    const E = this.race.entries, n = E.length;
    for (let i = 0; i < n; i++) {
      const s = E[i].physics.trackS;
      // put back on the track (a respawn): its places don't count
      if (Math.abs(lapDelta(s, this.lastS[i], L)) > 30) for (let j = 0; j < n; j++) this.order[i * n + j] = this.order[j * n + i] = 0;
      this.lastS[i] = s;
    }
    for (let i = 0; i < n; i++) {
      const a = E[i], pa = a.physics;
      for (let j = i + 1; j < n; j++) {
        const b = E[j], pb = b.physics;
        const out = a.retired || b.retired || a.finished || b.finished || pa.onPitLane || pb.onPitLane || pa.ghost || pb.ghost;
        const d = lapDelta(pb.trackS, pa.trackS, L);
        const k = i * n + j;
        if (out || Math.abs(d) > YELLOW.near) {
          this.order[k] = 0;
          continue;
        }
        const now = d > 0 ? 1 : -1;
        const was = this.order[k];
        this.order[k] = now;
        if (!was || was === now) continue;
        // a pass: who's ahead now passed the other
        const [by, of] = now > 0 ? [b, a] : [a, b];
        // giving back a place it owed
        if (this.owe.get(of)?.to === by) {
          this.owe.delete(of);
          this.stats.givenBack++;
          this.onEvent?.(of, 'given', { other: by });
          continue;
        }
        // (the car that brought the yellow out, sorting itself out, isn't held to it)
        if (this.yellowAt(by.physics.trackS) < 0 || this.passable(of) || this.causing(by) || this.owe.has(by)) continue;
        this.stats.passes++;
        this.owe.set(by, { to: of, until: this.time + YELLOW.giveBack });
        this.onEvent?.(by, 'owe', { other: of, seconds: YELLOW.giveBack });
      }
    }
  }

  /** Speeding through a yellow: a warning after YELLOW.speedingFor s; enough of them, a penalty. */
  watchSpeed(dt) {
    this.race.entries.forEach((e, i) => {
      const p = e.physics, w = this.watch[i];
      const fast = !e.finished && !e.retired && !p.onPitLane && this.yellowAt(p.trackS) >= 0 && p.speed > this.capAt(p.trackS) + YELLOW.tolerance;
      if (!fast) {
        w.speeding = 0;
        return;
      }
      w.speeding += dt;
      if (w.speeding < YELLOW.speedingFor || w.speeding - dt >= YELLOW.speedingFor) return;
      this.stats.speeding++;
      w.warnings++;
      if (w.warnings >= YELLOW.warnings) {
        w.warnings = 0;
        this.penalise(e, 'speeding');
      } else this.onEvent?.(e, 'speeding', { warnings: w.warnings });
    });
  }

  penalise(e, why, other = null) {
    e.penalty = (e.penalty ?? 0) + YELLOW.penalty;
    this.stats.penalties++;
    this.onEvent?.(e, 'penalty', { why, other, seconds: YELLOW.penalty });
  }
}
