// A short hash of what a learned profile depends on in a track (its centreline points and elevation samples to 1 cm, its width and width knots), and
// the check that the profiles in aipace.js, aipaceMc.js and tyrework.js were made on the track as it is now. The hashes are in
// src/tracks/profilegeo.js, written by scripts/ai-learn.mjs and scripts/tyre-work.mjs (scripts/profile-geo.mjs).
// A track file regenerated (or changed) without relearning its profiles shows up as a mismatch: the profiles then describe a
// lap that is not the one being driven (#307, Istanbul).
import { PROFILE_GEO } from './tracks/profilegeo.js';
import { AI_PACE } from './tracks/aipace.js';
import { AI_PACE_MC } from './tracks/aipaceMc.js';
import { TYRE_WORK } from './tracks/tyrework.js';

export function trackGeoHash(def) {
  const s = def.points.map(([x, y]) => `${Math.round(x * 100)},${Math.round(y * 100)}`).join(';') + `|${def.width}|${JSON.stringify(def.widths ?? null)}|${(def.elevation ?? []).map((h) => Math.round(h * 100)).join(',')}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
}

const KINDS = [['pace', AI_PACE, 'aipace.js'], ['mc', AI_PACE_MC, 'aipaceMc.js'], ['tyre', TYRE_WORK, 'tyrework.js']];

/** What is wrong with the profiles of this track against its geometry now: a list of sentences, empty when all match. */
export function profileGeoIssues(def) {
  const now = trackGeoHash(def), issues = [];
  for (const [kind, table, file] of KINDS) {
    if (!table[def.id]) continue;
    const was = PROFILE_GEO[def.id]?.[kind];
    if (!was) issues.push(`${def.id}: ${file} has no recorded geometry (relearn it, or record it with scripts/profile-geo.mjs)`);
    else if (was !== now) issues.push(`${def.id}: ${file} was made on geometry ${was}, the track is ${now} now: relearn it`);
  }
  return issues;
}

/** The warning to print at the top of a report, or '' when the profiles match. */
export function profileGeoBanner(def) {
  const issues = profileGeoIssues(def);
  return issues.length ? `\n!!! STALE PROFILES: ${issues.join('\n!!! ')}\n` : '';
}
