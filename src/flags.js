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
// YELLOW.giveBack s to let it by again (every place it took: each is a debt of its own), and
// up to YELLOW.grace s more while the car it's owed to is still close behind it
// (YELLOW.retake m or retakeGap s); if it doesn't, or takes the flag still owing it, a time
// penalty. The car it's owed to goes after it, a margin over the yellow's cap (YELLOW.retakePace), and
// may pass it to take the place back. A debt lapses if that car stops, gets into trouble, pits or
// retires. A car that is stopped, crawling, in the pit lane or that brought the yellow out may
// be passed. Speeding through a yellow earns a warning; YELLOW.warnings of them, a penalty.
//
// What isn't trouble: the grid at the green (a car counts as stopped only once it has got
// going, past YELLOW.going, and stopped again: not one still waiting to move off or crawling
// away at the back, however long that takes), a car queuing at a crawl behind another (the
// first lap's jam at La Source: YELLOW.queue), and a retired car
// beyond the marshals' reach (MARSHAL.reach past the asphalt: they leave it where it is) once
// it has stood still YELLOW.settle s.
//
// The safety car (SC, if the setting is on): when the track is blocked, by a car stopped on
// it for SC.after s (one the marshals don't take: still trying to get going, or a wreck
// waiting for its driver; not one that never got off the grid) or SC.pile cars stopped at once, it joins the track ahead of the
// leader and leads the field round at SC.pace of what it can do (it's a road car: see
// src/safetyCar.js). The whole circuit is
// then under the yellow rules: no overtaking (it included), and no more than SC.catchUp of
// the line's speed, so the cars behind close up into a queue. The pit lane stays open.
// Once the track has been clear for SC.clear s (and it has been out SC.minOut s, with the
// queue formed: SC.queued of the running cars within SC.queue m or SC.queueGap s of the
// car ahead) it's in this lap: it speeds up to SC.inPace and pulls off into the pit lane's
// mouth if that's within SC.inMax m, or else at a marshal post SC.inAt m up the road; the
// queue holds station, and racing resumes as the first of it crosses the line (or passes
// that post). Race (src/ai.js) drives the car itself: spawnSC, removeSC, sc, scPeelS.
//
// The timings (here and MARSHAL's) are cut to the game's short races, 5 laps by default:
// from a car stopping to the green takes about a minute, not the two of a real race.

import { MARSHAL } from './ai.js';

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
  hold: 2, // s the flag stays out after the trouble there has gone
  reach: 6, // m past the asphalt edge a stopped car still brings out a yellow
  stopped: 3, // m/s: slower than this, a car on the track counts as stopped ...
  stillFor: 0.5, // ... once it has been for this long (s), and isn't just queuing: a car within
  queue: 15, // this many m ahead of it, in its way, and slow too (under queueV m/s) means
  queueV: 10, // traffic (the first lap's jam at La Source), not trouble
  slow: 0.8, // share of the AI line's speed a car may carry in a yellow
  tolerance: 4, // m/s over that before it counts as speeding ...
  speedingFor: 1, // ... for this long (s): a warning
  warnings: 3, // speeding warnings that make a penalty
  penalty: 5, // s: overtaking under yellow, or one speeding warning too many
  giveBack: 10, // s to give back a place taken under yellow before it's a penalty ...
  grace: 20, // ... and up to this much longer while it's being given back: the car owed it within
  retake: 100, // this many m behind (or alongside) ...
  retakeGap: 2, // ... or this many s behind at its speed (a gap stretches at speed: the car owed
  // the place is still close behind, going after it (see retakePace))
  passFrom: 60, // m: it starts out of line to go by from this far back (with #89's longer look at
  // the car ahead's speed it otherwise sat in its wake, braking for it)
  chase: 0.6, // the car owed a place is held up while it's below this share of the line's speed, and ...
  heldMax: 12, // ... the window and grace wait for it, this many s at most
  retakePace: 0.95, // the car owed the place goes after it at the line's full speed at least, and
  // in a yellow at up to this share of it, a margin over the flag's cap (speeding judged against
  // that): one at the yellow's speed would never catch a car lifting to that speed. (It was the
  // full speed, no cap, before the car giving the place back moved off the line for it: #96)
  near: 40, // m: two cars closer than this are watched for passes
  going: 8, // m/s: a car has got going from the grid once past this (until then it isn't 'stopped')
  settle: 3, // s a retired car beyond the marshals' reach stands still before it stops counting
  brake: 12, // m/s²: the cap allows for slowing to it at this rate (a car at yellow speeds has
  brakeLook: 200, // little downforce), looking this far (m) up the road
};

export const SC = {
  after: 8, // s one car stopped on the track brings it out ...
  pile: 2, // ... or this many stopped at once ...
  pileFor: 4, // ... each for this long (s)
  onTrack: 1, // m past the asphalt edge that still counts as on the track
  pace: 0.6, // its speed: share of a road car's limit (src/safetyCar.js, the GT's speed profile) ...
  inPace: 1, // ... and on its way in to the pit lane (the queue formed, it doesn't hold it up)
  catchUp: 0.9, // the most the field may carry behind it, catching up: share of the line's speed
  ahead: 150, // m ahead of the leader where it joins the track (clear of other cars)
  minOut: 20, // s out at least
  relaxFrom: 35, // s: from here it waits for fewer of the cars to close up, ...
  outMax: 50, // s: by now it waits for no one (queueFormed: the share of the cars it waits for falls to it)
  clear: 3, // s with nothing stopped on the track before it comes in
  queue: 60, // m: the queue has formed when the cars running are this close to the one in front ...
  queueGap: 2, // ... or this many seconds behind it at their speed (a queue stretches at speed) ...
  queued: 0.7, // ... most of them
  restartFor: 30, // s at most from pulling off to the green (the leader not reaching the line)
  abandon: 60, // s: a car stopped on the track this long (one the marshals don't take: the player's, or an
  // AI car still trying to get going) no longer holds the safety car out or brings it out
  // again; the field goes round it under the local yellow
  inMax: 700, // m: in this lap pulls it off into the pit lane's mouth if that's this close, or else
  inAt: 400, // ... this far up the road, off the track at a marshal post (racing resumes there)
  warnAfter: 8, // s after it's deployed before speeding under it is warned (the whole circuit capped at once)
};

/** Is a car gap m behind one that owes it a place, going v m/s, close enough to take it back? */
export const retakeTo = (gap, v) => gap < Math.max(YELLOW.retake, YELLOW.retakeGap * v);

/** Is a car gap m behind the one in front, going v m/s, in the queue behind the safety car? */
export const queuedTo = (gap, v) => gap < Math.max(SC.queue, SC.queueGap * v);

/** Has the queue formed, t s into the safety car period: the first car close behind it and close
 *  of the n running cars (SC.queued of them, or with few left all but one) in the chain? A car
 *  that was stopped or in the pits is far behind and can take a minute to catch up: the
 *  longer it's out, the fewer the safety car waits for, down to the first car alone, and at SC.outMax s to none (it just has to have been out that long). */
export const queueFormed = (first, close, n, t) => {
  const f = Math.min(1, Math.max(0, (t - SC.relaxFrom) / (SC.outMax - SC.relaxFrom)));
  const need = Math.min(SC.queued * n, n - 1);
  return n > 0 && (f >= 1 || (!!first && close >= Math.max(1, need - f * (need - 1))));
};

const lapDelta = (s1, s0, L) => {
  let d = s1 - s0;
  if (d > L / 2) d -= L;
  if (d <= -L / 2) d += L;
  return d;
};

const NO_DEBTS = Object.freeze([]);

/**
 * Places owed under yellow: per car, a list of { to, until }, oldest first. Map-like: get(e)
 * is e's oldest debt, set(e, debt) adds one, delete(e) clears them all.
 */
class Debts {
  constructor() {
    this.map = new Map();
  }
  get(e) {
    return this.map.get(e)?.[0];
  }
  all(e) {
    return this.map.get(e) ?? NO_DEBTS;
  }
  has(e) {
    return this.map.has(e);
  }
  set(e, debt) {
    const l = this.map.get(e);
    if (l) l.push(debt);
    else this.map.set(e, [debt]);
    return this;
  }
  delete(e) {
    return this.map.delete(e);
  }
  /** Drop e's debt to car `to`; true if there was one. */
  settle(e, to) {
    const l = this.map.get(e), i = l ? l.findIndex((d) => d.to === to) : -1;
    if (i < 0) return false;
    l.splice(i, 1);
    if (!l.length) this.map.delete(e);
    return true;
  }
  clear() {
    this.map.clear();
  }
  get size() {
    let n = 0;
    for (const l of this.map.values()) n += l.length;
    return n;
  }
  /** [entry, debt] pairs (a copy: safe to settle while iterating). */
  *[Symbol.iterator]() {
    for (const [e, l] of [...this.map]) for (const d of [...l]) yield [e, d];
  }
}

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
    this.owe = new Debts(); // entry -> [{ to, until }]: places taken under yellow, to give back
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
    this.moved = new WeakSet(); // cars that have got going since the green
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

  /**
   * The most a car may carry at lap distance s where it's restricted (m/s); `retaking`: a car
   * going after a place it's owed (owedAhead), which may carry YELLOW.retakePace of the line.
   */
  capAt(s, retaking = false) {
    // the line's braking zones are built for its full speed (with the downforce that brings):
    // at a share of it the cap falls faster than a car at that speed can brake, so it's
    // eased into, at YELLOW.brake, from up to YELLOW.brakeLook m ahead
    let cap = Infinity;
    for (let d = 0; d <= YELLOW.brakeLook; d += 10) {
      const c = this.rawCap(s + d, retaking);
      if (c < Infinity) cap = Math.min(cap, Math.sqrt(c * c + 2 * YELLOW.brake * d));
    }
    return cap;
  }

  /** The cap at lap distance s itself (capAt eases into it): a yellow there, the safety car. */
  rawCap(s, retaking = false) {
    const v = this.race.line.vAt(s), more = retaking ? YELLOW.retakePace : 0;
    let cap = this.yellowAt(s) >= 0 ? Math.max(YELLOW.slow, more) * v : Infinity;
    if (this.underSC) cap = Math.min(cap, Math.max(SC.catchUp, more) * v);
    return cap;
  }

  /** What's wrong with race entry e that needs a yellow: 'stopped' | 'crash' | 'spin' | 'retired', or null. */
  trouble(e) {
    const p = e.physics, P = this.race.path;
    if (e.finished || e.cleared || p.onPitLane) return null;
    if (p.ghost) return 'retired'; // the marshals are lifting it away
    const off = Math.abs(p.lateral) - P.hwNear(p.trackIndex); // m past the asphalt's edge
    const near = off < YELLOW.reach;
    // retired: until the marshals take it, or (out of their reach) once it has settled there
    if (e.retired) return near && (off < MARSHAL.reach || !(e.still > YELLOW.settle)) ? 'retired' : null;
    // the grid at the green isn't a stopped car until it has got going; nor is a car held up
    // in a queue (whichever car holds the queue up is)
    if (near && Math.abs(p.speed) < YELLOW.stopped && this.moved.has(e) && e.still > YELLOW.stillFor && !this.queuing(e)) return 'stopped';
    if (p.wallHit > 0.35) return 'crash';
    if (spinning(p)) return 'spin';
    return null;
  }

  /** Is e held up by a slow car just ahead of it, in its way (traffic: YELLOW.queue)? */
  queuing(e) {
    const p = e.physics, L = this.race.path.length;
    return this.race.entries.some((o) => {
      if (o === e || o.retired || o.physics.onPitLane || Math.abs(o.physics.speed) > YELLOW.queueV) return false;
      const d = lapDelta(o.physics.trackS, p.trackS, L);
      return d > 0 && d < YELLOW.queue && Math.abs(o.physics.lateral - p.lateral) < 3.5;
    });
  }

  /** e brought out a yellow that's still out (it may be getting going again). */
  causing(e) {
    return this.cause.some((c, z) => c === e && this.until[z] > this.time);
  }

  /**
   * May a car (`by`, if given) pass e under a yellow? Yes if e is in trouble or brought the
   * yellow out, crawling, or in the pit lane; or if e owes `by` a place.
   */
  passable(e, by = null) {
    if (e.isSC) return false;
    const p = e.physics;
    if (by && this.owesTo(e, by)) return true;
    return e.retired || e.finished || p.onPitLane || p.ghost || !!this.trouble(e) || this.causing(e) || (p.speed < 0.5 * this.race.line.vAt(p.trackS) && !this.inSCQueue(e));
  }

  /**
   * Under the safety car, is e (on the track) slow because the queue is, not crawling: close
   * behind it or another running car (queuedTo)? The safety car, a road car, brakes for a
   * corner far earlier than the line does, and the cars behind it with it.
   */
  inSCQueue(e) {
    const race = this.race, p = e.physics, L = race.path.length;
    if (!this.underSC || Math.abs(p.lateral) > race.path.hwNear(p.trackIndex)) return false;
    return [race.sc, ...race.entries].some((o) => {
      if (!o || o === e || o.retired || o.finished || o.physics.onPitLane || o.physics.ghost) return false;
      const d = lapDelta(o.physics.trackS, p.trackS, L);
      return d > 0 && queuedTo(d, p.speed);
    });
  }

  /** Once per race step, after the cars have moved. */
  step(dt) {
    const race = this.race, L = race.path.length;
    if (race.sinceGreen <= 0) return;
    this.time += dt;
    for (const e of race.entries) if (Math.abs(e.physics.speed) > YELLOW.going) this.moved.add(e);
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
    // places not given back in time, or before taking the flag (the debt lapses if it can't be
    // given back: the other car stopped, in trouble, pitted, out or finished first)
    for (const [e, o] of this.owe) {
      const to = o.to, tp = to.physics, fo = race.finishOrder;
      // (the other car taking the flag first has the place back)
      const first = to.finished && (!e.finished || fo.indexOf(to) < fo.indexOf(e));
      // (stopped: standing still a moment, not just slow through a hairpin)
      const why = to.finished ? null : this.trouble(to);
      const lapsed = e.retired || to.retired || first || (to.isSC && !race.sc) || (!to.finished && (tp.onPitLane || tp.ghost || to.still > 1 || (!!why && why !== 'stopped')));
      // The window runs while the car owed the place can go after it: not while that car is
      // itself held to a crawl (a hairpin on Monaco's short straights), for at most
      // YELLOW.heldMax s in all: the one that lifted can't let it by from a hairpin away.
      if (!lapsed && !o.pit && !to.finished && tp.speed < YELLOW.chase * race.line.vAt(tp.trackS) && (o.held ?? 0) < YELLOW.heldMax) {
        o.until += dt;
        o.held = (o.held ?? 0) + dt;
      }
      if (lapsed) this.owe.settle(e, to);
      else if (o.pit) {
        // taken on the way into the pit lane: gone in, it lapses; still heading in, it waits;
        // the stop called off, it's a debt like any other from now
        if (e.physics.onPitLane) this.owe.settle(e, to);
        else if (!e.driver?.pitBound?.()) {
          o.pit = false;
          o.until = this.time + YELLOW.giveBack;
          this.onEvent?.(e, 'owe', { other: to, seconds: YELLOW.giveBack, sc: o.sc });
        }
      } else if (!e.finished && this.time > o.until && this.time < o.until + YELLOW.grace && this.givingBack(e, o, L)) continue;
      else if (this.time > o.until || e.finished) {
        this.owe.settle(e, to);
        this.stats.overtakes++;
        this.penalise(e, 'overtake', to, o.sc);
      }
    }
  }

  /**
   * Cars stopped on the track: { long } one stopped SC.after s, { pile } SC.pile of them
   * stopped SC.pileFor s, { any } any stopped (or being lifted away) at all. A car that has
   * never got going (sitting on the grid) isn't one.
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
      if (Math.abs(p.lateral) > P.hwNear(p.trackIndex) + SC.onTrack) continue;
      // (nor a car that has never got going: still on the grid, as for the yellow, YELLOW.going)
      if (!this.moved.has(e)) continue;
      const still = e.still ?? 0;
      if (still > SC.abandon) continue; // given up on (SC.abandon)
      if (still > 1) any = true;
      if (still > SC.pileFor) pile++;
      if (still > SC.after) long = true;
    }
    return { any, long, pile: pile >= SC.pile };
  }

  /** The cars that count for the queue behind the safety car, nearest it first: running on
   *  the track (not in the pits, not stopped), with their distance behind it and speed. */
  queueCars(L) {
    const s0 = this.race.sc.physics.trackS;
    return this.race.entries.filter((e) => !e.retired && !e.finished && !e.physics.onPitLane && !(e.still > 1))
      .map((e) => ({ e, d: lapDelta(s0, e.physics.trackS, L), v: e.physics.speed })).sort((a, b) => a.d - b.d);
  }

  /** Has the field queued up behind the safety car? (see SC.queued) */
  queued(L) {
    const d = this.queueCars(L);
    let close = 0;
    d.forEach((x, i) => (close += queuedTo(x.d - (i ? d[i - 1].d : 0), x.v) ? 1 : 0));
    return queueFormed(d.length > 0 && queuedTo(d[0].d, d[0].v), close, d.length, this.sc.t);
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
        // where it pulls off: the pit lane's mouth, or on a long lap a marshal post up the road
        const toPit = lapDelta(race.scPeelS, race.sc.physics.trackS, L);
        const ahead = toPit > 0 ? toPit : toPit + L;
        sc.peelS = ahead < SC.inMax ? race.scPeelS : race.sc.physics.trackS + SC.inAt;
        sc.inDist = ahead < SC.inMax ? ahead : SC.inAt;
        race.sc.driver.pace = SC.inPace;
        this.onEvent?.(null, 'scIn');
      }
    } else if (sc.phase === 'in') {
      // pulling off where it was going to (sc.peelS), or anywhere if it hasn't got there in
      // the time that should take
      const d = lapDelta(sc.peelS, race.sc.physics.trackS, L);
      if ((d <= 0 && d > -60) || sc.t > 30 + sc.inDist / 15) {
        // the queue (the cars close behind it) races from the line: the first of them to
        // cross it on the track (not one that has peeled off into the pits) brings the green
        const s0 = race.sc.physics.trackS;
        const queue = new Map();
        for (const e of race.entries) {
          const behind = lapDelta(s0, e.physics.trackS, L);
          if (!e.retired && !e.finished && behind > 0 && behind < 400) queue.set(e, e.lap);
        }
        race.removeSC();
        // (pulled off at a marshal post on a long lap: racing resumes there, not at the line)
        const post = sc.peelS === race.scPeelS ? null : sc.peelS;
        Object.assign(sc, { phase: 'restart', t: 0, queue, post });
        this.onEvent?.(null, 'restart');
      }
    } else if (sc.phase === 'restart') {
      let green = sc.t > SC.restartFor || sc.queue.size === 0;
      for (const [e, lap] of sc.queue) {
        if (e.physics.onPitLane) continue;
        const past = sc.post === null ? e.lap > lap : lapDelta(e.physics.trackS, sc.post, L);
        if (sc.post === null ? past : past > 0 && past < 200) green = true;
      }
      if (green) end();
    }
  }

  /** The (oldest) place race entry e has to give back ({ to, until }), or undefined. */
  owes(e) {
    return this.owe.get(e);
  }

  /** Every place e has to give back: [{ to, until }]. */
  debtsOf(e) {
    return this.owe.all(e);
  }

  /** Is a car that owes e a place under yellow on the road ahead of it, close (retakeTo)? */
  owedAhead(e) {
    const L = this.race.path.length, s = e.physics.trackS;
    for (const [by, l] of this.owe.map) {
      if (!l.some((d) => d.to === e && !d.pit)) continue;
      const d = lapDelta(by.physics.trackS, s, L);
      if (d > 0 && retakeTo(d, e.physics.speed)) return true;
    }
    return false;
  }

  /**
   * Is e (owing debt o) letting the car it owes by? That car is close behind it (retakeTo) or
   * alongside: going after the place (YELLOW.retakePace), so not losing touch unless
   * e is driving away from it. (How long that takes varies a lot: from a few seconds on a
   * straight to most of a lap round Monaco's hairpins, hence the long YELLOW.grace.)
   */
  givingBack(e, o, L) {
    return retakeTo(lapDelta(e.physics.trackS, o.to.physics.trackS, L), o.to.physics.speed);
  }

  /** Does e owe car `to` a place? */
  owesTo(e, to) {
    return this.owe.all(e).some((d) => d.to === to);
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
        const owed = this.owe.all(of).find((o) => o.to === by);
        if (owed) {
          this.owe.settle(of, by);
          // (one taken on the way into the pits was never announced: nothing to give back)
          if (!owed.pit) {
            this.stats.givenBack++;
            this.onEvent?.(of, 'given', { other: by });
          }
          continue;
        }
        // (the car that brought the yellow out, sorting itself out, isn't held to it; nor is the
        // safety car itself, joining the track or with lapped cars about)
        if (by.isSC || !this.restricted(by.physics.trackS) || this.passable(of) || this.causing(by) || this.owesTo(by, of)) continue;
        this.stats.passes++;
        // A car on its way into the pit lane (really heading in: AIDriver.pitBound) isn't racing
        // for the place: the debt waits (pit) and lapses as it turns in, or stands from the
        // moment the stop is called off
        const pit = !!by.driver?.pitBound?.();
        this.owe.set(by, { to: of, until: this.time + YELLOW.giveBack, sc: this.underSC, pit });
        if (!pit) this.onEvent?.(by, 'owe', { other: of, seconds: YELLOW.giveBack, sc: this.underSC });
      }
    }
  }

  /** Speeding through a yellow: a warning after YELLOW.speedingFor s; enough of them, a penalty. */
  watchSpeed(dt) {
    this.race.entries.forEach((e, i) => {
      const p = e.physics, w = this.watch[i];
      // (the safety car just deployed caps the whole circuit at once: a few seconds to slow,
      // except in a local yellow)
      const settling = this.sc.phase === 'out' && this.sc.t < SC.warnAfter && this.yellowAt(p.trackS) < 0;
      // (a car going after a place it's owed is held to YELLOW.retakePace)
      const fast = !e.finished && !e.retired && !p.onPitLane && !settling && this.restricted(p.trackS) && p.speed > this.capAt(p.trackS, this.owedAhead(e)) + YELLOW.tolerance;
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
        this.penalise(e, 'speeding', null, this.underSC);
      } else this.onEvent?.(e, 'speeding', { warnings: w.warnings });
    });
  }

  /** sc: it was under the safety car (not a local yellow), for what the stewards say. */
  penalise(e, why, other = null, sc = false) {
    e.penalty = (e.penalty ?? 0) + YELLOW.penalty;
    this.stats.penalties++;
    this.onEvent?.(e, 'penalty', { why, other, seconds: YELLOW.penalty, sc });
  }
}
