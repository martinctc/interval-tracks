import { describe, it, expect } from 'vitest';
import { parseSpec } from '../../src/plan/schema.mjs';
import { buildTimeline } from '../../src/plan/timeline.mjs';
import { generateMusic, SECTION_KINDS } from '../../src/music/generate.mjs';
import { defaultScore, parseScore, scoreMap, formatScoreMap } from '../../src/music/score.mjs';

const SAMPLES = { bd: 'BD0050.WAV', cp: 'HANDCLP0.wav', hh: 'HT50.WAV', oh: 'OH50.WAV', rim: 'SD0050.WAV', perc: 'LT50.WAV' };
const timeline = buildTimeline(parseSpec({ reps: 2, work: 45, rest: 15, style: 'techno', leadIn: 0 }));

describe('defaultScore', () => {
  it('produces a score for every style', () => {
    for (const style of ['techno', 'house', 'dnb']) {
      const text = defaultScore(style);
      expect(text, style).toContain('[work]');
      expect(parseScore(text), style).toHaveProperty('work');
    }
  });

  it('round-trips through parseScore', () => {
    const parsed = parseScore(defaultScore('techno'));
    for (const kind of SECTION_KINDS) expect(parsed, kind).toHaveProperty(kind);
  });

  it('documents the vocabulary it expects the author to use', () => {
    const text = defaultScore('techno');
    for (const word of ['note(', 'scale(', 'chord(', 'euclid(', 'ply(', 'db(-']) {
      expect(text, `score header should mention ${word}`).toContain(word);
    }
  });

  it('warns about gain in decibels, which inverts', () => {
    expect(defaultScore('techno')).toMatch(/gain takes a linear multiplier/);
  });

  it('emits no uninterpolated template syntax', () => {
    expect(defaultScore('techno')).not.toMatch(/\$\{|undefined|NaN/);
  });
});

describe('parseScore', () => {
  it('reads one block per section', () => {
    const parsed = parseScore('[work]\ns("bd bd bd bd")\n[relief]\ns("hh")\n');
    expect(parsed).toEqual({ work: 's("bd bd bd bd")', relief: 's("hh")' });
  });

  it('keeps several lines as separate layers', () => {
    // Joined with commas, not newlines: generateMusic wraps every section in
    // stack(...), so a newline join becomes stack(a\nb) and fails to parse.
    const parsed = parseScore('[work]\ns("bd")\nnote("c2").s("sine")\n');
    expect(parsed.work).toBe('stack(s("bd"), note("c2").s("sine"))');
  });

  it('ignores comments and blank lines', () => {
    const parsed = parseScore('# header\n\n[work]\n# a note\ns("bd")\n\n');
    expect(parsed.work).toBe('s("bd")');
  });

  it('ignores text before the first block', () => {
    expect(parseScore('free-form preamble\n[work]\ns("bd")\n')).toEqual({ work: 's("bd")' });
  });

  it('rejects an unknown section rather than ignoring it', () => {
    // Silently dropping a typo'd [wrok] block would play the style default and
    // leave the author believing their change took effect.
    expect(() => parseScore('[wrok]\ns("bd")\n')).toThrow(/unknown section \[wrok\]/);
  });

  it('treats a missing block as "keep the style default"', () => {
    expect(parseScore('[work]\ns("bd")\n')).not.toHaveProperty('relief');
  });
});

describe('a score overrides the style', () => {
  it('replaces the section it names', () => {
    const sources = parseScore('[work]\ns("cp cp cp cp").gain(0.5)\n');
    const code = generateMusic(timeline, { samples: SAMPLES, seed: 1, sources }).code;
    expect(code).toContain('s("cp cp cp cp").gain(0.5)');
  });

  it('leaves every other section on the style default', () => {
    const sources = parseScore('[work]\ns("cp cp cp cp").gain(0.5)\n');
    const code = generateMusic(timeline, { samples: SAMPLES, seed: 1, sources }).code;
    const fallback = generateMusic(timeline, { samples: SAMPLES, seed: 1 }).code;
    expect(code).not.toBe(fallback);
    // Relief is untouched, so its distinguishing layer is still there. Asserted
    // on the sub bass rather than a hat pattern, which gets retuned. The pitch
    // is the style's key root, so match it generically rather than as "c1".
    const reliefSine = fallback.match(/note\("[^"]*"\)\.s\("sine"\)\.decay\([^)]*\)\.gain\([^)]*\)/);
    expect(reliefSine).not.toBeNull();
    expect(code).toContain(reliefSine[0]);
  });

  it('lets a source vary per bar', () => {
    const sources = { work: (ctx) => `s("bd bd bd bd").gain(${ctx.barInSection === 0 ? 1 : 0.5})` };
    const code = generateMusic(timeline, { samples: SAMPLES, seed: 1, sources }).code;
    expect(code).toContain('.gain(1)');
    expect(code).toContain('.gain(0.5)');
  });
});

describe('scoreMap', () => {
  it('places every section bar on the timeline', () => {
    const { rows } = scoreMap(timeline);
    expect(rows.length).toBeGreaterThan(4);
    let expectedBar = 0;
    for (const row of rows) {
      expect(row.startBar, 'runs must be contiguous').toBe(expectedBar);
      expect(row.bars).toBeGreaterThan(0);
      expectedBar = row.startBar + row.bars;
    }
  });

  it('reports real times, not NaN', () => {
    const text = formatScoreMap(timeline);
    expect(text).not.toMatch(/NaN/);
    expect(text).toContain('0:00.00');
  });

  it('lines the first work start up with the lead-in', () => {
    const { rows } = scoreMap(timeline);
    const firstDrop = rows.find((r) => r.kind === 'drop');
    expect(firstDrop).toBeDefined();
    expect(firstDrop.times).not.toMatch(/NaN/);
  });
});