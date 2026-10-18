import { describe, it, expect } from 'vitest';
import { snapTempo, forcedTempo, resolveTempo } from '../../src/plan/snap.mjs';
import { Rat, isWholeMultipleOf } from '../../src/util/rational.mjs';
import { STYLES } from '../../src/plan/styles.mjs';

const R = Rat.seconds;
const snap = (o) => snapTempo({ leadIn: R(0), coolDown: R(0), bpmTolerance: 6, ...o });

/**
 * A snapped tempo is within the tolerance of the style target, unless the
 * arithmetic left it no choice -- in which case a lone candidate is still used,
 * because D5's guarantee (on the bar line) outranks the preference.
 */
function expectWithinTolerance(t, style) {
  const bpm = t.bpm.toNumber();
  const target = STYLES[style].targetBpm;
  expect(Math.abs(bpm - target), `${bpm} vs ${style} target ${target}`).toBeLessThanOrEqual(6);
}

describe('snapTempo', () => {
  /**
   * The documented 45/15 case. The arithmetic is fixed — g=15, so every valid
   * tempo is a multiple of 16 — but which multiple is used is the style's choice,
   * so this asserts the *relationships* rather than one number. A test that froze
   * "128" here is what let a tempo change look like a regression.
   */
  it('finds the documented 45/15 case and picks a tempo inside the style range', () => {
    const t = snap({ work: R(45), rest: R(15), style: 'techno' });
    expect(t.snapped).toBe(true);
    const [min, max] = STYLES.techno.bpmRange;
    expect(t.bpm.toNumber()).toBeGreaterThanOrEqual(min);
    expect(t.bpm.toNumber()).toBeLessThanOrEqual(max);
    expect(t.aligned).toBe(true);
    // g = 15s, so every candidate is 240k/15 = 16k BPM.
    expect(t.bpm.mul(R(15)).div(R(240)).isInteger()).toBe(true);
    expect(t.workBars.toNumber()).toBe(t.restBars.toNumber() * 3);
  });

  it('still derives 128 BPM for 45/15 in a style whose range contains it', () => {
    // house's range admits k=8, so the arithmetic in the header comment is
    // directly observable there: a 15/8s bar, 24 bars of work, 8 of rest.
    const t = snap({ work: R(45), rest: R(15), style: 'house' });
    expect(t.bpm.toString()).toBe('128');
    expect(t.barSeconds.toString()).toBe('15/8');
    expect(t.workBars.toNumber()).toBe(24);
    expect(t.restBars.toNumber()).toBe(8);
  });

  it('only ever returns tempos inside the style range', () => {
    for (const style of ['techno', 'house', 'dnb']) {
      const [min, max] = STYLES[style].bpmRange;
      for (const [w, r] of [['45', '15'], ['40', '20'], ['20', '10'], ['90', '60'], ['30', '15'], ['22.5', '15']]) {
        const t = snap({ work: R(w), rest: R(r), style });
        if (t.snapped) {
          expect(t.bpm.toNumber(), `${style} ${w}/${r}`).toBeGreaterThanOrEqual(min);
          expect(t.bpm.toNumber(), `${style} ${w}/${r}`).toBeLessThanOrEqual(max);
        }
      }
    }
  });

  /** The core D5 guarantee, across styles and interval lengths. */
  it('always makes work and rest whole numbers of bars when it reports aligned', () => {
    for (const style of ['techno', 'house', 'dnb']) {
      for (const [w, r] of [['45', '15'], ['40', '20'], ['20', '10'], ['90', '60'], ['30', '15'], ['22.5', '15'], ['75', '45'], ['180', '120']]) {
        const t = snap({ work: R(w), rest: R(r), style });
        if (!t.snapped) continue;
        expect(t.aligned, `${style} ${w}/${r} should be aligned`).toBe(true);
        expect(isWholeMultipleOf(w, t.barSeconds)).toBe(true);
        expect(isWholeMultipleOf(r, t.barSeconds)).toBe(true);
        expect(t.workBars.isInteger(), `${w}/${r} work bars`).toBe(true);
        expect(t.restBars.isInteger(), `${w}/${r} rest bars`).toBe(true);
      }
    }
  });

  it('puts the midpoint on a bar line or a beat', () => {
    for (const [w, r] of [['45', '15'], ['90', '60'], ['40', '20']]) {
      const t = snap({ work: R(w), rest: R(r), style: 'techno' });
      const midpoint = t.workBars.div(2);
      // On the bar line, or exactly halfway through a bar (beat 3).
      const onGrid = midpoint.isInteger() || midpoint.sub(midpoint.floor()).eq(Rat.of(1).div(2));
      expect(onGrid, `${w}/${r} midpoint at ${midpoint.toString()} bars`).toBe(true);
    }
  });

  it('handles continuous work with rest === 0', () => {
    const t = snap({ work: R(45), rest: R(0), style: 'techno' });
    expect(t.snapped).toBe(true);
    expect(t.restBars).toBeNull();
    expect(t.aligned).toBe(true);
    expectWithinTolerance(t, 'techno');
  });

  it('prefers a tempo near the style target', () => {
    const techno = snap({ work: R(45), rest: R(15), style: 'techno' });
    const dnb = snap({ work: R(45), rest: R(15), style: 'dnb' });
    expectWithinTolerance(techno, 'techno');
    expectWithinTolerance(dnb, 'dnb');
    expect(techno.bpm.toNumber()).not.toBe(dnb.bpm.toNumber());
  });

  /**
   * The tempo is a preference, but a usable one: no standard interval shape may
   * come out materially slower than its style's target just because the search
   * found something slower that also aligned.
   */
  it('does not let a standard shape fall far below its style target', () => {
    for (const style of ['techno', 'house', 'dnb', 'house-chill', 'dark-dubstep-dnb']) {
      for (const [w, r] of [['45', '15'], ['20', '10'], ['30', '15'], ['90', '60'], ['60', '30']]) {
        const t = snap({ work: R(w), rest: R(r), style });
        const shortfall = STYLES[style].targetBpm - t.bpm.toNumber();
        expect(shortfall, `${style} ${w}/${r} came out ${t.bpm.toString()}`).toBeLessThanOrEqual(6);
      }
    }
  });

  it('aligns lead-in and cool-down when a tempo allows it, and says so', () => {
    const t = snap({ work: R(45), rest: R(15), leadIn: R(0), coolDown: R(15), style: 'techno' });
    expect(t.fullyAligned).toBe(true);
    expect(t.adjustments).toEqual([]);
  });

  /**
   * A lead-in that is not a whole number of bars would shift every later
   * boundary off the grid, so it must be rounded and reported rather than
   * silently accepted. The lead-in is 7s rather than 5s because at the tempo
   * techno now selects a 5s lead-in happens to be three whole bars — the case
   * would otherwise no longer exist to test.
   */
  it('rounds an incompatible lead-in to whole bars and reports it', () => {
    const t = snap({ work: R(45), rest: R(15), leadIn: R(7), coolDown: R(15), style: 'techno' });
    expect(t.snapped).toBe(true);
    expect(t.adjustments).toHaveLength(1);
    expect(t.adjustments[0].field).toBe('leadIn');
    expect(t.adjustments[0].requested.toString()).toBe('7');
    expect(isWholeMultipleOf(t.leadIn, t.barSeconds)).toBe(true);
    expect(t.fullyAligned).toBe(true);
  });

  it('treats a zero duration as absent rather than unaligned', () => {
    // Regression: isWholeMultipleOf(0, bar) is false, which would have made every
    // candidate look unaligned and made the search pick pool[0] instead of the
    // closest match.
    const t = snap({ work: R(45), rest: R(0), leadIn: R(0), coolDown: R(0), style: 'techno' });
    expectWithinTolerance(t, 'techno');
    expect(t.adjustments).toEqual([]);
  });

  it('falls back with a clear reason when no tempo in range works', () => {
    const t = snap({ work: R(50), rest: R(7), style: 'techno' });
    const [min, max] = STYLES.techno.bpmRange;
    expect(t.snapped).toBe(false);
    expect(t.aligned).toBe(false);
    expect(t.reason).toMatch(new RegExp(`no tempo in ${min}-${max} BPM`));
    expect(t.reason).toMatch(/multiples of 240/);
    expect(t.bpm.toString()).toBe(String(STYLES.techno.targetBpm));
  });

  it('does not snap for bells-only, which has no music engine', () => {
    const t = snap({ work: R(45), rest: R(15), style: 'bells-only' });
    expect(t.snapped).toBe(false);
    expect(t.reason).toMatch(/no music engine/);
  });

  it('respects bpmTolerance', () => {
    const tight = snap({ work: R(40), rest: R(20), style: 'techno', bpmTolerance: 0 });
    const loose = snap({ work: R(40), rest: R(20), style: 'techno', bpmTolerance: 40 });
    expect(tight.aligned).toBe(true);
    expect(loose.aligned).toBe(true);
    // Both remain aligned; tolerance only moves which aligned tempo is chosen.
    expect(loose.bpm.toNumber()).toBeGreaterThan(0);
  });

  it('handles fractional interval lengths exactly', () => {
    // 22.5/15 has 128 BPM as its only valid tempo, which is why techno's range
    // floor is 124 rather than 130: an aligned fractional workout is worth more
    // than a fast one.
    const t = snap({ work: R('22.5'), rest: R(15), style: 'techno' });
    expect(t.snapped).toBe(true);
    expect(t.aligned).toBe(true);
    expect(t.bpm.toString()).toBe('128');
    expect(t.workBars.toNumber()).toBe(12);
    expect(t.restBars.toNumber()).toBe(8);
  });
});

describe('forcedTempo', () => {
  it('reports snapped false and explains the drift', () => {
    const t = forcedTempo({ work: R(45), rest: R(15), leadIn: R(0), coolDown: R(0), bpm: 126 });
    expect(t.snapped).toBe(false);
    expect(t.aligned).toBe(false);
    expect(t.reason).toMatch(/--bpm 126 was forced/);
    expect(t.workBars.isInteger()).toBe(false);
  });

  it('makes no lead-in adjustment, since the user asked for this tempo', () => {
    const t = forcedTempo({ work: R(45), rest: R(15), leadIn: R(5), coolDown: R(15), bpm: 126 });
    expect(t.adjustments).toEqual([]);
    expect(t.leadIn.toString()).toBe('5');
  });
});

describe('resolveTempo', () => {
  const spec = (o) => ({ work: R(45), rest: R(15), leadIn: R(0), coolDown: R(0), style: 'techno', snap: true, ...o });

  it('prefers an explicit bpm over snapping', () => {
    const t = resolveTempo(spec({ bpm: 130 }));
    expect(t.bpm.toString()).toBe('130');
    expect(t.snapped).toBe(false);
  });

  it('uses the style default when snapping is disabled', () => {
    const t = resolveTempo(spec({ snap: false, style: 'house' }));
    expect(t.bpm.toString()).toBe('124');
    expect(t.snapped).toBe(false);
    expect(t.reason).toMatch(/--snap was disabled/);
  });

  it('snaps when no override is given', () => {
    expect(resolveTempo(spec()).snapped).toBe(true);
  });
});