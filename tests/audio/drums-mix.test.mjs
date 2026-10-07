import { describe, it, expect } from 'vitest';
import { renderDrum, renderDrumSet, drumFileMap, DRUM_NAMES } from '../../src/audio/drums.mjs';
import { bufferSeconds, peak, rms, toMono } from '../../src/audio/dsp.mjs';
import { duckProfile, applyDuck, DUCK_ATTACK_SEC, DUCK_RELEASE_SEC } from '../../src/audio/mix.mjs';
import { createBuffer, bufferFrames } from '../../src/audio/dsp.mjs';

describe('drum pack', () => {
  it('renders every voice', () => {
    const set = renderDrumSet();
    expect(Object.keys(set).sort()).toEqual(['clap', 'closedHat', 'kick', 'openHat', 'perc', 'rim']);
  });

  it('produces audible, normalised hits', () => {
    for (const [name, buf] of Object.entries(renderDrumSet())) {
      expect(peak(buf), name).toBeGreaterThan(0.3);
      expect(peak(buf), name).toBeLessThanOrEqual(1);
      expect(bufferSeconds(buf), name).toBeGreaterThan(0.05);
    }
  });

  it('maps every voice to a Strudel sound id', () => {
    const map = drumFileMap();
    for (const id of Object.values(DRUM_NAMES)) {
      expect(map[id], id).toMatch(/\.wav$/);
    }
    expect(map.bd).toBe('kick.wav');
    expect(map.hh).toBe('closed-hat.wav');
  });

  it('rejects an unknown voice', () => {
    expect(() => renderDrum('nope')).toThrow(/unknown drum/);
  });

  it('is deterministic, unlike Strudel noise (D8)', () => {
    // Determinism is a project invariant; an unseeded drum pack would make every
    // render differ.
    const a = renderDrum('clap');
    const b = renderDrum('clap');
    expect(Array.from(a.audio)).toEqual(Array.from(b.audio));
  });

  it('renders a low kick and a bright hat', () => {
    const dominantHz = (buf) => {
      const mono = toMono(buf);
      let crossings = 0;
      for (let i = 1; i < mono.audio.length; i++) if (mono.audio[i - 1] < 0 !== mono.audio[i] < 0) crossings++;
      return crossings / 2 / bufferSeconds(mono);
    };
    expect(dominantHz(renderDrum('kick'))).toBeLessThan(200);
    expect(dominantHz(renderDrum('closedHat'))).toBeGreaterThan(2000);
  });

  it('makes the open hat ring longer than the closed one', () => {
    expect(bufferSeconds(renderDrum('openHat'))).toBeGreaterThan(bufferSeconds(renderDrum('closedHat')) * 3);
  });

  it('gives the clap several retriggered bursts', () => {
    const mono = toMono(renderDrum('clap'));
    const W = Math.floor(mono.sampling_rate * 0.005);
    const env = [];
    for (let w = 0; w * W < mono.audio.length; w++) {
      let sum = 0;
      for (let i = w * W; i < Math.min(mono.audio.length, (w + 1) * W); i++) sum += mono.audio[i] * mono.audio[i];
      env.push(Math.sqrt(sum / W));
    }
    // A clap is several fast bursts, so its early envelope must be non-monotonic:
    // rise, dip, rise again. A single hit would decay smoothly.
    const early = env.slice(0, Math.floor(0.06 / 0.005));
    let maxEnv = 0;
    for (const e of early) maxEnv = Math.max(maxEnv, e);
    let peaks = 0;
    for (let i = 2; i < early.length - 2; i++) {
      if (early[i] > early[i - 1] && early[i] >= early[i + 1] && early[i] > maxEnv * 0.35) { peaks++; i += 3; }
    }
    expect(peaks).toBeGreaterThanOrEqual(2);
  });
});

describe('duckProfile', () => {
  const rate = 44100;
  const seconds = 10;
  const totalFrames = seconds * rate;

  it('leaves the music alone when nothing is spoken', () => {
    const profile = duckProfile({ voiceSpans: [], duckDb: -9, totalFrames, sampling_rate: rate });
    // Loops, not Math.min(...profile): spreading 441k arguments overflows.
    let min = Infinity;
    for (const g of profile) if (g < min) min = g;
    expect(min).toBe(1);
  });

  it('ducks to the requested depth under a voice clip', () => {
    const profile = duckProfile({
      voiceSpans: [{ startSec: 4, endSec: 5 }],
      duckDb: -9,
      totalFrames,
      sampling_rate: rate,
    });
    const at = Math.round(4.5 * rate);
    const depthDb = 20 * Math.log10(profile[at]);
    expect(depthDb).toBeCloseTo(-9, 1);
  });

  it('returns to unity after the clip', () => {
    const profile = duckProfile({
      voiceSpans: [{ startSec: 4, endSec: 5 }],
      duckDb: -9,
      totalFrames,
      sampling_rate: rate,
    });
    expect(profile[Math.round(8 * rate)]).toBeCloseTo(1, 3);
  });

  it('ramps rather than stepping, so the music does not jump', () => {
    const profile = duckProfile({
      voiceSpans: [{ startSec: 4, endSec: 5 }],
      duckDb: -9,
      totalFrames,
      sampling_rate: rate,
    });
    const start = Math.round(4 * rate);
    expect(profile[start]).toBeCloseTo(1, 3);
    const mid = Math.round((4 + DUCK_ATTACK_SEC / 2) * rate);
    expect(profile[mid]).toBeLessThan(1);
    expect(profile[mid]).toBeGreaterThan(profile[Math.round(4.5 * rate)]);
  });

  it('takes the deepest value when clips overlap', () => {
    const profile = duckProfile({
      voiceSpans: [
        { startSec: 1, endSec: 2 },
        { startSec: 1.5, endSec: 2.5 },
      ],
      duckDb: -9,
      totalFrames,
      sampling_rate: rate,
    });
    expect(profile[Math.round(1.7 * rate)]).toBeLessThan(1);
    expect(profile[Math.round(1.7 * rate)]).toBeCloseTo(10 ** (-9 / 20), 2);
  });

  it('holds through the clip plus a tail, so the last syllable is not exposed', () => {
    const profile = duckProfile({
      voiceSpans: [{ startSec: 4, endSec: 5 }],
      duckDb: -9,
      totalFrames,
      sampling_rate: rate,
    });
    // Just after the clip ends it should still be ducked.
    expect(profile[Math.round(5.05 * rate)]).toBeLessThan(1);
  });

  it('never exceeds unity', () => {
    const profile = duckProfile({
      voiceSpans: Array.from({ length: 20 }, (_, i) => ({ startSec: i * 0.3, endSec: i * 0.3 + 0.4 })),
      duckDb: -6,
      totalFrames,
      sampling_rate: rate,
    });
    let max = 0;
    for (const g of profile) if (g > max) max = g;
    expect(max).toBeLessThanOrEqual(1);
  });

  it('releases over the release time, not instantly', () => {
    const profile = duckProfile({
      voiceSpans: [{ startSec: 4, endSec: 5 }],
      duckDb: -9,
      totalFrames,
      sampling_rate: rate,
    });
    // The ramp runs from (end - release) to end, where end is the clip end plus
    // the 0.1s tail.
    const end = Math.round((5 + 0.1) * rate);
    const releaseStart = Math.round((end - DUCK_RELEASE_SEC * rate) * 0.5) + Math.round(4 * rate) - Math.round(4 * rate);
    const duringRelease = profile[Math.round(end - DUCK_RELEASE_SEC * rate * 0.5)];
    const laterRelease = profile[Math.round(end - DUCK_RELEASE_SEC * rate * 0.1)];
    void releaseStart;
    expect(duringRelease).toBeLessThan(1);
    expect(laterRelease).toBeGreaterThan(duringRelease);
  });
});

describe('applyDuck', () => {
  it('scales the music by the profile', () => {
    const music = createBuffer({ seconds: 1, sampling_rate: 8000, channels: 1 });
    music.audio.fill(0.5);
    const profile = new Float32Array(bufferFrames(music)).fill(0.5);
    applyDuck(music, profile);
    expect(music.audio[0]).toBeCloseTo(0.25, 5);
  });

  it('scales both stereo channels', () => {
    const music = createBuffer({ seconds: 1, sampling_rate: 8000, channels: 2 });
    music.audio.fill(0.5);
    applyDuck(music, new Float32Array(bufferFrames(music)).fill(0.5));
    expect(music.audio[0]).toBeCloseTo(0.25, 5);
    expect(music.audio[1]).toBeCloseTo(0.25, 5);
  });
});