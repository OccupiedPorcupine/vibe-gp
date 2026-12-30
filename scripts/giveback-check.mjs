// Give-back under yellow (src/flags.js): a car that owes a place lifts to k× the line's speed
// to let the car behind by (as a player who lifts only so much would: its own give-back
// slowing is set aside, its steering is the AI's). Is the place given back, or penalised?
//
//   node scripts/giveback-check.mjs [k=ai,0.6,0.7,0.8] [tracks=monaco,spa,barcelona] [seeds=1-8]
//   (k may be 'ai': the debtor gives the place back as the AI does, its own slowing and steering)
//
// Each run: at AT s into the race, the first two AI cars on the asphalt one 20-40 m behind the
// other, the one ahead given a debt to the one behind; then RUN s on (the 10 s window, the
// 20 s grace and a little more). Env: AT (default 60), RUN (45), YELLOW=1 forces the yellow on
// round the whole lap (as the #91 runs did; otherwise the cars race on, uncapped), VERBOSE=1.
// The lift: k × the line's speed, but never above k × the fastest the car went in the 10 s before the debt (REACH): on a
// short straight (Monaco's) the line's profile is a speed the car never gets to, so a cap on it never bound there (#226).
// A penalty after the car owed the place had spent CRAWL s or more crawling (under YELLOW.chase × the line's speed) is
// 'lapsed', not 'penalty': it was held up too slow to be given the place, and whether it fell under or over the flags'
// 3 m/s 'stopped' edge (which voids the debt) is chance (#226).
// Exits 1 if the AI's own give-back ('ai') or a lift to 0.7x or below is penalised (a player
// who lifts that clearly has to be given the place back, #114). 0.8x and 0.9x are reported,
// not judged: lifting so little a car can stay ahead through the corners.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace, raceLaps } = await import('../src/ai.js');
const { YELLOW } = await import('../src/flags.js');

const list = (a, d) => (a || d).split(',');
// (k 'ai': the debtor gives the place back as the AI does, its own slowing and steering)
const ks = list(process.argv[2], 'ai,0.6,0.7,0.8').map((k) => (k === 'ai' ? k : Number(k)));
const tracks = list(process.argv[3], 'monaco,spa,barcelona');
const [s0, s1] = (process.argv[4] || '1-8').split('-').map(Number);
const seeds = Array.from({ length: (s1 ?? s0) - s0 + 1 }, (_, i) => s0 + i);
const REACH = 10, CRAWL = +(process.env.CRAWL ?? 3); // s (CRAWL=1e9 switches the crawl rule off)
const AT = +(process.env.AT ?? 60), RUN = +(process.env.RUN ?? 45), forceYellow = process.env.YELLOW === '1', verbose = process.env.VERBOSE === '1';

function run(id, seed, k) {
  const P = new TrackPath(TRACKS.find((t) => t.id === id));
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: +(process.env.OPP ?? 10), laps: raceLaps(5, P.length), seed });
  player.reset(race.playerGrid());
  race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
  race.player.driver.race = race;
  const L = P.length, flags = race.flags;
  const lapDelta = (a, b) => ((((a - b) % L) + 1.5 * L) % L) - L / 2;
  const dt = 1 / 120;
  const recent = new Map(); // entry -> [speed samples every 0.25 s over the last REACH s]
  let sampleAt = 0, crawl = 0, hold = 3.6, debtor = null, owed = null, from = 0, outcome = null, closest = Infinity;
  flags.onEvent = (e, kind, info) => {
    if (!debtor || e !== debtor || info?.other !== owed) return;
    if (kind === 'given' || kind === 'penalty') outcome ??= { kind, after: flags.time - from };
  };
  while (race.time < 60 * 20) {
    const holding = hold > 0;
    hold -= dt;
    if (!debtor && race.time >= sampleAt) {
      sampleAt = race.time + 0.25;
      for (const e of race.entries) {
        const q = recent.get(e) ?? recent.set(e, []).get(e);
        q.push(e.physics.speed);
        if (q.length > REACH * 4) q.shift();
      }
    }
    if (!debtor && race.sinceGreen > AT) {
      const cars = race.order.filter((e) => !e.isPlayer && !e.retired && !e.physics.onPitLane && Math.abs(e.physics.lateral) < P.hwNear(e.physics.trackIndex));
      for (let i = 0; i + 1 < cars.length && !debtor; i++) {
        const gap = lapDelta(cars[i].physics.trackS, cars[i + 1].physics.trackS);
        if (gap > 20 && gap < 40) [debtor, owed] = [cars[i], cars[i + 1]];
      }
      if (debtor) {
        from = flags.time;
        flags.owe.set(debtor, { to: owed, until: flags.time + YELLOW.giveBack, sc: false, pit: false });
        if (forceYellow) flags.yellowAt = () => 0;
      }
      const reach = debtor ? Math.max(...(recent.get(debtor) ?? [0])) : 0;
      if (debtor && k !== 'ai') {
        // its own give-back slowing set aside (the hook, or before it the debt hidden from it) ...
        if ('giveBackSpeed' in debtor.driver) debtor.driver.giveBackSpeed = () => Infinity;
        else {
          const debtsOf = flags.debtsOf.bind(flags);
          flags.debtsOf = (e) => (e === debtor ? [] : debtsOf(e));
        }
        // ... and a lift to k× the line's speed instead, while it owes the place
        const drive = debtor.driver.drive.bind(debtor.driver);
        debtor.driver.drive = (...a) => {
          const c = drive(...a), p = debtor.physics;
          if (!flags.owesTo(debtor, owed)) return c;
          const cap = k * Math.min(race.line.vAt(p.trackS), reach);
          if (p.speed > cap - 0.5) c.throttle = 0;
          if (p.speed > cap + 2) c.brake = Math.max(c.brake, Math.min(1, (p.speed - cap) / 10));
          return c;
        };
      }
    }
    const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    race.stepAI(holding, dt, { resets: false, safetyCar: false });
    // (gone with no 'given' or 'penalty': it lapsed, the car owed it stopped, pitted or in trouble)
    if (debtor && !outcome && !flags.owesTo(debtor, owed)) outcome = { kind: 'lapsed', after: flags.time - from };
    // (or the car owed it is off the track, past where it would bring out a yellow: running wide on its own, which
    // no lift by the car ahead can help, and which Flags.trouble doesn't count while it keeps moving, #216)
    if (debtor && !outcome && Math.abs(owed.physics.lateral) - P.hwNear(owed.physics.trackIndex) > YELLOW.reach) outcome = { kind: 'lapsed', after: flags.time - from };
    if (debtor && !outcome) crawl += owed.physics.speed < YELLOW.chase * race.line.vAt(owed.physics.trackS) ? dt : 0;
    if (debtor) {
      closest = Math.min(closest, lapDelta(debtor.physics.trackS, owed.physics.trackS));
      if (outcome || flags.time - from > RUN) break;
    }
  }
  if (outcome?.kind === 'penalty' && crawl >= CRAWL) outcome = { kind: 'lapsed', after: outcome.after, crawl };
  return { debtor, owed, outcome, closest, gap: debtor ? lapDelta(debtor.physics.trackS, owed.physics.trackS) : NaN };
}

let bad = 0;
console.log(`give-back: lift to k× the line, ${forceYellow ? 'yellow forced on everywhere' : 'no yellow'}, debt at ${AT} s, ${RUN} s on; ${tracks.join(', ')}, seeds ${seeds.join(' ')}`);
for (const k of ks) {
  const n = { given: 0, penalty: 0, lapsed: 0, open: 0, none: 0 }, byTrack = {};
  for (const id of tracks) {
    for (const seed of seeds) {
      const r = run(id, seed, k);
      const kind = !r.debtor ? 'none' : r.outcome?.kind ?? 'open';
      n[kind]++;
      (byTrack[id] ??= { given: 0, penalty: 0, lapsed: 0, open: 0, none: 0 })[kind]++;
      if (verbose) console.log(`  k ${k} ${id} ${seed}: ${r.debtor ? `${r.debtor.team.name} owes ${r.owed.team.name}` : 'no pair'} -> ${kind}${r.outcome ? ` at ${r.outcome.after.toFixed(1)} s` : ''}${r.debtor ? `, ${r.gap.toFixed(0)} m apart at the end` : ''}`);
    }
  }
  if (k === 'ai' || k <= 0.7) bad += n.penalty;
  console.log(`k ${k}: ${n.given} given back, ${n.penalty} penalised${n.lapsed ? `, ${n.lapsed} lapsed (the car owed it stopped, pitted, was in trouble or ran off the track)` : ''}${n.open ? `, ${n.open} still owed` : ''}${n.none ? `, ${n.none} with no pair` : ''}  (${Object.entries(byTrack).map(([t, c]) => `${t} ${c.given}/${c.penalty}`).join(', ')}: given/penalised)`);
}
process.exitCode = bad ? 1 : 0;
