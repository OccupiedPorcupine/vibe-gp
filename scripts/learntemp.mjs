globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { racingLine, AIDriver, Entry, LONG_LOOK } = await import('../src/ai.js');
const { AI_PACE_MC } = await import('../src/tracks/aipaceMc.js');
const def = TRACKS.find((t) => t.id === process.argv[2]);
const P = new TrackPath(def), L = P.length, dt = 1 / 120;
const line = racingLine(P);
const lr = AI_PACE_MC[def.id];
line.profile(Float64Array.from(lr.seg), lr.brake);
const car = new CarPhysics(P, P.gridPose(0)); car.damageOn = false; car.wearScale = Math.min(1, 10000 / L);
const e = new Entry({ physics: car, gridS: -11 });
e.driver = new AIDriver(e, line, { pace: +(process.env.PACE ?? 1.02), reaction: 0, look: LONG_LOOK }); e.driver.rand = () => 0.5;
const B = Math.ceil(L / 100), mn = Array(B).fill(0), lo = Array(B).fill(1e9), hi = Array(B).fill(-1e9), n = Array(B).fill(0);
let t = 0, fr = 0;
while (t < Math.max(800, 2 * L / 20)) {
  car.step(e.driver.drive([e], 10, dt), dt); e.track(L, t); t += dt; fr++;
  if (e.progress >= 2 * L) break;
  if (e.progress >= L && fr % 30 === 0) {
    const b = Math.min(B - 1, Math.floor(car.trackS / 100)), T = car.wheels.map((w) => w.temp), m = Math.min(...T);
    mn[b] += m; lo[b] = Math.min(lo[b], m); hi[b] = Math.max(hi[b], Math.max(...T)); n[b]++;
  }
}
console.log(JSON.stringify({ id: def.id, L: Math.round(L), fuel: car.fuel, comp: car.compound.letter, bins: mn.map((x, b) => n[b] ? [b * 100, +(x / n[b]).toFixed(0), +lo[b].toFixed(0), +hi[b].toFixed(0)] : null) }));
