/**
 * Style tempo metadata used by the bar-snap algorithm.
 *
 * This is deliberately the only music-side knowledge in src/plan: snap.mjs needs
 * somewhere to aim, and nothing more. The actual voices and arrangement live in
 * src/music/styles/ from P4.
 *
 * `targetBpm` is a preference, not a choice. D5 requires interval boundaries to
 * land on bar lines, which means the tempo is derived from the interval
 * arithmetic and the target is only searched near.
 */
export const STYLES = {
  techno: {
    label: 'Techno',
    // 140, in a range reaching 150 -- not 128. The bar-snap arithmetic admits only a
    // few tempi: 45/15 forces a multiple of 16, and in the old 118-142 range
    // exactly one of those was available, so every techno preset was pinned to 128
    // or 120 whichever way the arithmetic fell -- audibly sluggish beside the
    // dnb-family at 176. The standard shapes now select 144, a canonical Detroit
    // tempo, and they align lead-in and cool-down as well, so the tracks sit fully
    // on the bar grid for the first time.
    //
    // The floor stays at 124 because shapes like 22.5/15 have 128 as their *only*
    // valid tempo, and aligned is worth more than fast: D5 is the guarantee, the
    // target is only a preference. Keep this and src/music/styles/techno.mjs in
    // step; a test does.
    targetBpm: 140,
    bpmRange: [124, 150],
    notes: 'four-on-the-floor, driving offbeat bass, builds during rest',
  },
  house: {
    label: 'House',
    targetBpm: 124,
    bpmRange: [116, 132],
    notes: 'four-on-the-floor, offbeat chord stabs, swung hats',
  },
  dnb: {
    label: 'Drum and bass',
    targetBpm: 174,
    bpmRange: [165, 182],
    notes: 'breakbeat, half-time feel, sub and reese bass',
  },
  'house-chill': {
    label: 'House chill',
    targetBpm: 174,
    bpmRange: [166, 182],
    notes: 'mellow rolling breakbeat, warm pad, soft sine sub',
  },
  'dark-dubstep-dnb': {
    label: 'Dark dubstep / drum and bass',
    targetBpm: 172,
    bpmRange: [164, 182],
    notes: 'half-time, stepped wobble bass, dark phrygian stabs',
  },
  'bells-only': {
    label: 'Bells only',
    targetBpm: null,
    bpmRange: null,
    notes: 'no music engine; cues only. The bells-only deliverable from P3',
  },
};

export const STYLE_NAMES = Object.keys(STYLES);

/** Nominal bar used when a style has no tempo (bells-only). */
export const NOMINAL_BPM = 120;