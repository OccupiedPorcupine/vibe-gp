# Horizon

The distant ridgelines drawn in the sky (`skyNode` in `src/materials.js`, tables in `src/horizon.js`).
No geometry: the sky shader paints three layers of hills, farthest first, under the clouds.

- **Data**: `<id>.js` per circuit, made by `node scripts/fetch-horizon.mjs <id|all>`. For every
  bearing (1 degree steps, 0 = north) and three distance bands (4.5-9, 10.5-16, 18-30 km) it holds the
  highest elevation angle, in hundredths of a degree, seen from the circuit's mean ground height with the
  Earth's curvature taken off. The source is OpenTopoData's `mapzen` dataset: 12 rings x 120 bearings,
  15 requests per circuit (the public API allows about 1 a second and 1000 a day). Answers are cached in
  `node_modules/.cache/elevation/horizon-<id>.json` as they arrive, so an interrupted run resumes.
- **Look**: each layer is tinted and washed out towards the sky at the horizon with the same haze model
  as the fogged terrain (`haze.density`), more for farther layers and denser air, and fades into the haze
  at its foot so it meets the terrain edge without a seam. A camera above or below the table's eye height
  sees the ridges lower or higher by that height / distance. Night: dark silhouettes against the glow.
- **No file** (a circuit with no `geo`, like the oval, or one not fetched yet): `fallbackHorizon` makes
  gentle ridges from noise seeded by the circuit's id, so each still has a stable skyline.
- The IBL environment maps are rendered without ridges (`ridges: false`).
