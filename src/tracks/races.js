// When each circuit's race starts, for the sun (src/sun.js): the race date, the local start
// time and the UTC offset in hours on that date (daylight saving applied by the rules in force
// that day: Melbourne +11 until 5 Apr 2026, North America on summer time until 1 Nov, the UK on
// BST, Brazil and Mexico on no daylight saving).
//
// Sources (fetched 2026-12-30):
//  - dates: the 2026 calendar at https://www.formula1.com/en/racing/2026 (read verbatim) and the
//    Wikipedia 2026 Formula One World Championship page (https://en.wikipedia.org/wiki/2026_Formula_One_World_Championship;
//    its calendar table was read through a summary, and agrees with formula1.com on all 23 dates).
//  - local START TIMES are not published on either page (formula1.com's race page shows one unlabelled
//    "04:00" for Melbourne, no time zone), so every start time below is the usual one for that grand
//    prix in recent seasons, kept from memory and marked `guess`. The sun moves ~15 degrees an hour,
//    so an hour's error changes the sun by a few degrees only.
//  - circuits not on the 2026 calendar (Bahrain, Jeddah, Imola, Portimao, Istanbul, Nurburgring,
//    Nordschleife) keep the date of their last grand prix, from memory, marked `guess`.
// `sunOverride` ({ elevation, azimuth, why }) replaces the computed sun, used sparingly.
export const RACES = {
  albertpark: { date: '2026-03-08', start: '15:00', utcOffset: 11, guess: 'start' }, // AEDT
  shanghai: { date: '2026-03-15', start: '15:00', utcOffset: 8, guess: 'start' },
  suzuka: { date: '2026-03-29', start: '14:00', utcOffset: 9, guess: 'start' },
  miami: { date: '2026-05-03', start: '16:00', utcOffset: -4, guess: 'start' }, // EDT
  montreal: { date: '2026-05-24', start: '14:00', utcOffset: -4, guess: 'start' }, // EDT
  monaco: { date: '2026-06-07', start: '15:00', utcOffset: 2, guess: 'start' },
  barcelona: { date: '2026-06-14', start: '15:00', utcOffset: 2, guess: 'start' },
  redbullring: { date: '2026-06-28', start: '15:00', utcOffset: 2, guess: 'start' },
  silverstone: { date: '2026-07-05', start: '15:00', utcOffset: 1, guess: 'start' }, // BST
  spa: { date: '2026-07-19', start: '15:00', utcOffset: 2, guess: 'start' },
  hungaroring: { date: '2026-07-26', start: '15:00', utcOffset: 2, guess: 'start' },
  zandvoort: { date: '2026-08-23', start: '15:00', utcOffset: 2, guess: 'start' },
  monza: { date: '2026-09-06', start: '15:00', utcOffset: 2, guess: 'start' },
  baku: { date: '2026-09-26', start: '15:00', utcOffset: 4, guess: 'start' }, // a Saturday race in 2026
  sepang: { date: '2026-10-04', start: '15:00', utcOffset: 8, guess: 'start' }, // "Bahrain Grand Prix in Malaysia" on the 2026 calendar
  singapore: { date: '2026-10-11', start: '20:00', utcOffset: 8, guess: 'start' }, // night
  cota: { date: '2026-10-25', start: '14:00', utcOffset: -5, guess: 'start' }, // CDT until 1 Nov
  mexico: { date: '2026-11-01', start: '14:00', utcOffset: -6, guess: 'start' }, // no daylight saving
  interlagos: { date: '2026-11-08', start: '14:00', utcOffset: -3, guess: 'start' }, // no daylight saving
  lasvegas: { date: '2026-11-21', start: '20:00', utcOffset: -8, guess: 'start' }, // night, a Saturday race
  lusail: { date: '2026-11-29', start: '19:00', utcOffset: 3, guess: 'start' }, // night
  yasmarina: { date: '2026-12-06', start: '17:00', utcOffset: 4, guess: 'start' }, // twilight: the sunset comes with its own stage
  // not on the 2026 calendar: the last grand prix held there (from memory)
  bahrain: { date: '2025-04-13', start: '18:00', utcOffset: 3, guess: 'date and start' }, // night
  jeddah: { date: '2025-04-20', start: '20:00', utcOffset: 3, guess: 'date and start' }, // night
  imola: { date: '2025-05-18', start: '15:00', utcOffset: 2, guess: 'date and start' },
  portimao: { date: '2021-05-02', start: '15:00', utcOffset: 1, guess: 'date and start' },
  istanbul: { date: '2021-10-10', start: '15:00', utcOffset: 3, guess: 'date and start' },
  nurburgring: { date: '2025-05-18', start: '14:00', utcOffset: 2, guess: 'no recent race here' },
  nordschleife: { date: '2025-06-15', start: '14:00', utcOffset: 2, guess: 'no grand prix' },
};
