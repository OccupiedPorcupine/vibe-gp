// The 2026 driver line-ups: two seats per team, by team id (src/teams.js). Names, race numbers and the
// three-letter codes only identify the drivers (text, no likeness: the helmets are generic in team colours).
//
// Source: https://www.formula1.com/en/latest/article/all-the-2026-f1-driver-numbers-confirmed-in-full.5rh7o9mPntG7NerzVk9onc
// (the FIA's confirmed 2026 numbers, 6 Jan 2026); the codes are the usual timing-screen abbreviations.
// Seat 0 is the driver whose number the team's `number` (src/teams/*.js) carries: the lead seat. The player
// takes seat 0 of their team (shown as YOU); the other seat is their AI teammate. To update a line-up
// (a driver change), edit the rows here and the team's `number` and its livery's number text if seat 0 changes.
// Not affiliated with, endorsed by or connected to any driver or team (README, Disclaimer).
export const DRIVERS = {
  mclaren: [
    { name: 'Lando Norris', surname: 'Norris', code: 'NOR', number: 1 },
    { name: 'Oscar Piastri', surname: 'Piastri', code: 'PIA', number: 81 },
  ],
  mercedes: [
    { name: 'George Russell', surname: 'Russell', code: 'RUS', number: 63 },
    { name: 'Kimi Antonelli', surname: 'Antonelli', code: 'ANT', number: 12 },
  ],
  redbull: [
    { name: 'Max Verstappen', surname: 'Verstappen', code: 'VER', number: 3 },
    { name: 'Isack Hadjar', surname: 'Hadjar', code: 'HAD', number: 6 },
  ],
  ferrari: [
    { name: 'Charles Leclerc', surname: 'Leclerc', code: 'LEC', number: 16 },
    { name: 'Lewis Hamilton', surname: 'Hamilton', code: 'HAM', number: 44 },
  ],
  williams: [
    { name: 'Carlos Sainz', surname: 'Sainz', code: 'SAI', number: 55 },
    { name: 'Alex Albon', surname: 'Albon', code: 'ALB', number: 23 },
  ],
  racingbulls: [
    { name: 'Liam Lawson', surname: 'Lawson', code: 'LAW', number: 30 },
    { name: 'Arvid Lindblad', surname: 'Lindblad', code: 'LIN', number: 41 },
  ],
  astonmartin: [
    { name: 'Fernando Alonso', surname: 'Alonso', code: 'ALO', number: 14 },
    { name: 'Lance Stroll', surname: 'Stroll', code: 'STR', number: 18 },
  ],
  haas: [
    { name: 'Esteban Ocon', surname: 'Ocon', code: 'OCO', number: 31 },
    { name: 'Oliver Bearman', surname: 'Bearman', code: 'BEA', number: 87 },
  ],
  audi: [
    { name: 'Nico Hülkenberg', surname: 'Hülkenberg', code: 'HUL', number: 27 },
    { name: 'Gabriel Bortoleto', surname: 'Bortoleto', code: 'BOR', number: 5 },
  ],
  alpine: [
    { name: 'Pierre Gasly', surname: 'Gasly', code: 'GAS', number: 10 },
    { name: 'Franco Colapinto', surname: 'Colapinto', code: 'COL', number: 43 },
  ],
  cadillac: [
    { name: 'Sergio Pérez', surname: 'Pérez', code: 'PER', number: 11 },
    { name: 'Valtteri Bottas', surname: 'Bottas', code: 'BOT', number: 77 },
  ],
};

/** The driver in `seat` (0 lead, 1 second) of a team: { name, surname, code, number }. */
export const racerOf = (team, seat = 0) => DRIVERS[team.id]?.[seat] ?? { name: team.name, surname: team.name, code: team.name.slice(0, 3).toUpperCase(), number: team.number };
