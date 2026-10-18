import { describe, it, expect } from 'vitest';
import { coverSvg, burstGeometry, hexToHsl, coverSwatch } from '../../src/publish/cover.mjs';

/** A plausible spectrum: loud low end, a dip, some top. */
const bands = Array.from({ length: 64 }, (_, i) => {
  const t = i / 63;
  return Math.max(0, Math.min(1, 0.9 - t * 0.5 + 0.35 * Math.sin(t * 9)));
});

describe('hexToHsl', () => {
it('reads the hues the catalogue actually uses', () => {
    expect(hexToHsl('#4cc9f0')[0]).toBeCloseTo(194.3, 1);
    expect(hexToHsl('#f72585')[0]).toBeCloseTo(332.6, 1);
    expect(hexToHsl('#000000')).toEqual([0, 0, 0]);
  });

  it('falls back rather than throwing on something that is not a hex colour', () => {
    // The accent comes from the manifest, and a malformed one must not stop a
    // publish.
    expect(hexToHsl('rebeccapurple')).toEqual([200, 80, 60]);
    expect(hexToHsl(null)).toEqual([200, 80, 60]);
  });
});

describe('burstGeometry', () => {
  it('draws a line per band, starting at the same inner radius', () => {
    const bars = burstGeometry(bands, { size: 512 });
    expect(bars).toHaveLength(64);
    for (const bar of bars) {
      expect(Math.hypot(bar.x1 - bar.cx, bar.y1 - bar.cy)).toBeCloseTo(512 * 0.34, 3);
    }
  });

  it('starts at twelve o\'clock and runs clockwise', () => {
    const bars = burstGeometry(bands, { size: 512 });
    expect(bars[0].angle).toBeCloseTo(-90, 6);
    expect(bars[1].angle).toBeGreaterThan(bars[0].angle);
    // A quarter of the way round a 64-bar circle is straight down.
    expect(bars[16].angle).toBeCloseTo(0, 6);
  });

  it('gives a longer line to a louder band, and never a negative one', () => {
    const bars = burstGeometry([0, 0.5, 1], { size: 512 });
    expect(bars[1].length).toBeGreaterThan(bars[0].length);
    expect(bars[2].length).toBeGreaterThan(bars[1].length);
    for (const bar of burstGeometry([0, 0, 0], { size: 512 })) expect(bar.length).toBe(0);
  });
});

describe('coverSvg', () => {
  const svg = coverSvg({ bands, accent: '#4cc9f0', seed: 1 });

  it('is a standalone square SVG', () => {
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('viewBox="0 0 512 512"');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it('draws one bar per band', () => {
    expect((svg.match(/<line /g) ?? []).length).toBe(64);
  });

  it('contains no text at all', () => {
    // D2, enforced rather than documented: a cover image that named a discipline
    // or a body part would be publishing one, and text in a 512px square is noise
    // anyway.
    expect(svg).not.toMatch(/<text/i);
    // Word-bounded: an unanchored `arms?` matches the "ar" inside "start", which
    // every SVG has, and a test that fails on its own boilerplate gets deleted.
    expect(svg).not.toMatch(
      /\b(squat|push|lunge|burpee|run|row|core|abs|legs?|arms?|chest|back)\b/i
    );
  });

  it('is deterministic for the same bands, and different for different ones', () => {
    expect(coverSvg({ bands, accent: '#4cc9f0', seed: 1 })).toBe(svg);
    const other = [...bands];
    other[10] = 0;
    other[11] = 1;
    expect(coverSvg({ bands: other, accent: '#4cc9f0', seed: 1 })).not.toBe(svg);
  });

  it('changes with the accent and with the seed, but only a little for the seed', () => {
    expect(coverSvg({ bands, accent: '#f72585', seed: 1 })).not.toBe(svg);
    const shifted = coverSvg({ bands, accent: '#4cc9f0', seed: 9 });
    expect(shifted).not.toBe(svg);
    // Same genre, siblings not twins: a handful of degrees of hue, not a palette
    // change. Guards against someone "fixing" this into full randomness.
    expect(shifted).toContain('hsl(199');
  });

  it('survives an all-silent spectrum without producing NaN coordinates', () => {
    const silent = coverSvg({ bands: new Array(64).fill(0), accent: '#4cc9f0', seed: 1 });
    expect(silent).not.toMatch(/NaN|Infinity|undefined/);
    expect(silent).toContain('</svg>');
  });

  it('works at any size', () => {
    const small = coverSvg({ bands, accent: '#4cc9f0', seed: 1, size: 128 });
    expect(small).toContain('viewBox="0 0 128 128"');
    expect(small).not.toMatch(/NaN/);
  });

  it('refuses an empty band list rather than emitting a blank card', () => {
    expect(() => coverSvg({ bands: [], accent: '#4cc9f0' })).toThrow(/at least one band/);
  });
});

describe('coverSwatch', () => {
  it('is a colour string derived from the accent', () => {
    expect(coverSwatch('#4cc9f0', 1)).toMatch(/^hsl\(/);
    expect(coverSwatch('#4cc9f0', 1)).not.toBe(coverSwatch('#f72585', 1));
  });
});