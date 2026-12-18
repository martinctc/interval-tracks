import { describe, it, expect } from 'vitest';
import { parseSpec, safeParseSpec, specSchema } from '../../src/plan/schema.mjs';
import { Rat } from '../../src/util/rational.mjs';

describe('specSchema defaults', () => {
  it('supplies every default', () => {
    const spec = parseSpec({ work: 45, rest: 15 });
    expect(spec).toMatchObject({
      name: 'workout',
      label: 'interval workout',
      reps: 8,
      style: 'techno',
      snap: true,
      bpmTolerance: 6,
      seed: 1,
    });
    expect(spec.cues).toEqual({
      intro: true,
      boundary: true,
      midpoint: true,
      midpointVoice: false,
      workStartVoice: false,
      countdown: true,
      progress: true,
      encouragement: true,
      outro: true,
    });
    expect(spec.mix.format).toBe('mp3');
    expect(spec.voice.voiceId).toBe('af_heart');
  });

  /**
   * Regression test. `leadIn: nonNegativeRat(...).default(0)` substituted a raw
   * Number and skipped the transform, so defaulted durations arrived as numbers
  * instead of Rat and crashed snap.mjs with "v.isPositive is not a function".
   * `(0).toString()` looks like a valid rational, which is why it passed a
   * naive eyeball check. `.prefault()` runs the default through the schema.
   */
  it('returns Rat for every duration field, including defaulted ones', () => {
    const spec = parseSpec({ work: 45, rest: 15 });
    for (const field of ['work', 'rest', 'leadIn', 'coolDown']) {
      expect(spec[field], `${field} must be a Rat`).toBeInstanceOf(Rat);
    }
    // And when a duration IS supplied, it is still exact.
    const explicit = parseSpec({ work: '22.5', rest: '15', leadIn: 5, coolDown: 15 });
    expect(explicit.work.toString()).toBe('45/2');
    expect(explicit.leadIn).toBeInstanceOf(Rat);
    expect(explicit.coolDown).toBeInstanceOf(Rat);
  });

  it('parses decimal strings exactly', () => {
    expect(parseSpec({ work: '0.1', rest: '0.2' }).work.eq(Rat.of('1/10'))).toBe(true);
  });

  it('keeps midpoint halfSeconds-like offsets exact', () => {
    expect(parseSpec({ work: 45, rest: 15, halfway: { sec: '20' } }).halfway.sec.toString()).toBe('20');
  });
});

describe('specSchema validation', () => {
  it('rejects a non-numeric duration', () => {
    const r = safeParseSpec({ work: 'abc', rest: 15 });
    expect(r.ok).toBe(false);
    expect(r.error.issues[0].message).toMatch(/decimal number/);
  });

  it('rejects zero work but allows zero rest', () => {
    expect(safeParseSpec({ work: 0, rest: 15 }).ok).toBe(false);
    expect(safeParseSpec({ work: 45, rest: 0 }).ok).toBe(true);
  });

  it('rejects negative durations', () => {
    expect(safeParseSpec({ work: -45, rest: 15 }).ok).toBe(false);
    expect(safeParseSpec({ work: 45, rest: -15 }).ok).toBe(false);
  });

  it('rejects unknown keys so typos surface', () => {
    const r = safeParseSpec({ work: 45, rest: 15, wod: 30 });
    expect(r.ok).toBe(false);
    expect(r.error.issues[0].message).toMatch(/Unrecognized key/);
  });

  it('rejects an unknown style', () => {
    expect(safeParseSpec({ work: 45, rest: 15, style: 'disco' }).ok).toBe(false);
  });

  it('rejects a non-integer or out-of-range reps', () => {
    expect(safeParseSpec({ work: 45, rest: 15, reps: 2.5 }).ok).toBe(false);
    expect(safeParseSpec({ work: 45, rest: 15, reps: 0 }).ok).toBe(false);
    expect(safeParseSpec({ work: 45, rest: 15, reps: 5000 }).ok).toBe(false);
  });

  it('accepts bpm together with the default snap (CLI resolves the conflict)', () => {
    // The schema must not reject this: --bpm implicitly disables snapping, and
    // only the CLI knows whether the user also passed --no-snap on purpose.
    expect(safeParseSpec({ work: 45, rest: 15, bpm: 126 }).ok).toBe(true);
  });

  it('validates the halfway variant', () => {
    expect(parseSpec({ work: 45, rest: 15, halfway: 'off' }).halfway).toBe('off');
    expect(parseSpec({ work: 45, rest: 15, halfway: { frac: 0.25 } }).halfway).toEqual({ frac: 0.25 });
    expect(safeParseSpec({ work: 45, rest: 15, halfway: { frac: 1.5 } }).ok).toBe(false);
    expect(safeParseSpec({ work: 45, rest: 15, halfway: { sec: 0 } }).ok).toBe(false);
  });

  it('validates mix bounds', () => {
    expect(safeParseSpec({ work: 45, rest: 15, mix: { targetLufs: -99 } }).ok).toBe(false);
    expect(safeParseSpec({ work: 45, rest: 15, mix: { targetLufs: -14 } }).ok).toBe(true);
  });

  it('is available as a raw zod schema', () => {
    expect(specSchema.safeParse({ work: 45, rest: 15 }).success).toBe(true);
  });
});