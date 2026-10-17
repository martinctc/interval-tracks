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
    targetBpm: 128,
    bpmRange: [118, 142],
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