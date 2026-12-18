/**
 * What gets published.
 *
 * A publish entry is just a preset × style pair. Everything else in the
 * manifest — duration, tempo, segments, key — is derived from the spec and the
 * timeline at publish time, so this file never restates what the engine already
 * knows. It only decides *which* tracks exist on the site.
 *
 * Entries name no body part, movement or discipline (D2); a title is a structure
 * plus a genre, nothing more.
 */

import { PRESETS } from '../plan/presets.mjs';

/** Music genres a publish entry may name. */
export const MUSIC_STYLES = ['techno', 'house', 'dnb', 'house-chill', 'dark-dubstep-dnb'];

/** The one style with no music bed. */
export const BELLS_STYLE = 'bells-only';

/**
 * Per-style card accent, chosen so a long grid is scannable by colour. Purely
 * presentational; it never reaches the audio.
 */
export const ACCENTS = {
  techno: '#4cc9f0',
  house: '#f72585',
  dnb: '#4361ee',
  'house-chill': '#06d6a0',
  'dark-dubstep-dnb': '#b5179e',
  'bells-only': '#f4a261',
};

/**
 * Interval shape, for the filter chips. `emom` is the shape where the round is
 * the unit and the rest is short relative to the work.
 *
 * No entry is continuous (`rest === 0`): an interval workout with no rest is not
 * an interval workout, so `emom-10-0` was removed from the catalogue.
 */
const PRESET_KIND = {
  'classic-hiit-45-15': 'hiit',
  'emom-45-15': 'emom',
  'sprint-30-15': 'sprint',
  'steady-30-30': 'steady',
  'bells-only-45-15': 'bells',
};

export function presetKind(name) {
  return PRESET_KIND[name] ?? 'custom';
}

/**
 * The curated phase-A catalogue: a spread of shapes across every genre, big
 * enough to judge the idea by ear, small enough that a full publish is a coffee
 * break rather than an afternoon.
 *
 * `dnb` is included: its rest/work level inversion did not reproduce when
 * re-measured per bar (see docs/handover.md), so the gate that held it back has
 * been cleared.
 */
export const PUBLISH_ENTRIES = [
  // 45/15 carries all five genres: it is the flagship shape and the one worth
  // judging a style by.
  { preset: 'classic-hiit-45-15', style: 'techno' },
  { preset: 'classic-hiit-45-15', style: 'house' },
  { preset: 'classic-hiit-45-15', style: 'dnb' },
  { preset: 'classic-hiit-45-15', style: 'house-chill' },
  { preset: 'classic-hiit-45-15', style: 'dark-dubstep-dnb' },
  // 30/15 pairs techno against dnb at the same shape, so a listener can answer
  // "which of these do I actually want to train to?" rather than "is this genre
  // any good?".
  { preset: 'sprint-30-15', style: 'techno' },
  { preset: 'sprint-30-15', style: 'dnb' },
  // 30/30 is an even work/rest split: a different feel at the same tempo, which
  // is a cheaper thing to A/B than a different interval length.
  { preset: 'steady-30-30', style: 'techno' },
  { preset: 'steady-30-30', style: 'house' },
  { preset: 'steady-30-30', style: 'dnb' },
  { preset: 'bells-only-45-15', style: 'bells-only' },
];

/**
 * Hand-written scores, by style.
 *
 * `content/score.<style>` replaces a style's own arrangement with something a
 * person wrote. It is keyed by style so every track of that genre gets the same
 * music - a house track that changes its groove from one interval shape to the
 * next is two different tracks - and a style with no entry keeps the generator's
 * arrangement.
 */
export const STYLE_SCORES = {
  house: 'content/score.house',
};

/**
 * Expand the requested set into `{ preset, style, kind }` entries.
 *
 * `matrix` is the full preset × genre grid and is deliberately opt-in: it is the
 * difference between a 12-track site and a 30-track one, and a 30-track publish
 * is tens of minutes of rendering.
 */
export function expandEntries({ matrix = false } = {}) {
  if (!matrix) {
    return PUBLISH_ENTRIES.map((e) => ({ ...e, kind: presetKind(e.preset), score: scoreFor(e.style) }));
  }
  const out = [];
  for (const name of Object.keys(PRESETS)) {
    if (PRESETS[name].spec.style === BELLS_STYLE) {
      out.push({ preset: name, style: BELLS_STYLE, kind: presetKind(name), score: null });
      continue;
    }
    for (const style of MUSIC_STYLES) {
      out.push({ preset: name, style, kind: presetKind(name), score: scoreFor(style) });
    }
  }
  return out;
}

/** The score file for a style, or null when the style keeps its own arrangement. */
export function scoreFor(style) {
  return STYLE_SCORES[style] ?? null;
}
