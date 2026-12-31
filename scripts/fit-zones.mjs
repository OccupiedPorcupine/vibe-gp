// Fit the component zones to the car model file (#353 stage 2):
//
//   node scripts/fit-zones.mjs            print the fitted zones
//   node scripts/fit-zones.mjs --write    write them to src/carZones.js (the committed data)
//   node scripts/fit-zones.mjs --check    fail if src/carZones.js has drifted from the file by more than 4 mm
//
// A zone is the bounding box of one top-level node of public/models/car-2026.glb (each node is a
// car.parts id: src/carParts.js), in the game's car frame: x forward from the CoG, y left, h up
// (m). The collision boxes (carShape.js), the damage points (damage.js) and the debris boxes
// (car.js) are all built from the committed zones, so the physics never depends on the model being
// loaded, ?car=code or the art changing: re-run with --write when the file's parts move, then check
// the collision, damage and debris checks.
globalThis.location ??= { search: '' };
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadGlb, boxOf } from './lib/glb.mjs';

const root = resolve(import.meta.dirname, '..');
const file = resolve(root, 'public/models/car-2026.glb');
const out = resolve(root, 'src/carZones.js');
const TOL = 0.004; // m: how far the committed data may sit from the file before --check fails
const r3 = (v) => Math.round(v * 1000) / 1000;

const { json, positions } = loadGlb(file);
const fitted = {};
for (const i of json.scenes[json.scene ?? 0].nodes) {
  const n = json.nodes[i];
  const b = boxOf(positions(n));
  fitted[n.name] = { x: b.x.map(r3), y: b.y.map(r3), h: b.h.map(r3) };
}

const text = () => `// The car model's component zones: the bounding box of each part of public/models/car-2026.glb
// (a top-level node, named after a car.parts id), in the car frame: x forward from the CoG,
// y left, h up (m). Fixed data: written by \`node scripts/fit-zones.mjs --write\` and checked
// against the file by \`--check\` (within 4 mm), so the collision boxes (carShape.js), the damage
// points (damage.js) and the debris boxes (car.js) don't depend on the model being loaded or on
// ?car=code, and don't change with the art until the zones are re-fitted. #353 stage 2.

export const ZONES = Object.freeze({
${Object.entries(fitted).map(([id, z]) => `  ${id}: { x: [${z.x.join(', ')}], y: [${z.y.join(', ')}], h: [${z.h.join(', ')}] },`).join('\n')}
});
`;

if (process.argv.includes('--write')) {
  writeFileSync(out, text());
  console.log(`wrote ${Object.keys(fitted).length} zones to src/carZones.js`);
} else if (process.argv.includes('--check')) {
  const { ZONES } = await import('../src/carZones.js');
  let bad = 0;
  for (const [id, z] of Object.entries(fitted)) {
    const c = ZONES[id];
    if (!c) { bad++; console.log(`FAIL ${id}: not in src/carZones.js`); continue; }
    for (const ax of ['x', 'y', 'h']) for (let k = 0; k < 2; k++) {
      if (Math.abs(c[ax][k] - z[ax][k]) > TOL) { bad++; console.log(`FAIL ${id} ${ax}[${k}]: committed ${c[ax][k]}, file ${z[ax][k]}`); }
    }
  }
  for (const id of Object.keys(ZONES)) if (!fitted[id]) { bad++; console.log(`FAIL ${id}: in src/carZones.js, not in the file`); }
  console.log(bad ? `${bad} drifted` : `all ok: ${Object.keys(fitted).length} zones within ${TOL * 1000} mm of the file`);
  process.exit(bad ? 1 : 0);
} else {
  for (const [id, z] of Object.entries(fitted)) console.log(id.padEnd(16), ['x', 'y', 'h'].map((k) => `${k} ${z[k].map((v) => v.toFixed(3)).join('..')}`).join('  '));
}
