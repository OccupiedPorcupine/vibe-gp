// When each circuit's race starts, for the sun (src/sun.js): the date and local start time of
// the most recent grand prix there, and its UTC offset in hours (daylight saving included).
// Source: the Formula 1 race calendars (2025 for the current circuits; the last race held for
// Sepang 2017, Portimao 2021, Istanbul 2021). These are from memory, not re-checked against
// the calendar; entries marked `guess` are circuits with no recent race (or an unsure start).
// `sunOverride` ({ elevation, azimuth, why }) replaces the computed sun, used sparingly.
export const RACES = {
  albertpark: { date: '2025-03-16', start: '15:00', utcOffset: 11 },
  shanghai: { date: '2025-03-23', start: '15:00', utcOffset: 8 },
  suzuka: { date: '2025-04-06', start: '14:00', utcOffset: 9 },
  bahrain: { date: '2025-04-13', start: '18:00', utcOffset: 3 }, // night
  jeddah: { date: '2025-04-20', start: '20:00', utcOffset: 3 }, // night
  miami: { date: '2025-05-04', start: '16:00', utcOffset: -4 },
  imola: { date: '2025-05-18', start: '15:00', utcOffset: 2 },
  monaco: { date: '2025-05-25', start: '15:00', utcOffset: 2 },
  barcelona: { date: '2025-06-01', start: '15:00', utcOffset: 2 },
  montreal: { date: '2025-06-15', start: '14:00', utcOffset: -4 },
  redbullring: { date: '2025-06-29', start: '15:00', utcOffset: 2 },
  silverstone: { date: '2025-07-06', start: '15:00', utcOffset: 1 },
  spa: { date: '2025-07-27', start: '15:00', utcOffset: 2 },
  hungaroring: { date: '2025-08-03', start: '15:00', utcOffset: 2 },
  zandvoort: { date: '2025-08-31', start: '15:00', utcOffset: 2 },
  monza: { date: '2025-09-07', start: '15:00', utcOffset: 2 },
  baku: { date: '2025-09-21', start: '15:00', utcOffset: 4 },
  singapore: { date: '2025-10-05', start: '20:00', utcOffset: 8 }, // night
  cota: { date: '2025-10-19', start: '14:00', utcOffset: -5 },
  mexico: { date: '2025-10-26', start: '14:00', utcOffset: -6 },
  interlagos: { date: '2025-11-09', start: '14:00', utcOffset: -3 },
  lasvegas: { date: '2025-11-22', start: '20:00', utcOffset: -8 }, // night
  lusail: { date: '2025-11-30', start: '19:00', utcOffset: 3 }, // night
  yasmarina: { date: '2025-12-07', start: '17:00', utcOffset: 4 }, // twilight: the sunset comes with its own stage
  sepang: { date: '2017-10-01', start: '15:00', utcOffset: 8 }, // last race 2017
  portimao: { date: '2021-05-02', start: '15:00', utcOffset: 1 }, // last race 2021
  istanbul: { date: '2021-10-10', start: '15:00', utcOffset: 3 }, // last race 2021 (guess on the start time)
  nurburgring: { date: '2025-05-18', start: '14:00', utcOffset: 2 }, // guess: no recent race here
  nordschleife: { date: '2025-06-15', start: '14:00', utcOffset: 2 }, // guess: no grand prix
};
