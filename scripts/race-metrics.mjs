// Racecraft counters for a headless race (issue #156): on-track passes, failed attempts, defend moves,
// time stuck behind a slower car, and cars that stopped dead. Used by scripts/ai-check.mjs. Reads the
// race only (no game code changes); everything is judged from positions, 10 times a second, so
// it is deterministic for a seed.
//
// A PASS: two cars within NEAR m of each other on the road whose order flips. Not counted: a car in the
// pit lane, retired, finished or lifted away; a respawn (a jump over 30 m); a place given back under
// yellow (the flags' own debts); any pass inside a yellow or safety-car zone (Flags.restricted).
// A pass counts once the new order has held HOLD_S s (or the pair has separated beyond NEAR); a flip back inside that
// time cancels both and goes to `swap` (a pass and re-pass, or a side-by-side wobble). Classified at the first flip.
// Each counted pass is one class:
//   start    in the first START_S s after the green light (the grid scrum)
//   lapped   on a car a lap or more down (the pair's progress differs by over half a lap)
//   gift     on a car that is off the track, spun / stopped (Flags.trouble), or within GIFT_S s after a
//            contact involving that car
//   contact  either car touched another car in the last CONTACT_S s
//   clean    anything else: a real overtake
// where it happened: braking zone / corner / straight, by the racing line (vAt).
//
// A FAILED ATTEMPT: the car behind is alongside (under ALONG_LONG m along, ALONG_LAT m across) for over
// ALONG_MIN s and the order has not changed 1 s after it drops back; one that touched is counted too.
//
// DEFEND MOVES: a leader with nothing ahead of it or beside it (freeOf: no other car to explain a move) and a faster car within 1.5 s behind that moves over DEFEND_LAT m toward it, off its own racing
// line (line.latAt), so the line's own sweep across the track isn't one
// (and, separately, those made in a braking zone, which the FIA one-move rule forbids). `moves` is what the car did; `steered` is
// what its driver chose (AIDriver.offsetTarget shifting toward the attacker by over DEFEND_LAT m): the deliberate one, which a
// defend state would add to, and the one the braking-zone bar of #158 is about.
//
// STUCK BEHIND: car-seconds within 1 s behind another car at under 97% of the speed it has in free air.
//
// CLOSE PAIRS: pair-seconds of two racing cars within 1 s of each other on the road (or alongside), outside yellow and
// safety-car zones: the exposure that car-to-car contacts scale with, so touches per close pair-second compare grids of
// different sizes (#152: 22 cars against 11). `closeStart` is the part of it in the first START_S s,
// and `start` the car-to-car touches (and hard ones) by then.
//
// STOPPED: a car on the track (not in the pit lane, on the grid, queued behind a stopped car or under the safety car) below 5 km/h for over 1 s,
// touching a wall or not: "pinned" in ai-check only counts a car touching a wall below 2 m/s.

const NEAR = 40, HOLD_S = 2, START_S = 15, GIFT_S = 3, CONTACT_S = 3;
const ALONG_LONG = 5, ALONG_LAT = 2.5, ALONG_MIN = 0.3;
const DEFEND_LAT = 0.8, STOPPED_V = 5 / 3.6, STOPPED_S = 1;
const STEP = 12; // frames of 1/120 s between looks

export class RaceMetrics {
  constructor(race, CONTACTS) {
    this.race = race;
    this.P = race.path;
    this.L = this.P.length;
    this.CONTACTS = CONTACTS;
    this.n = race.entries.length;
    this.frame = 0;
    this.order = new Map(); // pair key -> +1 / -1 (who is ahead)
    this.lastS = new Map();
    this.lastTouch = new Map(); // entry -> race time of its last touch
    this.seen = new Map(); // entry -> CONTACTS.involving count last time
    this.along = new Map(); // pair key -> { t0, flipped, contact, left }
    this.defend = new Map(); // leader entry -> { ref, since }
    this.still = new Map(); // entry -> seconds below STOPPED_V
    this.passes = { clean: 0, contact: 0, gift: 0, lapped: 0, start: 0 };
    this.where = { brake: 0, corner: 0, straight: 0 };
    this.spots = new Map(); // lap-s bucket (100 m) -> clean + contact passes
    this.swaps = 0;
    this.stateTime = { normal: 0, overtake: 0, defend: 0 }; // car-seconds in each AI driving state (#157)
    this.pending = new Map(); // pair key -> a flip waiting to hold
    this.failed = { clean: 0, contact: 0 };
    this.byStyle = {}; // per style of the car that went for it (the passer, the attacker): real passes, failed attempts, those with contact

    this.defends = { moves: 0, braking: 0, steered: 0, steeredBraking: 0 };
    this.stuckBehind = 0;
    this.closePairs = 0;
    this.closeStart = 0;
    this.start = { touches: 0, hard: 0 };
    this.stopped = { runs: 0, time: 0, touching: 0 };
    this.vMax = Math.max(...Array.from({ length: 200 }, (_, k) => race.line.vAt((k / 200) * this.L)));
  }

  ld(a, b) {
    const L = this.L;
    return ((((a - b) % L) + 1.5 * L) % L) - L / 2;
  }

  /** Call once per physics step (dt s). `holding`: the cars are held on the grid. */
  step(dt, holding) {
    if (holding) return;
    this.frame++;
    this.watchStopped(dt);
    if (this.frame % STEP === 0) this.look(dt * STEP);
  }

  out(e) {
    const p = e.physics;
    return e.retired || e.finished || p.onPitLane || p.ghost;
  }

  watchStopped(dt) {
    const race = this.race;
    for (const e of race.entries) {
      const p = e.physics;
      // (a stopped car brings out its own yellow, so a yellow doesn't excuse it; a car held in a queue behind one, or under the safety car, is)
      if (this.out(e) || race.sinceGreen < 5 || race.flags.underSC || race.flags.queuing(e)) { this.still.set(e, 0); continue; }
      const t = Math.abs(p.speed) < STOPPED_V ? (this.still.get(e) ?? 0) + dt : 0;
      this.still.set(e, t);
      if (t > STOPPED_S && t - dt <= STOPPED_S) this.stopped.runs++;
      if (t > STOPPED_S) {
        this.stopped.time += t - dt > STOPPED_S ? dt : t - STOPPED_S;
        if (p.wallTouch) this.stopped.touching += t - dt > STOPPED_S ? dt : t - STOPPED_S;
      }
    }
  }

  look(dt) {
    const { race, P, CONTACTS } = this, E = race.entries, flags = race.flags, time = race.time;
    for (const e of E) if (!this.out(e)) this.stateTime[e.state ?? 'normal'] += dt;
    if (race.sinceGreen < START_S) this.start = { touches: CONTACTS.touches, hard: CONTACTS.hard }; // contacts in the grid scrum
    // touches (CONTACTS counts them per entry)
    for (const e of E) {
      const c = CONTACTS.involving.get(e) ?? 0;
      if (c > (this.seen.get(e) ?? 0)) this.lastTouch.set(e, time);
      this.seen.set(e, c);
    }
    // respawns: the places aren't a pass
    E.forEach((e, i) => {
      const s = e.physics.trackS, l = this.lastS.get(e);
      if (l !== undefined && Math.abs(this.ld(s, l)) > 30) {
        for (const k of [...this.order.keys()]) if (Math.floor(k / 100) === i || k % 100 === i) this.order.delete(k);
        for (const k of [...this.along.keys()]) if (Math.floor(k / 100) === i || k % 100 === i) this.along.delete(k);
        for (const k of [...this.pending.keys()]) if (Math.floor(k / 100) === i || k % 100 === i) this.pending.delete(k);
      }
      this.lastS.set(e, s);
    });
    const touched = (e, within) => time - (this.lastTouch.get(e) ?? -99) < within;
    const leaders = new Set(); // leaders with a faster car closing, this look
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
      const a = E[i], b = E[j], pa = a.physics, pb = b.physics, k = i * 100 + j;
      const d = this.ld(pb.trackS, pa.trackS); // > 0: b ahead of a
      const gone = this.out(a) || this.out(b) || flags.restricted(pa.trackS) || flags.restricted(pb.trackS);
      if (gone || Math.abs(d) > NEAR) {
        // a flip waiting to hold: counts if the pair simply drew apart, is dropped if a car left the racing
        const pend = this.pending.get(k);
        if (pend) { this.pending.delete(k); if (!gone) this.commit(pend); }
        this.order.delete(k);
        this.endAlong(k, false);
        continue;
      }
      const now = d > 0 ? 1 : -1, was = this.order.get(k);
      this.order.set(k, now);
      const [ahead, behind] = now > 0 ? [b, a] : [a, b];
      const pAhead = ahead.physics, pBehind = behind.physics;
      // alongside: a failed attempt, or the first part of a pass
      const alongside = Math.abs(d) < ALONG_LONG && Math.abs(pa.lateral - pb.lateral) < ALONG_LAT;
      let ep = this.along.get(k);
      if (alongside) {
        if (!ep) this.along.set(k, (ep = { t: 0, flipped: false, contact: false, left: 0, by: behind }));
        ep.t += dt;
        ep.left = 0;
        if (touched(a, 1) || touched(b, 1)) ep.contact = true;
      } else if (ep) {
        ep.left += dt;
        if (ep.left > 1) this.endAlong(k, true);
      }
      // closing from behind (defend and stuck-behind bookkeeping)
      const gap = Math.abs(d) - 4; // car length
      const vB = Math.max(pBehind.speed, 1);
      if (gap / vB < 1) { this.closePairs += dt; if (race.sinceGreen < START_S) this.closeStart += dt; }
      if (gap > 0 && gap / vB < 1) {
        const free = behind.driver ? race.line.vAt(pBehind.trackS) * behind.driver.pace : Infinity;
        if (pBehind.speed < 0.97 * free) this.stuckBehind += dt;
      }
      if (gap > 0 && gap / vB < 1.5 && pBehind.speed > pAhead.speed + 0.5 && Math.abs(pBehind.lateral - pAhead.lateral) < 6 && this.freeOf(ahead)) leaders.add(ahead);
      if (!was || was === now) continue;
      // an order flip: a pass by `ahead` on `behind`
      if (ep) ep.flipped = true;
      const pend = this.pending.get(k);
      if (pend) { this.pending.delete(k); this.swaps++; continue; } // flipped back inside HOLD_S: neither counts
      this.pending.set(k, { ...this.classify(ahead, behind, touched), t: time });
    }
    // flips that have held
    for (const [k, pend] of this.pending) if (time - pend.t >= HOLD_S) { this.pending.delete(k); this.commit(pend); }
    // defend moves
    for (const e of E) {
      const st = this.defend.get(e);
      if (!leaders.has(e)) { if (st) this.defend.delete(e); continue; }
      const p = e.physics, off = p.lateral - race.line.latAt(p.trackS); // across from its own racing line, not from the middle
      const want = e.driver?.offsetTarget ?? 0; // where its driver is steering to across the line (what it chose, not what the car did)
      if (!st) { this.defend.set(e, { ref: off, want, since: 0 }); continue; }
      st.since += dt;
      // toward the nearest attacker's side
      let side = 0, bd = Infinity;
      for (const o of E) {
        if (o === e || this.out(o)) continue;
        const d = this.ld(e.physics.trackS, o.physics.trackS);
        if (d > 0 && d < 40 && d < bd) { bd = d; side = Math.sign(o.physics.lateral - p.lateral) || 0; }
      }
      const shift = (off - st.ref) * side, chose = (want - st.want) * side;
      if (side && chose > DEFEND_LAT) {
        // the driver steered toward the attacker (not just a car that drifts there): the move a defend state would be
        this.defends.steered++;
        if (process.env.DEBUGDEF) console.log(`  steer t ${race.time.toFixed(1)} slot ${e.slot} s ${p.trackS.toFixed(0)} v ${p.speed.toFixed(0)} want ${st.want.toFixed(1)}->${want.toFixed(1)} off ${off.toFixed(1)} side ${side} others ${E.filter((o) => o !== e && !this.out(o)).map((o) => `${this.ld(o.physics.trackS, p.trackS).toFixed(0)}m/${(o.physics.lateral - p.lateral).toFixed(1)}`).filter((x) => Math.abs(parseFloat(x)) < 80).join(' ')} mistake ${!!e.driver?.mistake} give ${!!e.driver?.giveSide}`);
        if (race.line.vAt(p.trackS + 40) < race.line.vAt(p.trackS) * 0.93) this.defends.steeredBraking++;
        st.want = want;
      } else if (side && -chose > DEFEND_LAT) st.want = want;
      if (side && shift > DEFEND_LAT) {
        this.defends.moves++;
        const s = p.trackS;
        if (race.line.vAt(s + 40) < race.line.vAt(s) * 0.93) this.defends.braking++;
        st.ref = off;
        st.since = 0;
      } else if (st.since > 1) { st.ref = off; st.want = want; st.since = 0; }
    }
  }

  /**
   * Nothing but the car behind could explain a lateral move by `e`: no car ahead of it within 120 m in its way and none
   * alongside (the AI's own passing and room-making moves are made for those, not for a car behind).
   */
  freeOf(e) {
    const p = e.physics, d = e.driver;
    // (nor a start, a rejoin from the pits, a recovery, a stop in the making, or a car off the track)
    if (this.race.sinceGreen < START_S || d?.rejoin || d?.rec || d?.pit || Math.abs(p.lateral) > this.P.hwNear(p.trackIndex)) return false;
    for (const o of this.race.entries) {
      if (o === e || this.out(o)) continue;
      const d = this.ld(o.physics.trackS, p.trackS), lat = Math.abs(o.physics.lateral - p.lateral);
      if (d > 0 && d < 120 && lat < 8) return false; // (the AI's traffic logic looks that far ahead)
      if (Math.abs(d) < 8 && lat < 5.5) return false; // (and keeps a car's width from one alongside: ai.js `beside`, |d| <= 6)
    }
    return true;
  }

  endAlong(k, flipOk) {
    const ep = this.along.get(k);
    if (!ep) return;
    this.along.delete(k);
    if (ep.t < ALONG_MIN || ep.flipped) return;
    this.failed[ep.contact ? 'contact' : 'clean']++;
    this.style(ep.by)[ep.contact ? 'failedContact' : 'failedClean']++;
  }

  /** The class of a pass by `by` on `of`, and where it happens, as it happens. */
  classify(by, of, touched) {
    const { race, P } = this, flags = race.flags;
    const p = of.physics;
    let cls;
    if (race.sinceGreen < START_S) cls = 'start';
    else if (Math.abs(by.progress - of.progress) > this.L / 2) cls = 'lapped';
    else if (Math.abs(p.lateral) > P.hwNear(p.trackIndex) + 0.5 || flags.trouble(of) || touched(of, GIFT_S)) cls = 'gift';
    else if (touched(by, CONTACT_S) || touched(of, CONTACT_S)) cls = 'contact';
    else cls = 'clean';
    const s = by.physics.trackS, v = race.line.vAt(s);
    const kind = race.line.vAt(s + 40) < v * 0.93 ? 'brake' : v < 0.75 * this.vMax ? 'corner' : 'straight';
    return { cls, kind, s, by };
  }

  style(e) {
    const n = e?.style?.name?.toLowerCase() ?? 'player';
    return (this.byStyle[n] ??= { real: 0, failedClean: 0, failedContact: 0, passContact: 0 });
  }

  commit({ cls, kind, s, by }) {
    this.passes[cls]++;
    if (cls === 'clean' || cls === 'contact') {
      const st = this.style(by);
      st.real++;
      if (cls === 'contact') st.passContact++;
      this.where[kind]++;
      const b = Math.floor((((s % this.L) + this.L) % this.L) / 100);
      this.spots.set(b, (this.spots.get(b) ?? 0) + 1);
    }
  }

  summary() {
    const top = [...this.spots].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([b, n]) => `s${b * 100}-${b * 100 + 100} ${n}`);
    const laps = Math.max(1, this.race.laps ?? 1);
    return {
      passes: { ...this.passes },
      swaps: this.swaps,
      real: this.passes.clean + this.passes.contact,
      where: { ...this.where },
      top,
      failed: { ...this.failed },
      byStyle: JSON.parse(JSON.stringify(this.byStyle)),
      defends: { ...this.defends },
      stuckBehind: this.stuckBehind,
      stuckBehindPerCarLap: this.stuckBehind / (this.n * laps),
      closePairs: this.closePairs,
      closeStart: this.closeStart,
      start: { ...this.start },
      stopped: { ...this.stopped },
      stateTime: { ...this.stateTime },
    };
  }
}
