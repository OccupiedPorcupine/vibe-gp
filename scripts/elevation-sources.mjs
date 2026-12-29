// Where each circuit's elevation comes from and how scripts/fetch-elevation.mjs shapes it.
// Hand-made circuits are listed here; circuits imported by scripts/import-track.mjs keep
// theirs in scripts/circuits.mjs (`elevation: { ... }`). Fields:
//  - dataset (OpenTopoData) or provider (survey LiDAR), label, median (m, spike filter)
//  - tol: the data's error band (m); the profile stays within it where it can
//  - range: published highest-to-lowest difference to calibrate to; checkRange: only
//    compared with it; maxRange: only ever scaled down to it
//  - maxCurv: the vertical-curvature cap (1/m), default MAX_CURV (a 1500 m radius)
//  - features: documented features the DEM blurs, [from, to] in lap metres (see
//    shapeFeature in scripts/elevation-profile.mjs): { peakGrade } for a steep climb or
//    drop, { crest: { at, radius } } or { dip: { at, radius } } for a sharp brow or
//    compression, or neither to keep the data's own shape with the cap lifted (maxCurv).
//  - gaps, notches, bridge: see scripts/fetch-elevation.mjs
import { CIRCUITS } from './circuits.mjs';

// Per-track source, filtering and real-life references.
export const SOURCES = {
  // Mapzen terrain tiles show the Eau Rouge dip (~388 m) and the climb over Raidillon
  // cleanly; eudem25m directly has forest-canopy bumps (Speaker's Corner).
  // ±2 m turns the DEM's steps on Kemmel and Blanchimont into steady ~3% climbs.
  // F1: 102.2 m from Malmedy (T7, highest) down to Paul Frère (T15, lowest).
  // Raidillon's gradient is widely quoted as 17%; the DEM resolves only ~14%.
  // re-fetch before the next relearn (#171): the committed profile was fetched at older positions
  spa: {
    dataset: 'mapzen', label: 'Mapzen terrain tiles', median: 0, tol: 2, range: 102.2,
    features: [{ name: 'Eau Rouge-Raidillon', from: 890, to: 1260, peakGrade: 0.17 }],
  },
  // On circuits this flat the global DEMs' 1-2 m noise swamps the real shape, so these
  // use survey LiDAR of the track surface (centimetre accuracy) instead. The result is
  // only compared with F1's published range, not scaled to it (`checkRange`).
  // F1: 11.3 m, most notably the drop after Stowe down to Vale and Club.
  silverstone: {
    provider: 'ea-lidar', label: 'Environment Agency LiDAR Composite DTM 1 m (© Environment Agency)',
    median: 0, tol: 0.15, checkRange: 11.3,
  },
  // F1: 5.2 m ("almost as flat as the rowing lake beside it").
  montreal: {
    provider: 'nrcan-hrdem', label: 'NRCan HRDEM Mosaic DTM (LiDAR, Open Government Licence - Canada)',
    median: 0, tol: 0.15, checkRange: 5.2,
  },
};
for (const [cid, c] of Object.entries(CIRCUITS)) if (c.elevation) SOURCES[cid] = c.elevation;
