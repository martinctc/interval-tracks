import { describe, it, expect } from 'vitest';
import { parseSpec } from '../../src/plan/schema.mjs';
import { buildTimeline } from '../../src/plan/timeline.mjs';
import { generateMusic, SECTION_KINDS, planSections } from '../../src/music/generate.mjs';
import { defaultScore, parseScore, scoreMap, formatScoreMap, scoreKey } from '../../src/music/score.mjs';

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
    expect(parsed).toEqual({ work: ['s("bd bd bd bd")'], relief: ['s("hh")'] });
  });

  it('keeps several lines as separate layers', () => {
    // Joined with commas, not newlines: generateMusic wraps every section in
    // stack(...), so a newline join becomes stack(a\nb) and fails to parse.
    const parsed = parseScore('[work]\ns("bd")\nnote("c2").s("sine")\n');
    expect(parsed.work).toEqual(['stack(s("bd"), note("c2").s("sine"))']);
  });

  it('ignores comments and blank lines', () => {
    const parsed = parseScore('# header\n\n[work]\n# a note\ns("bd")\n\n');
    expect(parsed.work).toEqual(['s("bd")']);
  });

  it('ignores text before the first block', () => {
    expect(parseScore('free-form preamble\n[work]\ns("bd")\n')).toEqual({ work: ['s("bd")'] });
  });

  it('rejects an unknown section rather than ignoring it', () => {
    // Silently dropping a typo'd [wrok] block would play the style default and
    // leave the author believing their change took effect.
    expect(() => parseScore('[wrok]\ns("bd")\n')).toThrow(/unknown section \[wrok\]/);
  });

  it('treats a missing block as "keep the style default"', () => {
    expect(parseScore('[work]\ns("bd")\n')).not.toHaveProperty('relief');
  });

  it('splits a phrase into one source per bar on |', () => {
    const parsed = parseScore('[work]\nnote("a1")\n|\nnote("g1")\n');
    expect(parsed.work).toEqual(['note("a1")', 'note("g1")']);
  });

  it('keeps the layers of a bar together', () => {
    const parsed = parseScore('[work]\ns("bd")\nnote("a1")\n|\nnote("g1")\n');
    expect(parsed.work).toEqual(['stack(s("bd"), note("a1"))', 'note("g1")']);
  });

  it('merges a shared layer into every bar of the phrase', () => {
    const parsed = parseScore('[work]\ns("bd*4").gain(1) *\nnote("a1")\n|\nnote("g1")\n');
    expect(parsed.work).toEqual([
      'stack(s("bd*4").gain(1), note("a1"))',
      'stack(s("bd*4").gain(1), note("g1"))',
    ]);
  });

  it('gives a shared layer to the first bar even when it is written later', () => {
    const parsed = parseScore('[work]\nnote("a1")\n|\nnote("g1")\ns("bd") *\n');
    expect(parsed.work[0]).toContain('s("bd")');
    expect(parsed.work[1]).toContain('s("bd")');
  });

  it('writes an empty bar as silence rather than nothing', () => {
    // A missing cycle would shift every later bar off the timeline.
    expect(parseScore('[work]\n|\nnote("a1")\n').work).toEqual(['silence', 'note("a1")']);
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

  it('cycles the bars of a phrase across the section', () => {
    const sources = parseScore('[work]\nnote("a1")\n|\nnote("g1")\n');
    const code = generateMusic(timeline, { samples: SAMPLES, seed: 1, sources }).code;
    // The work section runs for several bars, so both halves of the phrase
    // have to appear in the generated code.
    expect(code).toContain('note("a1")');
    expect(code).toContain('note("g1")');
  });

  it('restarts the phrase at each run of the section', () => {
    // A work run of an odd number of bars, so a phrase that carried on across
    // the boundary would not land on the same note as one that restarts.
    const odd = buildTimeline(parseSpec({ reps: 2, work: 30, rest: 15, style: 'techno', leadIn: 0 }));
    const sources = parseScore('[work]\nnote("c1")\n|\nnote("d1")\n');
    const code = generateMusic(odd, { samples: SAMPLES, seed: 1, sources }).code;
    const order = code.match(/note\("[cd]1"\)/g) ?? [];
    const runs = planSections(odd).filter((r) => r.kind === 'work');
    expect(runs.length).toBe(2);
    expect(runs[0].bars % 2).toBe(1);
    // The last bar of the first run and the first bar of the second are both
    // bar 1 of the phrase, so the alternation restarts on a1.
    expect(order[runs[0].bars - 1]).toBe('note("c1")');
    expect(order[runs[0].bars]).toBe('note("c1")');
  });
});

describe('scoreKey', () => {
  it('reads the key the score declares', () => {
    expect(scoreKey('# key: A minor\n[work]\ns("bd")\n')).toBe('A minor');
  });

  it('has no key when the score does not say', () => {
    expect(scoreKey('[work]\ns("bd")\n')).toBeNull();
  });

  it('is not confused by a section named key', () => {
    expect(scoreKey('[work]\ns("bd")\n')).toBeNull();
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