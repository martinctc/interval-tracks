/**
 * Cover art for a track: a square, drawn from that track's own spectrum.
 *
 * Pure — bands in, SVG string out. Nothing here reads a file, and the same bands
 * always produce the same picture, so a re-publish is a no-op and the card cannot
 * drift between runs. `coverFor` is the only thing that touches disk, in publish.
 *
 * The drawing is a radial burst: one bar per log-spaced band, its length that
 * band's energy, its colour a sweep around the hue circle. Radial rather than a
 * waveform because a waveform of a 12-minute track is one thick smear — all the
 * interesting variation in this material is spectral, and a circle fits the
 * square without cropping.
 *
 * There is no text anywhere in the output, which keeps D2 a non-issue: a card
 * image that named a discipline or a body part would be publishing it.
 */

/** '#4cc9f0' -> [h, s, l] in degrees/percent. */
export function hexToHsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return [200, 80, 60];
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, Math.round(l * 100)];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, Math.round(s * 100), Math.round(l * 100)];
}

const hsl = (h, s, l) => `hsl(${((h % 360) + 360) % 360} ${Math.max(0, Math.min(100, s))}% ${Math.max(0, Math.min(100, l))}%)`;

/** Endpoints and angles for the burst, shared by the tests and the drawing. */
export function burstGeometry(bands, { size = 512, inner = 0.34, outer = 0.94, thickness = 0.55 } = {}) {
  const cx = size / 2;
  const cy = size / 2;
  const rInner = size * inner;
  const rOuter = size * outer;
  const span = rOuter - rInner;
  return [...bands].map((value, i) => {
    // Start at 12 o'clock and go clockwise, so the top of the card is the low end
    // of the spectrum — the same orientation a spectrum analyser would use.
    const angle = (i / bands.length) * 360 - 90;
    const length = span * value;
    const mid = rInner + length / 2;
    const rad = (angle * Math.PI) / 180;
    return {
      angle,
      value,
      length,
      x1: cx + Math.cos(rad) * rInner,
      y1: cy + Math.sin(rad) * rInner,
      x2: cx + Math.cos(rad) * (rInner + length),
      y2: cy + Math.sin(rad) * (rInner + length),
      strokeWidth: Math.max(1.5, (2 * Math.PI * rInner) / bands.length) * thickness,
      cx,
      cy,
      mid,
    };
  });
}

/**
 * @param {object} input
 * @param {ArrayLike<number>} input.bands 0..1 per log-spaced band
 * @param {string} input.accent           the style's hex accent, the base hue
 * @param {number} [input.seed]           shifts the hue slightly per track
 * @param {number} [input.size]           the square's side in user units
 * @returns {string} a standalone SVG
 */
export function coverSvg({ bands, accent = '#4cc9f0', seed = 1, size = 512 }) {
  const n = bands.length;
  if (n === 0) throw new RangeError('a cover needs at least one band');

  const [baseHue] = hexToHsl(accent);
  // A small per-track rotation so two tracks in one genre are siblings rather
  // than twins. Deliberately small: enough to tell them apart, not enough to make
  // the genre unrecognisable.
  const hue = baseHue + ((seed % 13) - 6) * 1.6;
  const sweep = 150; // degrees of hue travelled across the circle
  const bars = burstGeometry(bands, { size });

  const body = bars
    .map((b, i) => {
      const t = n === 1 ? 0 : i / (n - 1);
      const colour = hsl(hue + sweep * t, 78, 58 + 14 * b.value);
      const opacity = (0.42 + 0.58 * b.value).toFixed(2);
      return (
        `<line x1="${b.x1.toFixed(2)}" y1="${b.y1.toFixed(2)}" x2="${b.x2.toFixed(2)}" y2="${b.y2.toFixed(2)}" ` +
        `stroke="${colour}" stroke-width="${b.strokeWidth.toFixed(2)}" stroke-linecap="round" opacity="${opacity}"/>`
      );
    })
    .join('');

  const rInner = size * 0.34;
  const ring = (radius, opacity) =>
    `<circle cx="${size / 2}" cy="${size / 2}" r="${radius.toFixed(2)}" fill="none" ` +
    `stroke="${hsl(hue, 60, 70)}" stroke-width="1" opacity="${opacity}"/>`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img">`,
    '<defs>',
    `<radialGradient id="bg" cx="50%" cy="45%" r="75%">`,
    `<stop offset="0%" stop-color="${hsl(hue, 62, 16)}"/>`,
    `<stop offset="100%" stop-color="${hsl(hue - 30, 55, 6)}"/>`,
    '</radialGradient>',
    `<radialGradient id="glow" cx="50%" cy="50%" r="50%">`,
    `<stop offset="0%" stop-color="${hsl(hue + 25, 90, 72)}" stop-opacity="0.95"/>`,
    `<stop offset="70%" stop-color="${hsl(hue + 15, 85, 55)}" stop-opacity="0.25"/>`,
    `<stop offset="100%" stop-color="${hsl(hue, 80, 50)}" stop-opacity="0"/>`,
    '</radialGradient>',
    '</defs>',
    `<rect width="${size}" height="${size}" fill="url(#bg)"/>`,
    ring(rInner * 0.62, 0.18),
    ring(rInner, 0.28),
    body,
    `<circle cx="${size / 2}" cy="${size / 2}" r="${(rInner * 0.62).toFixed(2)}" fill="url(#glow)"/>`,
    '</svg>',
  ].join('');
}

/** `#rrggbb` for a hue/lightness pair, for a theme colour or a favicon. */
export function coverSwatch(accent, seed = 1) {
  const [baseHue] = hexToHsl(accent);
  const hue = baseHue + ((seed % 13) - 6) * 1.6;
  return hsl(hue, 78, 58);
}