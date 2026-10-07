import { describe, it, expect } from 'vitest';
import { renderBell, renderBellSet, BELL_SPECS, BELL_VOCABULARY } from '../../src/audio/bells.mjs';
import { bufferSeconds, peak, toMono, rms } from '../../src/audio/dsp.mjs';

const energyWindows = (buf, windowSec = 0.02) => {
  const mono = toMono(buf);
  const W = Math.floor(mono.sampling_rate * windowSec);
  const out = [];
  for (let w = 0; w * W < mono.audio.length; w++) {
    let sum = 0;
    for (let i = w * W; i < Math.min(mono.audio.length, (w + 1) * W); i++) sum += mono.audio[i] * mono.audio[i];
    out.push(Math.sqrt(sum / W));
  }
  return out;
};

describe('bell vocabulary', () => {
  it('defines every cue the planner can emit', () => {
    for (const name of ['workStart', 'workEnd', 'intervalMidpoint', 'countdown', 'introChime', 'outroChime']) {
      expect(BELL_SPECS[name], name).toBeTruthy();
    }
  });

  it('documents what each cue means', () => {
    for (const name of Object.keys(BELL_SPECS)) {
      expect(BELL_VOCABULARY[name], name).toBeTruthy();
    }
  });

  it('rejects an unknown cue name', () => {
    expect(() => renderBell('nope')).toThrow(/unknown bell/);
  });
});

describe('renderBell', () => {
  it('produces audible, non-clipping audio', () => {
    for (const name of Object.keys(BELL_SPECS)) {
      const buf = renderBell(name);
      expect(peak(buf), name).toBeGreaterThan(0.3);
      expect(peak(buf), name).toBeLessThanOrEqual(1);
      expect(bufferSeconds(buf), name).toBeGreaterThan(0.05);
    }
  });

  it('renders stereo at the project rate', () => {
    const buf = renderBell('workStart');
    expect(buf.channels).toBe(2);
    expect(buf.sampling_rate).toBe(44100);
  });

  it('is deterministic', () => {
    const a = renderBell('workEnd');
    const b = renderBell('workEnd');
    expect(Array.from(a.audio)).toEqual(Array.from(b.audio));
  });

  it('ends at zero, so a bell cannot ring into the next cue', () => {
    for (const name of Object.keys(BELL_SPECS)) {
      const mono = toMono(renderBell(name));
      expect(Math.abs(mono.audio[mono.audio.length - 1]), name).toBeLessThan(1e-6);
    }
  });

  it('starts near zero, so there is no click', () => {
    for (const name of Object.keys(BELL_SPECS)) {
      const mono = toMono(renderBell(name));
      expect(Math.abs(mono.audio[0]), name).toBeLessThan(1e-6);
    }
  });
});

describe('single versus double strikes', () => {
  it('renders a single strike for workStart', () => {
    const windows = energyWindows(renderBell('workStart'));
    const peakLevel = Math.max(...windows);
    // Count sustained regions of sound, allowing a short dip for the decay wobble.
    let regions = 0;
    let sounding = false;
    for (const e of windows) {
      if (!sounding && e > peakLevel * 0.5) { regions++; sounding = true; }
      else if (sounding && e < peakLevel * 0.08) sounding = false;
    }
    expect(regions).toBe(1);
  });

  it('renders two strikes for workEnd, separated by gapSec', () => {
    const buf = renderBell('workEnd');
    const gap = BELL_SPECS.workEnd.gapSec;
    const windows = energyWindows(buf);
    const peakLevel = Math.max(...windows);
    // Energy must dip between the two strikes and rise again after the gap.
    const gapStart = Math.floor((gap * 0.6) / 0.02);
    const gapEnd = Math.floor((gap * 1.6) / 0.02);
    const inGap = Math.max(...windows.slice(gapStart, gapEnd));
    expect(inGap, 'a dip between strikes').toBeLessThan(peakLevel);
    const after = Math.max(...windows.slice(gapEnd, gapEnd + 20));
    expect(after, 'second strike present').toBeGreaterThan(peakLevel * 0.2);
  });

  it('overlays strikes rather than concatenating them', () => {
    // Regression: the second hit was appended after the first one's full length,
    // so a "double" was two single bells ~1.2s apart instead of ~0.16s.
    const spec = BELL_SPECS.workEnd;
    const expected = spec.seconds + spec.gapSec * (spec.hits - 1);
    expect(bufferSeconds(renderBell('workEnd'))).toBeCloseTo(expected, 2);
  });

  it('gives the midpoint ping its own, shorter, drier ring', () => {
    // D4: it must not read as a repeat of the work-start bell.
    expect(BELL_SPECS.intervalMidpoint.seconds).toBeLessThan(BELL_SPECS.workStart.seconds);
    expect(BELL_SPECS.intervalMidpoint.tau).toBeLessThan(BELL_SPECS.workStart.tau);
    expect(BELL_SPECS.intervalMidpoint.fundamental).toBeGreaterThan(BELL_SPECS.workStart.fundamental);
  });

  it('puts the workEnd bell below the workStart bell', () => {
    expect(BELL_SPECS.workEnd.fundamental).toBeLessThan(BELL_SPECS.workStart.fundamental);
  });
});

describe('renderBellSet', () => {
  it('renders every cue once', () => {
    const set = renderBellSet();
    expect(Object.keys(set).sort()).toEqual(Object.keys(BELL_SPECS).sort());
    for (const [name, buf] of Object.entries(set)) {
      expect(rms(buf), name).toBeGreaterThan(0.01);
    }
  });

  it('keeps cues distinguishable by length and register', () => {
    const set = renderBellSet();
    expect(bufferSeconds(set.intervalMidpoint)).toBeLessThan(bufferSeconds(set.workEnd));
    expect(bufferSeconds(set.countdown)).toBeLessThan(bufferSeconds(set.intervalMidpoint));
  });
});