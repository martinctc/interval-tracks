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
  'tabata-20-10': 'tabata',
  'sprint-30-15': 'sprint',
  'long-90-60': 'long',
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
  { preset: 'classic-hiit-45-15', style: 'techno' },
  { preset: 'classic-hiit-45-15', style: 'house' },
  { preset: 'classic-hiit-45-15', style: 'dnb' },
  { preset: 'classic-hiit-45-15', style: 'house-chill' },
  { preset: 'classic-hiit-45-15', style: 'dark-dubstep-dnb' },
  { preset: 'tabata-20-10', style: 'techno' },
  { preset: 'tabata-20-10', style: 'house' },
  { preset: 'sprint-30-15', style: 'dnb' },
  { preset: 'long-90-60', style: 'techno' },
  { preset: 'bells-only-45-15', style: 'bells-only' },
];

/**
 * Expand the requested set into `{ preset, style, kind }` entries.
 *
 * `matrix` is the full preset × genre grid and is deliberately opt-in: it is the
 * difference between a 12-track site and a 30-track one, and a 30-track publish
 * is tens of minutes of rendering.
 */
export function expandEntries({ matrix = false } = {}) {
  if (!matrix) {
    return PUBLISH_ENTRIES.map((e) => ({ ...e, kind: presetKind(e.preset) }));
  }
  const out = [];
  for (const name of Object.keys(PRESETS)) {
    if (PRESETS[name].spec.style === BELLS_STYLE) {
      out.push({ preset: name, style: BELLS_STYLE, kind: presetKind(name) });
      continue;
    }
    for (const style of MUSIC_STYLES) {
      out.push({ preset: name, style, kind: presetKind(name) });
    }
  }
  return out;
}
