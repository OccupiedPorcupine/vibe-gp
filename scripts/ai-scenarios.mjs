// Scripted two-car overtaking scenarios (issue #156): a faster car starts a few metres behind a slower one,
// both on the racing line at the speed it has there, and drives into a braking zone, along a straight or
// through a corner. Every trial is deterministic for its settings; what changes between trials is the spot,
// the gap, the pace difference, the faster car's driving style and the seed (the drivers' small pace variation).
//
//   node scripts/ai-scenarios.mjs [track ...]            (default: spa monaco suzuka interlagos montreal hungaroring)
//   node scripts/ai-scenarios.mjs --level hard --gaps 15,40 --styles aggressive,balanced,smooth --seeds 2
//   node scripts/ai-scenarios.mjs --compare              this tree against fork/main (a temporary worktree), same trials
//   node scripts/ai-scenarios.mjs --out f.json           also write the trials (with the settings and git sha) to a file
//   node scripts/ai-scenarios.mjs --json                 one RESULT line per trial, in this process (what the tracks' child processes print)
//   --jobs 8                                             tracks run in parallel child processes (a track is one process)
//   node scripts/ai-scenarios.mjs --debug spa            list the defender's moves, trial by trial (to see what the counter reads)
//
// Spots, from the racing line's speed profile (src/ai.js racingLine): "braking" is the end of one of the two longest straights
// into its braking zone (start 250 m before the zone, judged 220 m after its start); "straight" is the run along that
// straight alone (a pass on the tow, no braking zone in it); "corner" is a medium-speed corner (apex 90-160 km/h) with its
// approach (starts 300-700 m before the apex on a straight bit of the line, judged 120 m after it).
//
// "lap" is a whole lap from the same start as "braking": the passes on it can come anywhere (the where is in the race counters).
// A trial ends when both cars are past the end of the spot, or after the time limit. Outcomes:
//   pass         the faster car is ahead by over 3 m at the end, no contact between the two
//   pass+contact the same after a touch
//   no pass      the slower car is still ahead, no contact
//   contact      still behind after a touch
//   off          either car left the track for over 1 s or hit a wall hard (wallHit over 0.35)
// The slower car runs at the level's mid-field pace (LEVELS.top - 0.03), the faster at that plus a delta (--deltas).
// plus, per trial, the counters of scripts/race-metrics.mjs (failed attempts, defend moves, time stuck behind).
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };

const root = resolve(import.meta.dirname, '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const valueFlags = new Set(['level', 'gaps', 'styles', 'seeds', 'deltas', 'ref', 'out', 'jobs']);
const positional = argv.filter((a, i) => !a.startsWith('--') && !valueFlags.has(argv[i - 1]?.slice(2)));
const level = opt('level', 'normal');
const TRACK_IDS = positional.length ? positional : ['spa', 'monaco', 'suzuka', 'interlagos', 'montreal', 'hungaroring'];
const GAPS = opt('gaps', '15,40').split(',').map(Number);
const STYLE_NAMES = opt('styles', 'aggressive,balanced,smooth').split(',');
const SEEDS = +opt('seeds', 2);
const JOBS = +opt('jobs', 8);
const SETTLE = 1; // s the cars drive before a trial is measured
const DELTAS = opt('deltas', '0.01,0.025').split(',').map(Number); // the faster car's pace over the slower's (neighbouring teams differ by LEVELS.spread, 0.004-0.005)


async function main() {
  const { TRACKS } = await import('../src/tracks/index.js');
  const { TrackPath } = await import('../src/trackPath.js');
  const { CarPhysics } = await import('../src/physics.js');
  const { TEAMS } = await import('../src/teams.js');
  const { Race, AIDriver, CONTACTS, LEVELS, STYLES } = await import('../src/ai.js');
  const { RaceMetrics } = await import('./race-metrics.mjs');
  const results = [];

  for (const id of TRACK_IDS) {
    const def = TRACKS.find((t) => t.id === id);
    const P = new TrackPath(def);
    const spots = spotsOf(P);
    const lv = LEVELS[level] ?? LEVELS.normal;
    const sound = spots.filter((spot) => {
      // a spot where a car alone leaves the road (or hits a wall) after being put down on the line says nothing about overtaking
      const pa = lv.top - 0.03, pb = pa + Math.max(...DELTAS);
      const probe = trial({ P, def, spot, gap: spot.kind === 'lap' ? 600 : 1200, style: 'balanced', paceA: pa, paceB: pb, seed: 1 });
      if (probe.out.outcome === 'off') { console.error(`dropped ${id} ${spot.kind} at s ${Math.round(spot.s0)}: ${probe.out.why}, even alone`); return false; }
      return true;
    });
    for (const spot of sound) for (const gap of GAPS) for (const sty of STYLE_NAMES) for (const delta of DELTAS) for (let seed = 1; seed <= SEEDS; seed++) {
      const pa = lv.top - 0.03, pb = pa + delta;
      const r = trial({ P, def, spot, gap, style: sty, paceA: pa, paceB: pb, seed });
      results.push({ track: id, kind: spot.kind, s0: Math.round(spot.s0), gap, style: sty, delta, seed, ...r.out });
      if (flag('json')) console.log('RESULT ' + JSON.stringify(results.at(-1)));
    }
  }

  /** The spots of a track from its racing line's speed profile. */
  function spotsOf(P) {
    const race = new Race(P, TEAMS[TEAMS.length - 1], new CarPhysics(P, P.gridPose(0)), TEAMS, { opponents: 1, laps: 3, level, seed: 1, chaos: 0 });
    const line = race.line, L = P.length, step = 5, n = Math.floor(L / step);
    const v = Array.from({ length: n }, (_, i) => line.vAt(i * step));
    const at = (i) => v[((i % n) + n) % n];
    const zones = [];
    for (let i = 0; i < n; i++) {
      let local = true;
      for (let k = -8; k <= 8; k++) if (at(i + k) > at(i)) local = false;
      if (!local) continue;
      let low = Infinity, lowAt = i;
      for (let k = 1; k <= 40; k++) if (at(i + k) < low) { low = at(i + k); lowAt = i + k; }
      const drop = at(i) - low;
      if (drop < 25) continue;
      let back = 0;
      while (back < 300 && at(i - back - 1) >= 0.92 * at(i)) back++;
      if (zones.length && i * step - zones.at(-1).sB < 150) { if (drop > zones.at(-1).drop) zones[zones.length - 1] = { sB: i * step, drop, low, apex: lowAt * step, straight: back * step }; continue; }
      zones.push({ sB: i * step, drop, low, apex: lowAt * step, straight: back * step });
    }
    const out = [];
    const longest = [...zones].sort((a, b) => b.straight - a.straight);
    for (const z of longest.slice(0, 2)) if (z.straight >= 250) out.push({ kind: 'braking', s0: z.sB - 250, end: z.sB + 220, zone: z });
    const lz = longest[0];
    if (lz && lz.straight >= 450) out.push({ kind: 'straight', s0: lz.sB - Math.min(lz.straight, 800), end: lz.sB - 20, zone: lz });
    if (lz) out.push({ kind: 'lap', s0: lz.sB - 250, end: lz.sB - 250 + L * 0.98, zone: lz });
    const medium = zones.filter((z) => z.low >= 25 && z.low <= 45).sort((a, b) => b.drop - a.drop);
    for (const z of medium.slice(0, 2)) {
      // start on a straight bit of the line (a car put down mid-corner starts it out of balance)
      let s0 = null;
      for (let d = 300; d <= 700 && s0 === null; d += 10) if (line.curvAt(z.apex - d, 80) < 0.002) s0 = z.apex - d;
      if (s0 !== null) out.push({ kind: 'corner', s0, end: z.apex + 120, zone: z });
    }
    return out.map((o) => ({ ...o, s0: ((o.s0 % L) + L) % L, len: o.end - o.s0, L }));
  }

  /** One trial: the faster car (B) gap m behind the slower (A) at s0, both at the speed the line has there. */
  function trial({ P, def, spot, gap, style, paceA, paceB, seed }) {
    const player = new CarPhysics(P, P.gridPose(0));
    const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: 1, laps: 4, level, seed, chaos: 0 });
    const lv = LEVELS[level] ?? LEVELS.normal;
    const A = race.entries.find((e) => !e.isPlayer), B = race.player;
    const quiet = (st) => ({ ...st, mistakes: 0 }); // no random mistakes: what is measured is the racecraft
    const driver = (e, pace, st, sd) => {
      e.driver = new AIDriver(e, race.line, { pace, look: lv.look, margin: lv.brake, reaction: 0, seed: sd, style: quiet(st) });
      e.driver.race = race;
      e.driver.resets = false;
      e.driver.considerPit = () => {}; // no stops: this is a duel
    };
    driver(A, paceA, STYLES.balanced, 100 + seed);
    driver(B, paceB, STYLES[style], 200 + seed);
    // on the line, at its speed there (the faster car at its own pace)
    const place = (e, s, pace) => {
      const pose = P.poseAt(s, race.line.latAt(s)), v = race.line.vAt(s) * pace;
      const q = P.poseAt(s + 2, race.line.latAt(s + 2));
      pose.yaw = Math.atan2(q.x - pose.x, q.z - pose.z); // along the line, not the centreline
      e.physics.reset(pose);
      e.physics.speed = v;
      e.physics.vel = { x: Math.sin(pose.yaw) * v, z: Math.cos(pose.yaw) * v };
      for (const w of e.physics.wheels) w.omega = v / w.r; // rolling, not locked
      e.progress = P.length + s; // on lap 2, clear of the start / finish handling
      e.lap = 1;
      e.prevS = null;
      e.stamps = [];
      e.driver.stintFrom = e.progress;
      e.driver.planLap = 1; // no pit decision this lap
    };
    race.sinceGreen = 60;
    race.time = 60;
    // the faster car closes on the slower during the settle second: start that much further back so `gap` holds at s0
    const closing = (race.line.vAt(spot.s0) * (paceB - paceA)) * SETTLE;
    place(A, spot.s0 + gap + 5, paceA);
    place(B, spot.s0 - closing, paceB);
    race.rank();
    const dt = 1 / 120, L = P.length;
    for (let k = 0; k < SETTLE * 120; k++) { // let the cars settle on the road, unmeasured
      B.physics.step(B.driver.drive(race.entries, race.sinceGreen, dt), dt);
      race.stepAI(false, dt, { resets: false, safetyCar: false });
    }
    const before = { touches: CONTACTS.touches, hard: CONTACTS.hard };
    const metrics = new RaceMetrics(race, CONTACTS);
    const tMax = Math.max(20, (spot.len / 30) * 1.6);
    let t = 0, offT = 0, crashed = false, offWho = '';
    const along = (e) => (((e.physics.trackS - spot.s0) % L) + L) % L;
    while (t < tMax) {
      B.physics.step(B.driver.drive(race.entries, race.sinceGreen, dt), dt); // (the player's car is driven here, as ai-check does)
      race.stepAI(false, dt, { resets: false, safetyCar: false });
      t += dt;
      metrics.step(dt, false);
      for (const e of [A, B]) {
        const p = e.physics;
        if (Math.abs(p.lateral) > P.hwNear(p.trackIndex) + 1.5) { offT += dt / 2; if (offT > 1 && !offWho) offWho = `${e === A ? 'A' : 'B'} off at ${along(e).toFixed(0)}`; }
        if (p.wallHit > 0.35) { crashed = true; offWho ||= `${e === A ? 'A' : 'B'} wall at ${along(e).toFixed(0)}`; }
      }
      if (flag('trace') && Math.round(t * 120) % 60 === 0) console.log(`  t ${t.toFixed(1)} A s ${along(A).toFixed(0)} v ${A.physics.speed.toFixed(1)} lat ${A.physics.lateral.toFixed(1)} | B s ${along(B).toFixed(0)} v ${B.physics.speed.toFixed(1)} lat ${B.physics.lateral.toFixed(1)} | line v ${race.line.vAt(A.physics.trackS).toFixed(1)} Apit ${A.driver.pit ? JSON.stringify(A.driver.pit).slice(0, 40) : '-'} Bpit ${B.driver.pit ? 'y' : '-'} ${A.physics.surface} ${B.physics.surface}`);
      if (along(A) > spot.len && along(B) > spot.len) break;
    }
    const touches = CONTACTS.touches - before.touches, hard = CONTACTS.hard - before.hard;
    const lead = ((((B.physics.trackS - A.physics.trackS) % L) + 1.5 * L) % L) - L / 2; // > 0: B ahead
    const passed = lead > 3;
    const off = offT > 1 || crashed;
    const outcome = off ? 'off' : passed ? (touches ? 'pass+contact' : 'pass') : touches ? 'contact' : 'no pass';
    const m = metrics.summary();
    return { out: { outcome, why: off ? offWho : undefined, touches, hard, time: +t.toFixed(1), lead: +lead.toFixed(1), failed: m.failed.clean + m.failed.contact, defendMoves: m.defends.moves, defendBraking: m.defends.braking, steered: m.defends.steered, steeredBraking: m.defends.steeredBraking, stuck: +m.stuckBehind.toFixed(1) } };
  }
}

// ---- tracks as parallel child processes ----
function childArgs() { return argv.filter((a, i) => !['--compare', '--json', '--out'].includes(a) && argv[i - 1] !== '--out'); }
function collect(jobs) {
  // jobs: [{ dir, track, arm }]; resolves with the rows of every job, tagged with its arm
  return new Promise((done) => {
    const rows = [];
    let next = 0, running = 0, finished = 0;
    const launch = () => {
      while (running < JOBS && next < jobs.length) {
        const job = jobs[next++];
        running++;
        const a = childArgs().filter((x) => !TRACK_IDS.includes(x));
        const p = spawn('node', ['scripts/ai-scenarios.mjs', '--json', job.track, ...a], { cwd: job.dir });
        let out = '';
        p.stdout.on('data', (d) => (out += d));
        p.stderr.on('data', (d) => { const t = String(d).split('\n').filter((l) => l.startsWith('dropped ')).join('\n'); if (t) process.stderr.write(`\n${t}\n`); });
        p.on('close', () => {
          running--;
          finished++;
          for (const l of out.split('\n')) if (l.startsWith('RESULT ')) rows.push({ arm: job.arm, ...JSON.parse(l.slice(7)) });
          process.stderr.write(`\r${finished}/${jobs.length} tracks   `);
          if (finished === jobs.length) { process.stderr.write('\n'); done(rows); } else launch();
        });
      }
    };
    launch();
  });
}

async function single() {
  const rows = await collect(TRACK_IDS.map((track) => ({ dir: root, track, arm: 'this' })));
  report(rows);
  const out = opt('out', null);
  if (out) {
    const { writeFileSync } = await import('node:fs');
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    writeFileSync(out, JSON.stringify({ meta: { sha, date: new Date().toISOString().slice(0, 10), settings: { level, tracks: TRACK_IDS, gaps: GAPS, styles: STYLE_NAMES, seeds: SEEDS, deltas: DELTAS } }, rows }) + '\n');
    console.log(`wrote ${out}: ${rows.length} trials at ${sha}`);
  }
}

// ---- the table ----
function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + z * z / (4 * n * n));
  return [(c - w) / d, (c + w) / d];
}
const pct = (x) => `${(x * 100).toFixed(0)}%`;
function summarize(rows) {
  const n = rows.length, c = (o) => rows.filter((r) => r.outcome === o).length;
  return { n, pass: c('pass'), passContact: c('pass+contact'), noPass: c('no pass'), contact: c('contact'), off: c('off'), failed: rows.reduce((s, r) => s + r.failed, 0) / n, moves: rows.reduce((s, r) => s + r.steered, 0) / n, braking: rows.reduce((s, r) => s + r.steeredBraking, 0) / n, stuck: rows.reduce((s, r) => s + r.stuck, 0) / n };
}
function report(rows) {
  const line = (name, rs) => {
    const s = summarize(rs), [lo, hi] = wilson(s.pass + s.passContact, s.n), [clo, chi] = wilson(s.pass, s.n);
    console.log(`${name.padEnd(22)} n ${String(s.n).padStart(4)}  clean pass ${pct(s.pass / s.n).padStart(4)} (${pct(clo)}-${pct(chi)})  pass+contact ${pct(s.passContact / s.n).padStart(4)}  no pass ${pct(s.noPass / s.n).padStart(4)}  contact ${pct(s.contact / s.n).padStart(4)}  off ${pct(s.off / s.n).padStart(4)}  | any pass ${pct((s.pass + s.passContact) / s.n)} (${pct(lo)}-${pct(hi)})  failed ${s.failed.toFixed(2)}  steered toward attacker ${s.moves.toFixed(2)} (${s.braking.toFixed(2)} braking)  stuck ${s.stuck.toFixed(1)} s`);
  };
  console.log(`${rows.length} trials, level ${level}: ${TRACK_IDS.length} tracks, gaps ${GAPS.join('/')} m, styles ${STYLE_NAMES.join('/')}, pace deltas ${DELTAS.join('/')}, ${SEEDS} seeds`);
  line('all', rows);
  console.log('by kind');
  for (const k of ['braking', 'straight', 'corner', 'lap']) if (rows.some((r) => r.kind === k)) line(`  ${k}`, rows.filter((r) => r.kind === k));
  console.log('by faster car\'s style');
  for (const s of STYLE_NAMES) line(`  ${s}`, rows.filter((r) => r.style === s));
  console.log('by gap');
  for (const g of GAPS) line(`  ${g} m`, rows.filter((r) => r.gap === g));
  console.log('by track');
  for (const t of TRACK_IDS) line(`  ${t}`, rows.filter((r) => r.track === t));
}

// ---- this tree against another version: the same trials, both processes at once ----
async function compare() {
  const ref = opt('ref', 'fork/main');
  execFileSync('git', ['fetch', '-q', ref.split('/')[0], ref.split('/').slice(1).join('/')], { cwd: root, stdio: 'ignore' });
  const dir = join(tmpdir(), `ai-scenarios-${process.pid}`);
  execFileSync('git', ['worktree', 'add', '-q', '--detach', dir, ref], { cwd: root });
  try {
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
    for (const f of ['ai-scenarios.mjs', 'race-metrics.mjs']) copyFileSync(join(root, 'scripts', f), join(dir, 'scripts', f));
    const all = await collect([...TRACK_IDS.flatMap((track) => [{ dir, track, arm: 'base' }, { dir: root, track, arm: 'this' }])]);
    const base = all.filter((r) => r.arm === 'base'), mine = all.filter((r) => r.arm === 'this');
    console.log(`${mine.length} trials each, this tree against ${ref}, level ${level}`);
    const rate = (rows, f) => rows.filter(f).length;
    const row = (name, f) => {
      const x = rate(base, f), y = rate(mine, f), n1 = base.length, n2 = mine.length, p = (x + y) / (n1 + n2);
      const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)), z = se > 0 ? (y / n2 - x / n1) / se : 0;
      const verdict = Math.abs(z) > 3 ? `CLEARLY ${z > 0 ? 'UP' : 'DOWN'}` : Math.abs(z) > 1.96 ? `${z > 0 ? 'up' : 'down'} (possible)` : 'within noise';
      console.log(`${name.padEnd(24)} ${pct(x / n1).padStart(5)} → ${pct(y / n2).padStart(5)}   z ${z.toFixed(1).padStart(5)}   ${verdict}`);
    };
    for (const kind of [null, 'braking', 'straight', 'corner', 'lap']) {
      const sel = (f) => (r) => (!kind || r.kind === kind) && f(r);
      const tag = kind ?? 'all';
      row(`${tag}: clean pass`, sel((r) => r.outcome === 'pass'));
      row(`${tag}: pass + contact`, sel((r) => r.outcome === 'pass+contact'));
      row(`${tag}: no pass`, sel((r) => r.outcome === 'no pass'));
      row(`${tag}: contact (no pass)`, sel((r) => r.outcome === 'contact'));
      row(`${tag}: off`, sel((r) => r.outcome === 'off'));
    }
  } finally {
    execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: root });
  }
}

if (flag('compare')) await compare();
else if (flag('json') || flag('debug') || flag('trace')) await main();
else await single();
