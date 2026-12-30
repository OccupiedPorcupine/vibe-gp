// The sun's place in the sky at a circuit, from where it is and when the race starts (#374).
// A low-precision solar position (the Astronomical Almanac / NOAA formulae: about 0.1 degrees,
// plenty for a game), no network. Render only: nothing in the physics or the AI reads it.
import { RACES } from './tracks/races.js';

const RAD = Math.PI / 180;
/** The fixed sun every circuit used before real sun positions (54.5 degrees up): the fallback. */
export const DEFAULT_SUN = [0.45, 0.8, 0.35];

/**
 * Sun elevation and azimuth (degrees; azimuth clockwise from north) for latitude / longitude
 * (degrees, east +) at a UTC time in ms.
 */
export function solarPosition(lat, lon, utcMs) {
  const n = utcMs / 86400000 - 10957.5; // days since J2000.0 (2000-01-01 12:00 UTC)
  const L = 280.46 + 0.9856474 * n; // mean longitude
  const g = (357.528 + 0.9856003 * n) * RAD; // mean anomaly
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD; // ecliptic longitude
  const eps = (23.439 - 4e-7 * n) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) * 15; // degrees
  const H = (gmst + lon) * RAD - ra; // hour angle
  const phi = lat * RAD;
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.cos(dec) * Math.sin(H), Math.sin(dec) * Math.cos(phi) - Math.cos(dec) * Math.sin(phi) * Math.cos(H));
  return { elevation: el / RAD, azimuth: ((az / RAD) + 360) % 360 };
}

/** World direction towards the sun: north is -z, east is +x (the track points are local metres, north up). */
export function sunDirection(elevation, azimuth) {
  const e = elevation * RAD, a = azimuth * RAD;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

/**
 * The sun at a circuit def's race start: { dir, elevation, azimuth, real }, or the fixed
 * default (real: false) for a circuit with no race data (the oval), a night race, or a sun
 * below 8 degrees; a twilight race (`def.dusk`, Yas) always gets the real sun, however low.
 * `hours` is the offset from the start in hours (the race clock), 0 for the static sun.
 */
export function sunFor(def, hours = 0) {
  const r = RACES[def?.id], geo = def?.geo;
  if (!r || !geo || (def.night && !def.dusk)) return { dir: DEFAULT_SUN, elevation: 54.5, azimuth: 0, real: false };
  if (r.sunOverride) return { dir: sunDirection(r.sunOverride.elevation, r.sunOverride.azimuth), ...r.sunOverride, real: true };
  const [y, mo, d] = r.date.split('-').map(Number), [hh, mm] = r.start.split(':').map(Number);
  const utc = Date.UTC(y, mo - 1, d, hh - r.utcOffset, mm) + hours * 3600000;
  const { elevation, azimuth } = solarPosition(geo.lat, geo.lon, utc);
  if (elevation < 8 && !def.dusk) return { dir: DEFAULT_SUN, elevation, azimuth, real: false };
  return { dir: sunDirection(elevation, azimuth), elevation, azimuth, real: true };
}

/** Race clock: a race lasts about 1h40 of real time; the sun clock runs by the leader's share of the distance. */
export const RACE_HOURS = 100 / 60;

/**
 * How far the sky has gone to night for a sun elevation (degrees): 0 above +3 (day), 1 below -8
 * (past nautical twilight), smoothly between. And how much of the sunset glow is in the sky:
 * strongest as the sun meets the horizon.
 */
export function nightAmount(elevation) {
  const t = Math.min(1, Math.max(0, (3 - elevation) / 11));
  return t * t * (3 - 2 * t);
}
export function sunsetGlow(elevation) {
  const x = (elevation + 1) / 9; // peaks at -1 degrees, gone by +8 and -10
  return Math.max(0, 1 - x * x);
}
