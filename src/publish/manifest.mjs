/**
 * Build the `tracks.json` contract.
 *
 * Pure: it takes a resolved spec and its timeline and returns a plain object. No
 * rendering, no filesystem, no clock except the `generatedAt` the caller passes
 * in. That is what makes the manifest testable without Chromium, ffmpeg, or the
 * voice cache — see tests/publish/manifest.test.mjs.
 *
 * The site consumes exactly this and nothing else (docs/publish-scope.md). Any
 * field the player needs to show a live phase readout lives in `segments`, which
 * the timeline already computes, so the browser never recomputes time.
 */

import { formatSeconds } from '../plan/timeline.mjs';
import { getStyle } from '../music/generate.mjs';
import { getPreset } from '../plan/presets.mjs';
import { STYLES } from '../plan/styles.mjs';
import { ACCENTS, BELLS_STYLE } from './catalogue.mjs';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MODES = [
  ['minor', [0, 2, 3, 5, 7, 8, 10]],
  ['dorian', [0, 2, 3, 5, 7, 9, 10]],
  ['phrygian', [0, 1, 3, 5, 7, 8, 10]],
];

/** Round to millisecond precision; the timeline is exact but the site is not. */
function round3(value) {
  return Number(value.toFixed(3));
}

/**
 * The key a style plays in, as a display label.
 *
 * The style modules carry `key` (a semitone) and `scale` (offsets), because that
 * is what the generator needs. The card wants "A minor", so the mode is
 * recovered by matching the scale array; a style in an unlisted mode falls back
 * to "minor" rather than throwing, so adding a mode never breaks a publish.
 */
export function keyLabel(styleName) {
  if (styleName === BELLS_STYLE) return null;
  const style = getStyle(styleName);
  const root = NOTE_NAMES[((style.key % 12) + 12) % 12];
  const mode = MODES.find(([, scale]) => JSON.stringify(scale) === JSON.stringify(style.scale))?.[0] ?? 'minor';
  return `${root} ${mode}`;
}

/** "12 × 45s / 15s", or "10 × 60s, no rest" for the continuous shapes. */
export function structureLabel(spec) {
  const work = formatSeconds(spec.work);
  if (!spec.rest.isPositive()) return `${spec.reps} × ${work}s, no rest`;
  return `${spec.reps} × ${work}s / ${formatSeconds(spec.rest)}s`;
}

export function slugFor(preset, style) {
  return `${preset}--${style}`;
}

/**
 * The seed one track is drawn with, derived from `--seed` and its slug.
 *
 * A publish renders many tracks, and `selectPhrases` consumes one PRNG stream per
 * workout. Giving every track the same base seed meant the wording of a track
 * depended on how many draws came before it — so adding one entry to the
 * catalogue silently re-worded all the others and invalidated their cached
 * clips. Deriving from the slug makes each track's wording a function of
 * `{--seed, slug}` alone, which is what "re-publishing at the same seed is a
 * no-op" is supposed to mean.
 *
 * FNV-1a over `"<baseSeed>:<slug>"`, mapped to 1..2^31-1: a positive int32 that
 * survives the `seed` schema and stays legible in `tracks.json`. Slugs are ASCII,
 * so `charCodeAt` is not locale-dependent and the value is stable across
 * platforms and Node versions.
 */
export function trackSeed(baseSeed, slug) {
  let hash = 2166136261 >>> 0;
  const text = `${baseSeed}:${slug}`;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return (hash % 2147483646) + 1;
}

/**
 * One manifest track.
 *
 * @param {object} input
 * @param {string} input.preset
 * @param {string} input.style
 * @param {string} input.kind          interval shape, from the catalogue
 * @param {object} input.spec          resolved spec
 * @param {object} input.timeline      from buildTimeline
 * @param {object} [input.audio]       { url, bytes, bitrate, mime, sha256 }
 */
export function trackEntry({ preset, style, kind, spec, timeline, audio = null, cover = null, key = null }) {
  const structure = structureLabel(spec);
  // The display label lives in the plan's STYLES, not on the music module — the
  // music module carries key/scale/tempo, the plan carries the human name.
  const styleLabel = style === BELLS_STYLE ? 'Bells only' : (STYLES[style]?.label ?? style);
  const presetSummary = getPreset(preset)?.summary ?? null;

  return {
    slug: slugFor(preset, style),
    title: `${structure} — ${styleLabel}`,
    preset,
    presetSummary,
    structure: {
      label: structure,
      kind,
      workSec: round3(spec.work.toNumber()),
      restSec: round3(spec.rest.toNumber()),
      reps: spec.reps,
      continuous: !spec.rest.isPositive(),
    },
    durationSec: round3(timeline.totalSec.toNumber()),
    style,
    styleLabel,
    bpm: round3(timeline.tempo.bpm.toNumber()),
    snapped: Boolean(timeline.tempo.snapped),
    // A hand-written score can play in another key from its style, and it says
    // so in the file. The card shows what the music actually is.
    key: key ?? keyLabel(style),
    music: spec.drums === 'synth' ? 'synth' : 'dirt',
    seed: spec.seed,
    label: spec.label,
    audio,
    cover,
    segments: timeline.segments.map((s) => ({
      kind: s.kind,
      rep: s.rep,
      startSec: round3(s.startSec.toNumber()),
      endSec: round3(s.endSec.toNumber()),
    })),
    cues: timeline.cues.map((c) => ({ kind: c.kind, atSec: round3(c.atSec.toNumber()), rep: c.rep })),
    accent: ACCENTS[style] ?? '#888888',
  };
}

/** Wrap entries into the top-level document the site fetches. */
export function buildManifest(tracks, { generatedAt, app } = {}) {
  return {
    schema: 1,
    generatedAt: generatedAt ?? null,
    app: app ?? { name: 'Interval Tracks', repo: 'martinctc/interval-tracks' },
    tracks,
  };
}
