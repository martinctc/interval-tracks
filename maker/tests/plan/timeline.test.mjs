import { describe, it, expect } from 'vitest';
import { parseSpec } from '../../src/plan/schema.mjs';
import { buildTimeline, CUE_KINDS } from '../../src/plan/timeline.mjs';
import { defaultPreset, PRESET_NAMES, listPresets } from '../../src/plan/presets.mjs';
import { Rat } from '../../src/util/rational.mjs';

const timelineFor = (input) => buildTimeline(parseSpec(input));
const byKind = (tl, kind) => tl.cues.filter((c) => c.kind === kind);

describe('segments', () => {
  it('lays out lead-in, work/rest pairs, and cool-down contiguously', () => {
    const tl = timelineFor({ reps: 3, work: 45, rest: 15, leadIn: 5, coolDown: 10 });
    expect(tl.segments.map((s) => s.kind)).toEqual([
      'leadIn', 'work', 'rest', 'work', 'rest', 'work', 'coolDown',
    ]);
    for (let i = 1; i < tl.segments.length; i++) {
      expect(tl.segments[i].startSec.eq(tl.segments[i - 1].endSec), `gap before segment ${i}`).toBe(true);
    }
    expect(tl.segments[0].startSec.toString()).toBe('0');
    expect(tl.totalSec.eq(tl.segments.at(-1).endSec)).toBe(true);
  });

  it('omits the rest after the final work interval', () => {
    const tl = timelineFor({ reps: 3, work: 45, rest: 15 });
    expect(tl.restSpans).toHaveLength(2);
    expect(tl.workSpans).toHaveLength(3);
  });

  it('omits lead-in and cool-down when zero', () => {
    const tl = timelineFor({ reps: 2, work: 45, rest: 15 });
    expect(tl.segments.map((s) => s.kind)).toEqual(['work', 'rest', 'work']);
  });

  it('produces no rest spans for continuous work', () => {
    const tl = timelineFor({ reps: 4, work: 60, rest: 0 });
    expect(tl.restSpans).toHaveLength(0);
    expect(tl.segments).toHaveLength(4);
    expect(tl.totalSec.toNumber()).toBe(240);
  });

  it('handles a single interval with no rest', () => {
    const tl = timelineFor({ reps: 1, work: 60, rest: 15 });
    expect(tl.segments.map((s) => s.kind)).toEqual(['work']);
  });

  it('computes total duration exactly for a fractional interval', () => {
    const tl = timelineFor({ reps: 3, work: '22.5', rest: '17.5' });
    // 3 work + 2 rest
    expect(tl.totalSec.toNumber()).toBeCloseTo(3 * 22.5 + 2 * 17.5, 10);
  });
});

describe('cues', () => {
  it('emits one start, one midpoint and one end per interval', () => {
    const tl = timelineFor({ reps: 12, work: 45, rest: 15 });
    expect(byKind(tl, CUE_KINDS.WORK_START)).toHaveLength(12);
    expect(byKind(tl, CUE_KINDS.INTERVAL_MIDPOINT)).toHaveLength(12);
    expect(byKind(tl, CUE_KINDS.WORK_END)).toHaveLength(12);
  });

  it('places the midpoint at the middle of the work interval', () => {
    const tl = timelineFor({ reps: 3, work: 40, rest: 20, halfway: { frac: 0.5 } });
    for (const cue of byKind(tl, CUE_KINDS.INTERVAL_MIDPOINT)) {
      const work = tl.workSpans.find((s) => s.rep === cue.rep);
      expect(cue.atSec.sub(work.startSec).toNumber()).toBeCloseTo(20, 10);
    }
  });

  it('honours an absolute halfway offset', () => {
    const tl = timelineFor({ reps: 2, work: 40, rest: 20, halfway: { sec: 20 } });
    const first = byKind(tl, CUE_KINDS.INTERVAL_MIDPOINT)[0];
    expect(first.atSec.sub(tl.workSpans[0].startSec).toNumber()).toBe(20);
  });

  it('drops the midpoint and warns when the offset falls outside the interval', () => {
    const tl = timelineFor({ reps: 2, work: 40, rest: 20, halfway: { sec: 60 } });
    expect(byKind(tl, CUE_KINDS.INTERVAL_MIDPOINT)).toHaveLength(0);
    expect(tl.diagnostics.some((d) => d.code === 'halfway-outside-work')).toBe(true);
  });

  it('emits no midpoint cues when halfway is off', () => {
    const tl = timelineFor({ reps: 4, work: 40, rest: 20, halfway: 'off' });
    expect(byKind(tl, CUE_KINDS.INTERVAL_MIDPOINT)).toHaveLength(0);
  });

  it('emits countdown beeps in the final seconds of the lead-in', () => {
    const tl = timelineFor({ reps: 2, work: 45, rest: 15, leadIn: 6 });
    // The lead-in may have been rounded to whole bars, so measure against the
    // effective duration rather than the requested one.
    const leadIn = tl.segments[0].durationSec;
    const beeps = byKind(tl, CUE_KINDS.COUNTDOWN);
    expect(beeps.map((b) => b.ordinal)).toEqual([3, 2, 1]);
    expect(beeps.at(-1).atSec.eq(leadIn.sub(Rat.of(1)))).toBe(true);
    expect(beeps[0].atSec.eq(leadIn.sub(Rat.of(3)))).toBe(true);
  });

  it('warns when the lead-in is too short for three beeps', () => {
    const tl = timelineFor({ reps: 2, work: 45, rest: 15, leadIn: 1.4 });
    const beeps = byKind(tl, CUE_KINDS.COUNTDOWN);
    expect(beeps.length).toBeLessThan(3);
    expect(tl.diagnostics.some((d) => d.code === 'short-lead-in')).toBe(true);
  });

  it('warns when the intro has no room before the first work bell', () => {
    const withRoom = timelineFor({ reps: 2, work: 45, rest: 15, leadIn: 5 });
    expect(withRoom.diagnostics.some((d) => d.code === 'intro-overlaps-work')).toBe(false);
    const noRoom = timelineFor({ reps: 2, work: 45, rest: 15, leadIn: 0 });
    expect(noRoom.diagnostics.some((d) => d.code === 'intro-overlaps-work')).toBe(true);
  });

  /**
   * D4: intervalMidpoint and trackHalfway are different signals and must not be
   * collapsed into one another.
   */
  it('distinguishes trackHalfway from intervalMidpoint', () => {
    const tl = timelineFor({ reps: 12, work: 45, rest: 15 });
    const halfway = byKind(tl, CUE_KINDS.TRACK_HALFWAY);
    expect(halfway).toHaveLength(1);
    // After 6 of 12 rounds.
    expect(halfway[0].rep).toBe(7);
    expect(halfway[0].roundsCompleted).toBe(6);
    // Never the same moment as a midpoint.
    const mid = byKind(tl, CUE_KINDS.INTERVAL_MIDPOINT);
    expect(mid.some((m) => m.atSec.eq(halfway[0].atSec))).toBe(false);
  });

  it('suppresses trackHalfway when it would collide with the final round', () => {
    const tl = timelineFor({ reps: 2, work: 45, rest: 15 });
    expect(byKind(tl, CUE_KINDS.TRACK_HALFWAY)).toHaveLength(0);
    expect(byKind(tl, CUE_KINDS.FINAL_ROUND)).toHaveLength(1);
  });

  it('suppresses trackHalfway for a single interval', () => {
    const tl = timelineFor({ reps: 1, work: 60, rest: 0 });
    expect(byKind(tl, CUE_KINDS.TRACK_HALFWAY)).toHaveLength(0);
    expect(byKind(tl, CUE_KINDS.FINAL_ROUND)).toHaveLength(0);
  });

  it('flags the final round', () => {
    const tl = timelineFor({ reps: 8, work: 45, rest: 15 });
    const finalRound = byKind(tl, CUE_KINDS.FINAL_ROUND);
    expect(finalRound).toHaveLength(1);
    expect(finalRound[0].rep).toBe(8);
    expect(finalRound[0].atSec.eq(tl.workSpans.at(-1).startSec)).toBe(true);
  });

  it('places the outro at the end of the final work interval', () => {
    const tl = timelineFor({ reps: 3, work: 45, rest: 15, coolDown: 20 });
    const outro = byKind(tl, CUE_KINDS.OUTRO);
    expect(outro).toHaveLength(1);
    expect(outro[0].atSec.eq(tl.workSpans.at(-1).endSec)).toBe(true);
  });

  it('sorts cues by time', () => {
    const tl = timelineFor({ reps: 6, work: 45, rest: 15, leadIn: 5, coolDown: 15 });
    for (let i = 1; i < tl.cues.length; i++) {
      expect(tl.cues[i].atSec.gte(tl.cues[i - 1].atSec), `cue ${i} out of order`).toBe(true);
    }
  });

  it('never places a cue after the track ends', () => {
    for (const preset of PRESET_NAMES) {
      const tl = buildTimeline(parseSpec(defaultPreset(preset)));
      for (const cue of tl.cues) {
        expect(cue.atSec.lte(tl.totalSec), `${preset}: ${cue.kind} at ${cue.atSec} exceeds ${tl.totalSec}`).toBe(true);
      }
    }
  });

  it('respects the cue toggles', () => {
    const off = timelineFor({
      reps: 4, work: 45, rest: 15, leadIn: 5,
      cues: { boundary: false, midpoint: false, intro: false, outro: false, countdown: false, progress: false },
    });
    expect(off.cues).toHaveLength(0);
  });
});

describe('deadlines', () => {
  it('gives every cue a deadline strictly after it', () => {
    for (const preset of PRESET_NAMES) {
      const tl = buildTimeline(parseSpec(defaultPreset(preset)));
      for (const cue of tl.cues) {
        expect(cue.deadline.gt(cue.atSec), `${preset}: ${cue.kind} deadline not after it`).toBe(true);
      }
    }
  });

  it('sets the work-start deadline to the work end', () => {
    const tl = timelineFor({ reps: 2, work: 45, rest: 15 });
    const start = byKind(tl, CUE_KINDS.WORK_START)[0];
    expect(start.deadline.eq(start.atSec.add(Rat.of(45)))).toBe(true);
  });

  it('gives the intro until the lead-in ends', () => {
    const tl = timelineFor({ reps: 2, work: 45, rest: 15, leadIn: 6 });
    expect(byKind(tl, CUE_KINDS.INTRO)[0].deadline.eq(tl.segments[0].endSec)).toBe(true);
  });
});

/**
 * A cue is musically on-grid if its bar position is a whole number (a bar line)
 * or a whole number plus a half (beat 3, since a bar has four beats). A midpoint
 * falls on a half bar whenever the work interval is an odd number of bars, which
 * is correct rather than a defect.
 */
const onGrid = (barPos) => {
  if (!barPos) return true;
  if (barPos.isInteger()) return true;
  return barPos.sub(barPos.floor()).eq(Rat.of(1).div(2));
};

/** The D5 guarantee, verified end to end rather than just in snap.mjs. */
describe('bar alignment', () => {
  it('puts every interval boundary on a bar line for every preset', () => {
    for (const preset of PRESET_NAMES) {
      const tl = buildTimeline(parseSpec(defaultPreset(preset)));
      if (!tl.tempo.snapped) continue; // bells-only has no tempo
      for (const cue of tl.cues) {
        // Countdown beeps are deliberately 1s apart, so off-grid by design.
        // Midpoints sit on a half bar when work is an odd number of bars, and are
        // covered by the on-grid test below.
        if (cue.kind === CUE_KINDS.COUNTDOWN || cue.kind === CUE_KINDS.INTERVAL_MIDPOINT) continue;
        expect(
          cue.barPos.isInteger(),
          `${preset}: ${cue.kind} at ${cue.atSec.toString()}s is at bar ${cue.barPos.toString()}, not a bar line`
        ).toBe(true);
      }
    }
  });

  it('keeps midpoints on a bar line or beat 3', () => {
    for (const preset of PRESET_NAMES) {
      const tl = buildTimeline(parseSpec(defaultPreset(preset)));
      if (!tl.tempo.snapped) continue;
      for (const cue of byKind(tl, CUE_KINDS.INTERVAL_MIDPOINT)) {
        expect(onGrid(cue.barPos), `${preset}: midpoint at bar ${cue.barPos.toString()}`).toBe(true);
      }
    }
  });

  it('applies the lead-in adjustment and warns about it', () => {
    // A 7s lead-in, because at the tempo techno now selects a 5s lead-in is
    // already three whole bars and there is nothing left to adjust.
    const tl = timelineFor({ reps: 4, work: 45, rest: 15, leadIn: 7, style: 'techno' });
    expect(tl.tempo.adjustments.length).toBeGreaterThan(0);
    expect(tl.diagnostics.some((d) => d.code === 'leadIn-adjusted-for-bars')).toBe(true);
    // The adjusted lead-in is what the timeline actually uses.
    expect(tl.segments[0].durationSec.eq(tl.tempo.leadIn)).toBe(true);
  });
});

describe('presets', () => {
  it('all validate and build', () => {
    expect(PRESET_NAMES.length).toBeGreaterThan(0);
    for (const name of PRESET_NAMES) {
      const tl = buildTimeline(parseSpec(defaultPreset(name)));
      expect(tl.workSpans.length, name).toBeGreaterThan(0);
      expect(tl.totalSec.isPositive(), name).toBe(true);
    }
  });

  it('does not mutate the stored spec when defaulted', () => {
    const first = defaultPreset('sprint-30-15');
    const before = JSON.stringify(first);
    parseSpec(first);
    expect(JSON.stringify(first)).toBe(before);
  });

  it('lists a summary for each preset', () => {
    expect(listPresets()).toHaveLength(PRESET_NAMES.length);
    for (const p of listPresets()) expect(p.summary).toBeTruthy();
  });

  it('rejects an unknown preset name', () => {
    expect(() => defaultPreset('nope')).toThrow(/unknown preset/);
  });
});