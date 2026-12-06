// Flags: local yellows around an incident, and the safety car. No three.js here, so the
// headless scripts run it.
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
//
// The safety car (SC, if the setting is on): when the track is blocked, by a car stopped on
// it for SC.after s (one the marshals don't take: still trying to get going, or a wreck
// waiting for its driver) or SC.pile cars stopped at once, it joins the track ahead of the
// leader and leads the field round at SC.pace of what it can do (it's a road car: see
// src/safetyCar.js). The whole circuit is
// then under the yellow rules: no overtaking (it included), and no more than SC.catchUp of
// the line's speed, so the cars behind close up into a queue. The pit lane stays open.
// Once the track has been clear for SC.clear s (and it has been out SC.minOut s, with the
// queue formed: SC.queued of the running cars within SC.queue m or SC.queueGap s of the
// car ahead) it's in this lap: it speeds up to SC.inPace, pulls off into the pit lane's
// mouth, the queue holds station, and racing resumes as the first of it crosses the line. Race (src/ai.js) drives the
// car itself: spawnSC, removeSC, sc, scPeelS.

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

export const SC = {
  after: 12, // s one car stopped on the track brings it out ...
  pile: 2, // ... or this many stopped at once ...
  pileFor: 4, // ... each for this long (s)
  onTrack: 1, // m past the asphalt edge that still counts as on the track
  pace: 0.8, // its speed: share of a road car's limit (src/safetyCar.js, the GT's speed profile) ...
  inPace: 1, // ... and on its way in to the pit lane (the queue formed, it doesn't hold it up)
  catchUp: 0.85, // the most the field may carry behind it, catching up: share of the line's speed
  ahead: 150, // m ahead of the leader where it joins the track (clear of other cars)
  minOut: 40, // s out at least
  clear: 5, // s with nothing stopped on the track before it comes in
  queue: 60, // m: the queue has formed when the cars running are this close to the one in front ...
  queueGap: 2, // ... or this many seconds behind it at their speed (a queue stretches at speed) ...
  queued: 0.7, // ... most of them
  restartFor: 90, // s at most from pulling off to the green (the leader not reaching the line)
};

/** Is a car gap m behind the one in front, going v m/s, in the queue behind the safety car? */
export const queuedTo = (gap, v) => gap < Math.max(SC.queue, SC.queueGap * v);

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
    this.stats = { yellows: 0, safetyCars: 0, passes: 0, givenBack: 0, overtakes: 0, speeding: 0, penalties: 0 }; // for scripts/ai-check.mjs
    this.onEvent = null; // (entry, kind: 'owe' | 'given' | 'speeding' | 'penalty', info) => void
    this.owe = new Map(); // entry -> { to, until }: a place taken under yellow, to give back
    this.scOn = true; // the safety car setting
    this.sc = { phase: 'none', t: 0, clear: 0, lap: 0 }; // 'none' | 'out' | 'in' | 'restart'
    this.reset();
  }

  reset() {
    this.time = 0;
    this.until.fill(0);
    this.cause.fill(null);
    if (this.sc?.phase === 'out' || this.sc?.phase === 'in') this.race.removeSC?.();
    this.sc = { phase: 'none', t: 0, clear: 0, lap: 0 };
    const n = this.race.entries.length + 1; // and the safety car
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

  /** Safety car period (out, in this lap, or the restart before the line). */
  get underSC() {
    return this.sc.phase !== 'none';
  }

  /** No overtaking at lap distance s, and a speed cap (capAt): a yellow there, or the safety car. */
  restricted(s) {
    return this.underSC || this.yellowAt(s) >= 0;
  }

  /** The most a car may carry at lap distance s where it's restricted (m/s). */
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

  /** The cap at lap distance s itself (capAt eases into it): a yellow there, the safety car. */
  rawCap(s) {
    const v = this.race.line.vAt(s);
    let cap = this.yellowAt(s) >= 0 ? YELLOW.slow * v : Infinity;
    if (this.underSC) cap = Math.min(cap, SC.catchUp * v);
    return cap;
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
    if (e.isSC) return false;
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
    this.stepSC(dt, L);
    this.watchPasses(L);
    this.watchSpeed(dt);
    // places not given back in time (or that can't be: the other car stopped, pitted or is out)
    for (const [e, o] of this.owe) {
      const gone = o.to.retired || o.to.finished || o.to.physics.onPitLane || e.retired || e.finished || (o.to.isSC && !this.race.sc);
      if (gone) this.owe.delete(e);
      else if (this.time > o.until) {
        this.owe.delete(e);
        this.stats.overtakes++;
        this.penalise(e, 'overtake', o.to);
      }
    }
  }

  /**
   * Cars stopped on the track: { long } one stopped SC.after s, { pile } SC.pile of them
   * stopped SC.pileFor s, { any } any stopped (or being lifted away) at all.
   */
  blockage() {
    const P = this.race.path;
    let pile = 0, long = false, any = false;
    for (const e of this.race.entries) {
      const p = e.physics;
      if (e.finished || e.cleared || p.onPitLane) continue;
      if (p.ghost) {
        any = true;
        continue;
      }
      if (Math.abs(p.lateral) > P.hw + SC.onTrack) continue;
      const still = e.still ?? 0;
      if (still > 1) any = true;
      if (still > SC.pileFor) pile++;
      if (still > SC.after) long = true;
    }
    return { any, long, pile: pile >= SC.pile };
  }

  /** Has the field queued up behind the safety car? (see SC.queued) */
  queued(L) {
    const s0 = this.race.sc.physics.trackS;
    const d = this.race.entries.filter((e) => !e.retired && !e.finished && !e.physics.onPitLane && !(e.still > 1))
      .map((e) => ({ d: lapDelta(s0, e.physics.trackS, L), v: e.physics.speed })).sort((a, b) => a.d - b.d);
    let close = 0;
    d.forEach((x, i) => (close += queuedTo(x.d - (i ? d[i - 1].d : 0), x.v) ? 1 : 0));
    return d.length > 0 && close >= SC.queued * d.length;
  }

  /** The safety car's phases (see SC). */
  stepSC(dt, L) {
    const race = this.race, sc = this.sc;
    const end = () => {
      if (race.sc) race.removeSC();
      sc.phase = 'none';
      this.onEvent?.(null, 'green');
    };
    if (sc.phase !== 'none' && (!this.scOn || race.leaderDone)) return end();
    const leader = race.order.find((e) => !e.retired && !e.finished);
    if (!leader) return;
    sc.t += dt;
    if (sc.phase === 'none') {
      if (!this.scOn || race.leaderDone) return;
      const b = this.blockage();
      if (!(b.long || b.pile)) return;
      // onto the track ahead of the leader, where no car is close
      let s = leader.physics.trackS + SC.ahead;
      for (let k = 0; k < 20 && race.entries.some((e) => !e.cleared && Math.abs(lapDelta(e.physics.trackS, s, L)) < 40); k++) s += 20;
      race.spawnSC(s);
      Object.assign(sc, { phase: 'out', t: 0, clear: 0 });
      this.stats.safetyCars++;
      this.onEvent?.(null, 'sc');
    } else if (sc.phase === 'out') {
      sc.clear = this.blockage().any ? 0 : sc.clear + dt;
      if (sc.t > SC.minOut && sc.clear > SC.clear && (this.queued(L) || sc.t > 4 * SC.minOut)) {
        sc.phase = 'in';
        sc.t = 0;
        race.sc.driver.pace = SC.inPace;
        this.onEvent?.(null, 'scIn');
      }
    } else if (sc.phase === 'in') {
      // into the pit lane's mouth, up to a lap away (or anywhere, if it hasn't got there in
      // the time a lap at its pace takes)
      const d = lapDelta(race.scPeelS, race.sc.physics.trackS, L);
      if ((d <= 0 && d > -60) || sc.t > 30 + L / (20 * SC.inPace)) {
        // the queue (the cars close behind it) races from the line: the first of them to
        // cross it on the track (not one that has peeled off into the pits) brings the green
        const s0 = race.sc.physics.trackS;
        const queue = new Map();
        for (const e of race.entries) {
          const behind = lapDelta(s0, e.physics.trackS, L);
          if (!e.retired && !e.finished && behind > 0 && behind < 400) queue.set(e, e.lap);
        }
        race.removeSC();
        Object.assign(sc, { phase: 'restart', t: 0, queue });
        this.onEvent?.(null, 'restart');
      }
    } else if (sc.phase === 'restart') {
      let green = sc.t > SC.restartFor || sc.queue.size === 0;
      for (const [e, lap] of sc.queue) if (e.lap > lap && !e.physics.onPitLane) green = true;
      if (green) end();
    }
  }

  /** The place race entry e has to give back ({ to, until }), or undefined. */
  owes(e) {
    return this.owe.get(e);
  }

  /** Passes under yellow: two cars swapping places on the road (see YELLOW.near). */
  watchPasses(L) {
    const E = this.field ??= [];
    E.length = 0;
    E.push(...this.race.entries);
    if (this.race.sc) E.push(this.race.sc);
    const n = this.race.entries.length + 1; // the order array's stride (the safety car's slot last)
    const m = E.length;
    for (let i = 0; i < m; i++) {
      const s = E[i].physics.trackS;
      // put back on the track (a respawn): its places don't count
      if (Math.abs(lapDelta(s, this.lastS[i], L)) > 30) for (let j = 0; j < n; j++) this.order[i * n + j] = this.order[j * n + i] = 0;
      this.lastS[i] = s;
    }
    for (let i = 0; i < m; i++) {
      const a = E[i], pa = a.physics;
      for (let j = i + 1; j < m; j++) {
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
        // (the car that brought the yellow out, sorting itself out, isn't held to it; nor is the
        // safety car itself, joining the track or with lapped cars about)
        // A car on its way into the pit lane isn't racing for the place
        if (by.isSC || by.driver?.pit || !this.restricted(by.physics.trackS) || this.passable(of) || this.causing(by) || this.owe.has(by)) continue;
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
      const fast = !e.finished && !e.retired && !p.onPitLane && this.restricted(p.trackS) && p.speed > this.capAt(p.trackS) + YELLOW.tolerance;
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
