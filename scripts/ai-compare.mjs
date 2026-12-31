// Many seeds × tracks of the headless AI race, and the comparison of two versions with noise bands (issue #156).
//
//   node scripts/ai-compare.mjs                    this tree against fork/main, run back to back (the default)
//   node scripts/ai-compare.mjs run --out ai-baseline/normal.json     only run this tree and write the rows
//   node scripts/ai-compare.mjs --baseline ai-baseline/normal.json    compare against a stored run, not a fresh main
//   node scripts/ai-compare.mjs power ai-baseline/normal.json         how many races a change of ±X% needs, from a run
//
// Options (flags or env): --level normal|easy|hard|expert (LEVEL)  --tracks spa,monaco,... or spa:2,... for 2 laps (TRACKS)
//   --seeds 12 (SEEDS: seeds 1..N)  --laps 3 (LAPS)  --opponents 10 (OPPONENTS)  --chaos 0.4 (CHAOS)  --jobs 8 (JOBS)
//   --ref fork/main (the version compared against)  --noresets (NORESETS=1)  --sc 0 (no safety car)
//
// Every race is scripts/ai-check.mjs with JSON=1. A comparison runs both versions' races interleaved (A, B, A, B ...) over
// the same seeds and tracks, so machine drift hits both alike, and runs the harness of THIS tree against the other version's
// src (a temporary git worktree of --ref), so both are measured by the same counters. The tables show, per metric, the
// mean per race of each version, the difference with a 95% interval (Welch), and whether it is outside the noise. Rare
// counts (hard contacts, launches ...) are compared as totals over all races (a Poisson z).
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, symlinkSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const argv = process.argv.slice(2);
const mode = ['run', 'power'].includes(argv[0]) ? argv.shift() : 'compare';
const opt = (name, env, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? '1' : argv[i + 1]) : process.env[env] ?? def;
};
const level = opt('level', 'LEVEL', 'normal');
const TRACKS = opt('tracks', 'TRACKS', 'spa,monaco,suzuka,interlagos,montreal,hungaroring,singapore,nordschleife:2').split(',');
const SEEDS = +opt('seeds', 'SEEDS', 12);
const LAPS = +opt('laps', 'LAPS', 3);
const OPP = +opt('opponents', 'OPPONENTS', 10);
const CHAOS = +opt('chaos', 'CHAOS', 0.4);
const JOBS = +opt('jobs', 'JOBS', 8);
const REF = opt('ref', 'REF', 'fork/main');
const BASELINE = opt('baseline', 'BASELINE', null);
const OUT = opt('out', 'OUT', null);
const noresets = opt('noresets', 'NORESETS', '') !== '';
const sc = opt('sc', 'SC', '1');
const settings = { level, tracks: TRACKS, seeds: SEEDS, laps: LAPS, opponents: OPP, chaos: CHAOS, noresets, sc };

// ---- metrics: how to read a RESULT row, and which way is better (+1 higher, -1 lower, 0 neither) ----
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const METRICS = [
  // racecraft
  ['real passes', (r) => r.real, +1, 'racecraft'],
  ['  clean', (r) => r.passes.clean, +1],
  ['  with contact', (r) => r.passes.contact, -1],
  ['gifts', (r) => r.passes.gift, 0],
  ['swaps (pass and re-pass)', (r) => r.swaps, -1],
  ['start-scrum passes', (r) => r.passes.start, 0],
  ['failed attempts', (r) => sum(r.failed), 0],
  ['  of them with contact', (r) => r.failed.contact, -1],
  ['defend moves (car moved)', (r) => r.defends.moves, 0],
  ['  in a braking zone', (r) => r.defends.braking, -1],
  ['steered toward attacker', (r) => r.defends.steered, 0],
  ['  in a braking zone', (r) => r.defends.steeredBraking, -1],
  ['stuck behind (s per car-lap)', (r) => r.stuckBehind, -1],
  // regression metrics
  ['car-to-car touches', (r) => r.touches, -1, 'contacts'],
  ['  in the first 15 s', (r) => r.startTouches ?? 0, -1],
  ['close car pairs (pair-s within 1 s)', (r) => r.closePairs ?? 0, 0],
  ['touches per 100 close pair-s', (r) => (r.closePairs ? (100 * r.touches) / r.closePairs : 0), -1],
  ['  rear-end touches', (r) => r.rear ?? 0, -1],
  ['hard contacts', (r) => r.hard, -1, null, true],
  ['  of them rear-end', (r) => r.rearHard ?? 0, -1],
  ['launches', (r) => r.launches, -1, null, true],
  ['wall touch frames', (r) => r.wallTouch, -1, 'walls'],
  ['wall hit frames', (r) => r.wallHit, -1],
  ['pinned runs', (r) => r.pinned, -1, null, true],
  ['stopped dead (runs)', (r) => r.stopped.runs, -1, null, true],
  ['stopped dead (s)', (r) => r.stopped.time, -1],
  ['respawns', (r) => r.respawns, -1],
  ['retirements', (r) => r.retired, -1, null, true],
  ['off track (s, all cars)', (r) => r.offTime, -1],
  ['punctures + wheels lost', (r) => r.punctures + r.wheels, -1, null, true],
  ['braking boards broken', (r) => r.boards ?? 0, -1, null, true],
  // the race
  ['pit stops', (r) => r.stops, 0, 'race'],
  ['pit-lane wall frames', (r) => r.pitWall, -1, null, true],
  ['pit-lane wall touch frames', (r) => r.pitTouch, -1, null, true],
  ['cars at 95%+ wear', (r) => r.worn95 ?? 0, -1, null, true],
  ['wear at a stop (mean)', (r) => r.stopWearMean ?? 0, 0, null],
  ['wear at a stop (worst)', (r) => r.stopWearMax ?? 0, -1, null],
  ['one-stop cars', (r) => r.oneStop ?? 0, 0, null],
  ['two-or-more-stop cars', (r) => r.twoStop ?? 0, 0, null],
  ['respawns on the way into the lane', (r) => r.enterResp ?? 0, -1, null, true],
  ['pit lane time (s a stop)', (r) => r.pitLaneTime ?? 0, 0, null],
  ['pit queue (s waiting for the box)', (r) => r.pitQueue ?? 0, -1, null],
  ['missed boxes (overshot)', (r) => r.missedBox ?? 0, -1, null, true],
  ['abandoned stops', (r) => r.abandoned ?? 0, -1, null, true],
  ['pit-lane car contacts', (r) => r.pitContacts ?? 0, -1, null, true],
  ['unsafe releases', (r) => r.pitUnsafe ?? 0, -1, null, true],
  ['yellows', (r) => r.yellows, 0],
  ['safety cars', (r) => r.safetyCars, 0, null, true],
  ['fastest lap (s)', (r) => r.best, -1],
  ['race time (s)', (r) => r.time, 0],
];

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const variance = (a) => (a.length > 1 ? a.reduce((x, y) => x + (y - mean(a)) ** 2, 0) / (a.length - 1) : 0);
const fmt = (x, d = 2) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(d));

// ---- run races ----
function poolRun(jobs, onDone) {
  return new Promise((done) => {
    let next = 0, running = 0, finished = 0;
    const launch = () => {
      while (running < JOBS && next < jobs.length) {
        const job = jobs[next++];
        running++;
        const [track, lapsOverride] = job.track.split(':');
        const env = { ...process.env, SEED: String(job.seed), CHAOS: String(CHAOS), JSON: '1', SC: sc, ...(noresets ? { NORESETS: '1' } : {}) };
        const p = spawn('node', [join(job.dir, 'scripts/ai-check.mjs'), track, lapsOverride ?? String(LAPS), String(OPP), level], { cwd: job.dir, env });
        let out = '', err = '';
        p.stdout.on('data', (d) => (out += d));
        p.stderr.on('data', (d) => (err += d));
        p.on('close', () => {
          running--;
          finished++;
          const line = out.split('\n').find((l) => l.startsWith('RESULT '));
          job.result = line ? JSON.parse(line.slice(7)) : null;
          if (!job.result) console.error(`\nno result: ${job.arm} ${job.track} seed ${job.seed}\n${err.split('\n').filter((l) => !/Warning|trace-warnings/.test(l)).slice(0, 6).join('\n')}`);
          onDone(job, finished, jobs.length);
          if (finished === jobs.length) done();
          else launch();
        });
      }
    };
    launch();
  });
}

/** Header of a run: warn, loudly, when a version's learned profiles are not on its tracks' geometry (scripts/geo-check.mjs; older versions have no check). */
function geoWarnings(arms) {
  for (const arm of arms) {
    if (!existsSync(join(arm.dir, 'scripts/geo-check.mjs'))) continue;
    try { execFileSync(process.execPath, ['scripts/geo-check.mjs', ...TRACKS.map((t) => t.split(':')[0])], { cwd: arm.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (e) { console.log(`\n!!! STALE PROFILES in ${arm.name} (${arm.dir}): its learned profiles are not on its tracks' geometry, so its laps are not comparable\n${String(e.stdout).split('\n').filter((l) => l.startsWith('FAIL')).join('\n')}\n`); }
  }
}

async function runSet(arms) {
  geoWarnings(arms);
  const jobs = [];
  for (const track of TRACKS) for (let seed = 1; seed <= SEEDS; seed++) for (const arm of arms) jobs.push({ arm: arm.name, dir: arm.dir, track, seed });
  const t0 = Date.now();
  await poolRun(jobs, (job, n, total) => process.stderr.write(`\r${n}/${total} races, ${((Date.now() - t0) / 1000).toFixed(0)} s   `));
  process.stderr.write('\n');
  const rows = {};
  for (const arm of arms) rows[arm.name] = jobs.filter((j) => j.arm === arm.name && j.result).map((j) => j.result);
  return rows;
}

// ---- version bookkeeping ----
function srcHash(dir) {
  const h = createHash('sha1');
  for (const f of execFileSync('git', ['ls-files', 'src', 'package.json'], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean)) {
    if (/\.(css|png|jpg|svg|woff2?|mp3|ogg|wav)$/.test(f)) continue;
    h.update(f).update(readFileSync(join(dir, f)));
  }
  return h.digest('hex').slice(0, 12);
}
const gitSha = (dir, ref = 'HEAD') => execFileSync('git', ['rev-parse', '--short', ref], { cwd: dir, encoding: 'utf8' }).trim();

function worktree(ref) {
  const dir = join(tmpdir(), `ai-compare-${process.pid}`);
  execFileSync('git', ['worktree', 'add', '-q', '--detach', dir, ref], { cwd: root });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules')); // (src imports three)
  // this tree's harness against the other version's src: both are measured by the same counters
  for (const f of ['ai-check.mjs', 'race-metrics.mjs']) copyFileSync(join(root, 'scripts', f), join(dir, 'scripts', f));
  return dir;
}

// ---- statistics ----
function compareMetric(a, b, rare) {
  // a: the baseline's per-race values, b: this version's
  const ma = mean(a), mb = mean(b), d = mb - ma;
  let se, z;
  if (rare) { // totals over all races, equal exposure: (x - y) / sqrt(x + y)
    const x = a.reduce((s, v) => s + v, 0), y = b.reduce((s, v) => s + v, 0);
    z = x + y > 0 ? (y - x) / Math.sqrt(x + y) * Math.sqrt(a.length / b.length) : 0;
    se = z !== 0 ? Math.abs(d / z) : Math.sqrt((variance(a) / a.length) + (variance(b) / b.length));
  } else {
    se = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
    z = se > 0 ? d / se : 0;
  }
  return { ma, mb, d, lo: d - 1.96 * se, hi: d + 1.96 * se, z, rel: ma !== 0 ? d / ma : NaN };
}

function printComparison(A, B, nameA, nameB) {
  console.log(`\n${nameB} against ${nameA}: ${B.length} / ${A.length} races (${TRACKS.length} tracks × ${SEEDS} seeds, ${[...new Set(TRACKS.map((t) => t.split(':')[1] ?? LAPS))].join('/')} laps, ${OPP} opponents, ${level}, chaos ${CHAOS})`);
  console.log(`${'metric'.padEnd(30)} ${nameA.padStart(9)} ${nameB.padStart(9)}   difference (95% interval)           verdict`);
  let tested = 0, outside = 0, clearly = 0;
  for (const [name, get, good, head, rare] of METRICS) {
    if (head) console.log(`-- ${head}`);
    const a = A.map(get).filter((x) => x !== null && x !== undefined && !Number.isNaN(x)), b = B.map(get).filter((x) => x !== null && x !== undefined && !Number.isNaN(x));
    if (!a.length || !b.length) continue;
    const c = compareMetric(a, b, rare);
    const out = Math.abs(c.z) > 1.96, sure = Math.abs(c.z) > 3;
    tested++;
    if (out) outside++;
    if (sure) clearly++;
    const pct = Number.isFinite(c.rel) ? `${c.rel >= 0 ? '+' : ''}${(c.rel * 100).toFixed(0)}%` : '';
    const word = c.d > 0 ? 'UP' : 'DOWN', judged = good === 0 ? '' : (c.d > 0) === (good > 0) ? ' (better)' : ' (worse)';
    const verdict = !out ? 'within noise' : sure ? `CLEARLY ${word}${judged}` : `${word.toLowerCase()}${judged} (possible)`;
    console.log(`${name.padEnd(30)} ${fmt(c.ma).padStart(9)} ${fmt(c.mb).padStart(9)}   ${(`${c.d >= 0 ? '+' : ''}${fmt(c.d)} (${fmt(c.lo)} .. ${fmt(c.hi)}) ${pct}`).padEnd(34)} ${verdict}${rare ? '  [total over all races]' : ''}`);
  }
  console.log(`\n${tested} metrics tested: about ${(tested * 0.05).toFixed(1)} of them show as outside the noise (|z| > 1.96) by chance alone. "CLEARLY" is |z| > 3 (about ${(tested * 0.0027).toFixed(2)} by chance); treat a lone "possible" as noise unless it is the metric the change aims at or it shows at more than one level or seed set. ${outside} outside the noise here, ${clearly} clearly.`);
  // by track: real passes and touches
  console.log(`\nby track (mean per race, ${nameA} → ${nameB}): real passes | touches | hard contacts (total) | wall touch frames`);
  for (const t of TRACKS.map((x) => x.split(':')[0])) {
    const a = A.filter((r) => r.track === t), b = B.filter((r) => r.track === t);
    if (!a.length || !b.length) continue;
    const m = (rows, f) => mean(rows.map(f));
    const tot = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
    console.log(`  ${t.padEnd(13)} ${fmt(m(a, (r) => r.real))} → ${fmt(m(b, (r) => r.real))} | ${fmt(m(a, (r) => r.touches))} → ${fmt(m(b, (r) => r.touches))} | ${tot(a, (r) => r.hard)} → ${tot(b, (r) => r.hard)} | ${fmt(m(a, (r) => r.wallTouch))} → ${fmt(m(b, (r) => r.wallTouch))}`);
  }
  // by the style of the car that went for it (passer / attacker): per race, base -> this (rows from before byStyle count as 0)
  const styles = ['aggressive', 'balanced', 'smooth', 'rookie'];
  if (A.some((r) => r.byStyle) && B.some((r) => r.byStyle)) {
    console.log(`\nby style of the car going for it (per race, ${nameA} → ${nameB}): real passes | failed attempts | of them with contact | passes with contact`);
    for (const st of styles) {
      const g = (rows, f) => mean(rows.map((r) => f(r.byStyle?.[st] ?? {})));
      const row = (f) => `${fmt(g(A, f))} → ${fmt(g(B, f))}`;
      console.log(`  ${st.padEnd(11)} ${row((x) => x.real ?? 0)} | ${row((x) => (x.failedClean ?? 0) + (x.failedContact ?? 0))} | ${row((x) => x.failedContact ?? 0)} | ${row((x) => x.passContact ?? 0)}`);
    }
  }
}

// ---- "power": races per version needed to see a change of ±X% (80% power, 5% significance, unpaired) ----
function printPower(rows) {
  const by = {};
  for (const r of rows) (by[r.track] ??= []).push(r);
  console.log(`races in the run: ${rows.length}; coefficient of variation = pooled within-track sd / overall mean\n${'metric'.padEnd(30)} ${'mean'.padStart(7)} ${'sd'.padStart(7)} ${'CV'.padStart(6)}   races per version for a change of: ±10%  ±15%  ±20%  ±30%  ±50%`);
  for (const [name, get] of METRICS) {
    const all = rows.map(get).filter((x) => x !== null && x !== undefined && !Number.isNaN(x));
    if (!all.length) continue;
    const m = mean(all);
    const sd = Math.sqrt(mean(Object.values(by).map((v) => variance(v.map(get).filter((x) => x !== null && !Number.isNaN(x))))));
    const cv = m !== 0 ? sd / m : Infinity;
    // two groups of n, difference x*m: n = 2 * ((1.96 + 0.84) * sd / (x * m))^2
    const need = (x) => (Number.isFinite(cv) ? Math.ceil(2 * ((2.8 * cv) / x) ** 2) : Infinity);
    console.log(`${name.padEnd(30)} ${fmt(m).padStart(7)} ${fmt(sd).padStart(7)} ${fmt(cv).padStart(6)}   ${[0.1, 0.15, 0.2, 0.3, 0.5].map((x) => String(need(x)).padStart(5)).join(' ')}`);
  }
}

// ---- main ----
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
// the counters themselves (a baseline made with other counters is not comparable)
const harnessHash = () => createHash('sha1').update(readFileSync(join(root, 'scripts/ai-check.mjs'))).update(readFileSync(join(root, 'scripts/race-metrics.mjs'))).digest('hex').slice(0, 12);
function stamp(rows, dir) {
  return { meta: { sha: gitSha(dir), srcHash: srcHash(dir), harness: harnessHash(), date: new Date().toISOString().slice(0, 10), settings, races: rows.length }, rows };
}

if (mode === 'power') {
  const f = argv.find((a) => a.endsWith('.json')) ?? BASELINE;
  printPower(read(f).rows);
} else if (mode === 'run') {
  const rows = (await runSet([{ name: 'this', dir: root }])).this;
  const doc = stamp(rows, root);
  if (OUT) { mkdirSync(dirname(resolve(OUT)), { recursive: true }); writeFileSync(OUT, JSON.stringify(doc) + '\n'); console.log(`wrote ${OUT}: ${rows.length} races at ${doc.meta.sha} (src ${doc.meta.srcHash})`); }
  printPower(rows);
} else if (BASELINE) {
  const base = read(BASELINE);
  const here = srcHash(root);
  if (base.meta.srcHash !== here) {
    let changed = '';
    try { changed = execFileSync('git', ['diff', '--stat', base.meta.sha, '--', 'src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').pop(); } catch {}
    console.log(`WARNING: the baseline (${base.meta.sha}, ${base.meta.date}) is from different src than this tree (${here} against ${base.meta.srcHash}${changed ? `: ${changed}` : ''}). Differences may come from changes other than yours; compare against a fresh main (without --baseline) to be sure.`);
  }
  if (base.meta.harness !== harnessHash()) console.log(`WARNING: the baseline was made with other counters (scripts/ai-check.mjs or race-metrics.mjs changed since: ${base.meta.harness ?? 'unknown'} against ${harnessHash()}). Metrics may not mean the same; refresh it (ai-baseline/README.md) or compare against a fresh main.`);
  // a subset run (fewer tracks or seeds) is compared with the same part of the baseline
  const { tracks: bt, seeds: bs, ...rest } = base.meta.settings, { tracks: tt, seeds: ts, ...mine } = settings;
  if (JSON.stringify(rest) !== JSON.stringify(mine)) console.log(`WARNING: the baseline's settings differ from this run's:\n  baseline ${JSON.stringify(base.meta.settings)}\n  this run ${JSON.stringify(settings)}`);
  base.rows = base.rows.filter((r) => tt.some((t) => t.split(':')[0] === r.track && (t.split(':')[1] ?? String(settings.laps)) === String(r.laps)) && r.seed <= ts);
  const rows = (await runSet([{ name: 'this', dir: root }])).this;
  printComparison(base.rows, rows, `base ${base.meta.sha}`.slice(0, 9), 'this');
} else {
  execFileSync('git', ['fetch', '-q', REF.split('/')[0], REF.split('/').slice(1).join('/')], { cwd: root, stdio: 'ignore' });
  const dir = worktree(REF);
  try {
    const rows = await runSet([{ name: 'base', dir }, { name: 'this', dir: root }]);
    if (OUT) { mkdirSync(dirname(resolve(OUT)), { recursive: true }); writeFileSync(OUT, JSON.stringify({ base: stamp(rows.base, dir), this: stamp(rows.this, root) }) + '\n'); }
    console.log(`base = ${REF} at ${gitSha(dir)}, this = ${gitSha(root)}${execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' }).trim() ? ' + uncommitted changes' : ''}`);
    printComparison(rows.base, rows.this, 'base', 'this');
    // the gate of a refactor: every race the same (ai-check's digest, equal for equal runs of a seed)
    const bd = new Map(rows.base.map((r) => [`${r.track}|${r.seed}`, r.digest]));
    const diff = rows.this.filter((r) => bd.has(`${r.track}|${r.seed}`) && bd.get(`${r.track}|${r.seed}`) !== r.digest);
    console.log(`\ndigests: ${rows.this.length - diff.length} of ${rows.this.length} races identical to base${diff.length ? `; different: ${diff.slice(0, 8).map((r) => `${r.track} seed ${r.seed}`).join(', ')}${diff.length > 8 ? ' ...' : ''}` : ' (bit-identical)'}`);
  } finally {
    execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: root });
  }
}
