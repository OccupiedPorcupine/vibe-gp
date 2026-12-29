// Where the timing sectors end, per circuit: [S1 end, S2 end] as a fraction of the lap from the start
// line (S3 ends at the line). A circuit missing here is timed in equal thirds. These are the lap-timing
// sectors of src/sectors.js, not the marshal sectors of src/flags.js (the ~200 m yellow-flag zones).
//
// Source (#142): the sectors the F1 live timing used in a real race, measured off the cars' own data. OpenF1
// (https://openf1.org, the live timing feed): for a driver's fast laps of the race, the lap's start time and its
// S1 and S2 times, and the car's position samples (/location, about 4 a second) over the lap; the distance the car
// had covered along its path at the end of S1 and S2, over the lap's whole path (the median of the 4-5 fastest
// laps of different drivers, which agree within 0.001-0.007 of the lap), is the fraction. The race is the one
// named on each line (2025 Grand Prix unless noted). A fraction is of the car's path, a few metres shorter than
// the centreline, so a split is good to about +-10 m of the lap. scripts/research/sector-splits.py redoes it.
//
// Not here, so timed in thirds (no live-timing data: not raced in 2023-2026): Portimao, Istanbul Park,
// Nurburgring GP-Strecke, Nordschleife. Madring has no track file yet; its 2026 race (OpenF1 session 11369, 5 laps)
// gives [0.338, 0.717] for when it lands (check it against the lap then).
export const SECTORS = {
  albertpark: [0.331, 0.600], // Albert Park, 2025 race (OpenF1 session 9693, 4 laps)
  bahrain: [0.331, 0.737], // Bahrain, 2025 race (OpenF1 session 10014, 5 laps)
  baku: [0.335, 0.672], // Baku, 2025 race (OpenF1 session 9904, 5 laps)
  barcelona: [0.345, 0.727], // Barcelona (the layout before 2026), 2025 race (OpenF1 session 9971, 5 laps)
  cota: [0.301, 0.712], // Circuit of the Americas, 2025 race (OpenF1 session 9888, 5 laps)
  hungaroring: [0.398, 0.750], // Hungaroring, 2025 race (OpenF1 session 9928, 5 laps)
  imola: [0.362, 0.688], // Imola, 2025 race (OpenF1 session 9987, 5 laps)
  interlagos: [0.287, 0.736], // Interlagos, 2025 race (OpenF1 session 9869, 5 laps)
  jeddah: [0.339, 0.673], // Jeddah, 2025 race (OpenF1 session 10022, 5 laps)
  lasvegas: [0.271, 0.545], // Las Vegas, 2025 race (OpenF1 session 9858, 5 laps)
  lusail: [0.387, 0.681], // Lusail, 2025 race (OpenF1 session 9850, 5 laps)
  mexico: [0.448, 0.794], // Mexico City, 2025 race (OpenF1 session 9877, 5 laps)
  miami: [0.334, 0.682], // Miami, 2025 race (OpenF1 session 10033, 5 laps)
  monaco: [0.316, 0.739], // Monaco, 2025 race (OpenF1 session 9979, 5 laps)
  montreal: [0.249, 0.570], // Montreal, 2025 race (OpenF1 session 9963, 5 laps)
  monza: [0.329, 0.642], // Monza, 2025 race (OpenF1 session 9912, 5 laps)
  redbullring: [0.282, 0.674], // Red Bull Ring, 2025 race (OpenF1 session 9955, 5 laps)
  sepang: [0.259, 0.587], // Sepang (the 2026 race at Kuala Lumpur), 2026 race (OpenF1 session 11731, 5 laps)
  shanghai: [0.260, 0.547], // Shanghai, 2025 race (OpenF1 session 9998, 5 laps)
  silverstone: [0.311, 0.727], // Silverstone, 2025 race (OpenF1 session 9947, 5 laps)
  singapore: [0.332, 0.700], // Singapore, 2025 race (OpenF1 session 9896, 5 laps)
  spa: [0.323, 0.725], // Spa-Francorchamps, 2025 race (OpenF1 session 9939, 5 laps)
  suzuka: [0.378, 0.812], // Suzuka, 2025 race (OpenF1 session 10006, 5 laps)
  yasmarina: [0.229, 0.674], // Yas Marina, 2025 race (OpenF1 session 9839, 5 laps)
  zandvoort: [0.349, 0.691], // Zandvoort, 2025 race (OpenF1 session 9920, 5 laps)
};
