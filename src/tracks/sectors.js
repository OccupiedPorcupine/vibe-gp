// Where the timing sectors end, per circuit: [S1 end, S2 end] as a fraction of the lap from the start
// line (S3 ends at the line). A circuit missing here is timed in equal thirds. These are the lap-timing
// sectors of src/sectors.js, not the marshal sectors of src/flags.js (the ~200 m yellow-flag zones).
//
// Put real split points here where they are known (the FIA timing maps show them against the lap
// outline), e.g. `spa: [0.31, 0.68]`.
export const SECTORS = {};
