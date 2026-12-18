import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseSpec } from '../../src/plan/schema.mjs';
import { buildTimeline } from '../../src/plan/timeline.mjs';
import { defaultPreset } from '../../src/plan/presets.mjs';
import { STYLE_NAMES } from '../../src/plan/styles.mjs';
import { fromRoot } from '../../src/util/paths.mjs';
import { parseScore, scoreKey } from '../../src/music/score.mjs';
import { SECTION_KINDS } from '../../src/music/generate.mjs';
import {
  BELLS_STYLE,
  MUSIC_STYLES,
  PUBLISH_ENTRIES,
  expandEntries,
  presetKind,
} from '../../src/publish/catalogue.mjs';
import {
  buildManifest,
  keyLabel,
  slugFor,
  structureLabel,
  trackEntry,
  trackSeed,
} from '../../src/publish/manifest.mjs';

function build(preset, style) {
  const spec = parseSpec({ ...defaultPreset(preset), style });
  return { preset, style, kind: presetKind(preset), spec, timeline: buildTimeline(spec) };
}

describe('publish catalogue', () => {
  it('ships a curated set with unique slugs', () => {
    const entries = expandEntries();
    const slugs = entries.map((e) => slugFor(e.preset, e.style));
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(entries.length).toBe(PUBLISH_ENTRIES.length);
  });

  it('name only known styles and presets that resolve', () => {
    for (const entry of expandEntries()) {
      expect(entry.style === BELLS_STYLE || STYLE_NAMES.includes(entry.style)).toBe(true);
      expect(() => build(entry.preset, entry.style)).not.toThrow();
    }
  });

  it('covers every music genre and the bells-only case', () => {
    const styles = new Set(expandEntries().map((e) => e.style));
    for (const style of MUSIC_STYLES) expect(styles.has(style)).toBe(true);
    expect(styles.has(BELLS_STYLE)).toBe(true);
  });

  it('--matrix is a strict superset of the curated set', () => {
    const curated = new Set(expandEntries().map((e) => slugFor(e.preset, e.style)));
    const matrix = expandEntries({ matrix: true });
    expect(matrix.length).toBeGreaterThan(curated.size);
    for (const slug of curated) {
      expect(matrix.some((e) => slugFor(e.preset, e.style) === slug)).toBe(true);
    }
    // Every matrix entry is unique too.
    const slugs = matrix.map((e) => slugFor(e.preset, e.style));
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('gives every house track the hand-written score, and no other track one', () => {
    // The score is keyed by style, so a house track plays the hand-written
    // groove whatever its interval shape is.
    for (const entry of expandEntries()) {
      expect(entry.score, entry.slug).toBe(entry.style === 'house' ? 'content/score.house' : null);
    }
    // The matrix has to carry it too, or a full publish loses the groove.
    for (const entry of expandEntries({ matrix: true })) {
      expect(entry.score, entry.slug).toBe(entry.style === 'house' ? 'content/score.house' : null);
    }
  });
});

describe('the published score', () => {
  it('exists, parses, and covers every section the timeline uses', async () => {
    // A typo in the catalogue's score path would publish the style default
    // instead of the written groove, and nothing else would say so.
    const file = fromRoot('content', 'score.house');
    expect(existsSync(file)).toBe(true);
    const sources = parseScore(await readFile(file, 'utf8'));
    for (const kind of SECTION_KINDS) expect(sources, kind).toHaveProperty(kind);
  });

  it('declares the key it plays in', async () => {
    const text = await readFile(fromRoot('content', 'score.house'), 'utf8');
    expect(scoreKey(text)).toBe('A minor');
  });
});

/**
 * The continuous shape, built directly rather than from a preset: `emom-10-0`
 * was removed from the catalogue because an interval workout with no rest is not
 * an interval workout, but `rest: 0` is still a legal ad-hoc request and the
 * manifest must describe it correctly.
 */
function continuous() {
  const spec = parseSpec({ reps: 10, work: 60, rest: 0, style: 'techno' });
  return { preset: 'ad-hoc', style: 'techno', kind: 'custom', spec, timeline: buildTimeline(spec) };
}

describe('structureLabel', () => {
  it('reads as a structure, never an exercise', () => {
    const { spec } = build('classic-hiit-45-15', 'techno');
    expect(structureLabel(spec)).toBe('12 × 45s / 15s');
  });

  it('says "no rest" for the continuous shape', () => {
    expect(structureLabel(continuous().spec)).toBe('10 × 60s, no rest');
  });

  it('handles a fractional interval exactly', () => {
    const spec = parseSpec({ reps: 4, work: 22.5, rest: 7.5, style: 'techno' });
    expect(structureLabel(spec)).toBe('4 × 22.5s / 7.5s');
  });
});

describe('keyLabel', () => {
  it('names each genre its own key', () => {
    expect(keyLabel('techno')).toBe('A minor');
    expect(keyLabel('house')).toBe('D dorian');
    expect(keyLabel('dnb')).toBe('F minor');
    expect(keyLabel('house-chill')).toBe('G minor');
    expect(keyLabel('dark-dubstep-dnb')).toBe('E phrygian');
  });

  it('has no key for bells-only', () => {
    expect(keyLabel(BELLS_STYLE)).toBeNull();
  });
});

describe('trackEntry', () => {
  it('derives the whole card from the spec and timeline', () => {
    const item = build('classic-hiit-45-15', 'techno');
    const entry = trackEntry(item);

    expect(entry.slug).toBe('classic-hiit-45-15--techno');
    expect(entry.title).toBe('12 × 45s / 15s — Techno');
    expect(entry.styleLabel).toBe('Techno');
    expect(entry.key).toBe('A minor');
    expect(entry.music).toBe('dirt');
    expect(entry.structure.continuous).toBe(false);
    expect(entry.structure.reps).toBe(12);
    expect(entry.audio).toBeNull();
  });

  it('carries a segment per timeline segment, in seconds', () => {
    const item = build('classic-hiit-45-15', 'techno');
    const entry = trackEntry(item);
    expect(entry.segments).toHaveLength(item.timeline.segments.length);
    for (const segment of entry.segments) {
      expect(typeof segment.startSec).toBe('number');
      expect(typeof segment.endSec).toBe('number');
      expect(segment.endSec).toBeGreaterThan(segment.startSec);
    }
    expect(entry.cues.length).toBeGreaterThan(item.spec.reps);
  });

  it('marks a continuous workout and drops the rest segments', () => {
    const entry = trackEntry(continuous());
    expect(entry.structure.continuous).toBe(true);
    expect(entry.structure.restSec).toBe(0);
    expect(entry.segments.some((s) => s.kind === 'rest')).toBe(false);
  });

  it('never ships a continuous track', () => {
    // Nothing in the catalogue is a no-rest workout, so a published site never
    // offers one (docs/publish-scope.md).
    for (const entry of expandEntries().map((e) => trackEntry(build(e.preset, e.style)))) {
      expect(entry.structure.continuous, entry.slug).toBe(false);
    }
  });

  it('labels the bells-only track without a genre', () => {
    const item = build('bells-only-45-15', BELLS_STYLE);
    const entry = trackEntry(item);
    expect(entry.styleLabel).toBe('Bells only');
    expect(entry.key).toBeNull();
    expect(entry.title).toContain('Bells only');
  });

  it('shows the key a hand-written score declares', () => {
    // The house style is D dorian and the house groove is written in A minor,
    // so the card has to say what the music actually is.
    const item = build('classic-hiit-45-15', 'house');
    expect(trackEntry(item).key).toBe('D dorian');
    expect(trackEntry({ ...item, key: 'A minor' }).key).toBe('A minor');
  });

  it('never names a body part, movement or discipline', () => {
    // D2: the only free text on the card is a structure label and a genre.
    const banned = /squat|push|lunge|burpee|run|row|bike|press|curl|core|abs|leg|arm|chest|back/i;
    for (const entry of expandEntries().map((e) => trackEntry(build(e.preset, e.style)))) {
      expect(`${entry.title} ${entry.structure.label} ${entry.presetSummary}`).not.toMatch(banned);
    }
  });
});

describe('trackSeed', () => {
  it('is a pure function of the base seed and the slug', () => {
    // This is the whole point. `selectPhrases` consumes one PRNG stream per
    // workout, so a shared base seed made each track's wording depend on how many
    // draws came before it in the catalogue — adding one entry re-worded the
    // others and invalidated their cached clips. Depending only on the slug is
    // what makes "re-publish at the same seed is a no-op" true.
    expect(trackSeed(1, 'classic-hiit-45-15--techno')).toBe(trackSeed(1, 'classic-hiit-45-15--techno'));
    expect(trackSeed(1, 'steady-30-30--techno')).not.toBe(trackSeed(1, 'classic-hiit-45-15--techno'));
    expect(trackSeed(2, 'steady-30-30--techno')).not.toBe(trackSeed(1, 'steady-30-30--techno'));
  });

  it('stays a positive int32, so it survives the seed schema and the manifest', () => {
    for (const base of [1, 2, 99, 12345]) {
      for (const entry of expandEntries({ matrix: true })) {
        const seed = trackSeed(base, slugFor(entry.preset, entry.style));
        expect(Number.isInteger(seed)).toBe(true);
        expect(seed).toBeGreaterThan(0);
        expect(seed).toBeLessThanOrEqual(2147483647);
      }
    }
  });

  it('gives every track in the catalogue, and in the matrix, its own seed', () => {
    for (const matrix of [false, true]) {
      const seeds = expandEntries({ matrix }).map((e) => trackSeed(1, slugFor(e.preset, e.style)));
      expect(new Set(seeds).size).toBe(seeds.length);
    }
  });

it('lands in the manifest as the seed that drew the wording', () => {
    const slug = slugFor('classic-hiit-45-15', 'techno');
    const spec = parseSpec({ ...defaultPreset('classic-hiit-45-15'), style: 'techno', seed: trackSeed(1, slug) });
    const entry = trackEntry({
      preset: 'classic-hiit-45-15',
      style: 'techno',
      kind: 'hiit',
      spec,
      timeline: buildTimeline(spec),
    });
    expect(entry.seed).toBe(trackSeed(1, slug));
  });
});

describe('buildManifest', () => {
  it('wraps tracks with a schema version', () => {
    const entries = expandEntries().map((e) => trackEntry(build(e.preset, e.style)));
    const manifest = buildManifest(entries, { generatedAt: null, app: { name: 'x' } });
    expect(manifest.schema).toBe(1);
    expect(manifest.generatedAt).toBeNull();
    expect(manifest.tracks).toHaveLength(entries.length);
  });
});
