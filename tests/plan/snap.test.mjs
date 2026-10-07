import { describe, it, expect } from 'vitest';
import { snapTempo, forcedTempo, resolveTempo } from '../../src/plan/snap.mjs';
import { Rat, isWholeMultipleOf } from '../../src/util/rational.mjs';
import { STYLES } from '../../src/plan/styles.mjs';

const R = Rat.seconds;
const snap = (o) => snapTempo({ leadIn: R(0), coolDown: R(0), bpmTolerance: 6, ...o });

describe('snapTempo', () => {
  it('finds the documented 45/15 case at exactly 128 BPM', () => {
    const t = snap({ work: R(45), rest: R(15), style: 'techno' });
    expect(t.snapped).toBe(true);
    expect(t.bpm.toString()).toBe('128');
    expect(t.barSeconds.toString()).toBe('15/8');
    expect(t.workBars.toNumber()).toBe(24);
    expect(t.restBars.toNumber()).toBe(8);
    expect(t.aligned).toBe(true);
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
    expect(t.bpm.toString()).toBe('128');
  });

  it('prefers a tempo near the style target', () => {
    const techno = snap({ work: R(45), rest: R(15), style: 'techno' });
    const dnb = snap({ work: R(45), rest: R(15), style: 'dnb' });
    expect(Math.abs(techno.bpm.toNumber() - 128)).toBeLessThanOrEqual(6);
    expect(Math.abs(dnb.bpm.toNumber() - 174)).toBeLessThanOrEqual(6);
    expect(techno.bpm.toNumber()).not.toBe(dnb.bpm.toNumber());
  });

  it('aligns lead-in and cool-down when a tempo allows it, and says so', () => {
    const t = snap({ work: R(45), rest: R(15), leadIn: R(0), coolDown: R(15), style: 'techno' });
    expect(t.fullyAligned).toBe(true);
    expect(t.adjustments).toEqual([]);
  });

  /**
   * A lead-in that is not a whole number of bars would shift every later
   * boundary off the grid, so it must be rounded and reported rather than
   * silently accepted.
   */
  it('rounds an incompatible lead-in to whole bars and reports it', () => {
    const t = snap({ work: R(45), rest: R(15), leadIn: R(5), coolDown: R(15), style: 'techno' });
    expect(t.snapped).toBe(true);
    expect(t.adjustments).toHaveLength(1);
    expect(t.adjustments[0].field).toBe('leadIn');
    expect(t.adjustments[0].requested.toString()).toBe('5');
    expect(isWholeMultipleOf(t.leadIn, t.barSeconds)).toBe(true);
    expect(t.fullyAligned).toBe(true);
  });

  it('treats a zero duration as absent rather than unaligned', () => {
    // Regression: isWholeMultipleOf(0, bar) is false, which would have made every
    // candidate look unaligned and made the search pick pool[0] instead of the
    // closest match.
    const t = snap({ work: R(45), rest: R(0), leadIn: R(0), coolDown: R(0), style: 'techno' });
    expect(t.bpm.toString()).toBe('128');
    expect(t.adjustments).toEqual([]);
  });

  it('falls back with a clear reason when no tempo in range works', () => {
    const t = snap({ work: R(50), rest: R(7), style: 'techno' });
    expect(t.snapped).toBe(false);
    expect(t.aligned).toBe(false);
    expect(t.reason).toMatch(/no tempo in 118-142 BPM/);
    expect(t.reason).toMatch(/multiples of 240/);
    expect(t.bpm.toString()).toBe('128');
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
    const t = snap({ work: R('22.5'), rest: R(15), style: 'techno' });
    expect(t.aligned).toBe(true);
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