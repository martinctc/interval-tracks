import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { concat, bufferFrames, bufferSeconds, PROJECT_RATE } from '../audio/dsp.mjs';
import { dirtDir } from '../audio/dirt.mjs';
import { log } from '../util/logger.mjs';

/**
 * The Strudel offline renderer.
 *
 * Every rule in here was measured in P0 (docs/p0-findings.md), and each one is
 * load-bearing:
 *
 *   **Short slices.** Cost is quadratic in slice length *and* in hap density per
 *   bar. P0 measured 20 s in 1.6 s at ~20 haps/bar; the real arrangement runs
 *   ~83 haps/bar and the same 20 s took 88 s. Total goes as T x S, so smaller slices are strictly cheaper in
 *   aggregate - bounded only by per-render fixed overhead.
 *
 *   **Slices of whole bars, not of seconds.** A 20 s slice at 128 BPM is 10.67
 *   bars, which puts every seam mid-bar. Choosing a bar count keeps seams on bar
 *   lines and the cycle maths integer-exact.
 *
 *   **A fresh page per slice.** renderPatternAudio is not re-entrant: a second
 *   call in the same page logs "cannot connect to an AudioNode belonging to a
 *   different audio context" yet still returns a normal-looking Blob. Trusting
 *   the return value here would produce subtly corrupt audio.
 *
 *   **Asymmetric padding.** renderPatternAudio triggers only haps whose *onset*
 *   falls in range, so a note ringing across a boundary is never triggered in the
 *   right-hand slice and its tail is lost. Pad the right of every slice but the
 *   last, and the left of every slice but the first. Padding the first slice's
 *   left starts at negative cycle and adds audio a continuous render would not
 *   have.
 *
 *   **Trim the pad in frames.** padSeconds / cps * sampleRate. Getting this wrong
 *   silently produces a length-mismatched file.
 *
 * Measured seam quality with this scheme: 70 dB SNR, indistinguishable from the
 * render's own LSB noise.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const HARNESS_ROOT = path.join(here, 'harness');

/** Target slice length in seconds. See the cost table above. */
export const TARGET_SLICE_SEC = 8;

/** Padding either side of a slice, in seconds. Must exceed the longest tail. */
export const SLICE_PAD_SEC = 1;

export class MusicRenderer {
  constructor({ sampling_rate = PROJECT_RATE, targetSliceSec = TARGET_SLICE_SEC, padSec = SLICE_PAD_SEC, headless = true, publicDir = dirtDir() } = {}) {
    this.sampling_rate = sampling_rate;
    this.targetSliceSec = targetSliceSec;
    this.padSec = padSec;
    this.headless = headless;
    // The directory the drum samples are served from. Callers pass whatever
    // resolveDrumSamples() chose, so the served dir and the samples({...}) map
    // always come from the same place and cannot drift apart.
    this.publicDir = publicDir;
    this.server = null;
    this.browser = null;
    this.url = null;
  }

  async start() {
    // The drum cache becomes Vite's publicDir, so the sample names in the
    // generated pattern resolve as ordinary same-origin requests and a render
    // never touches the network (D8).
    //
    // The alternative, an explicit baseUrl, does not work: Strudel's mini-notation
    // parser rejects a string beginning with "/" and mis-handles the two-argument
    // form of samples(). Keeping the names bare sidesteps both.
    this.server = await createServer({
      root: HARNESS_ROOT,
      publicDir: this.publicDir,
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0 },
    });
    await this.server.listen();
    this.url = `http://127.0.0.1:${this.server.httpServer.address().port}/`;
    this.browser = await chromium.launch({
      headless: this.headless,
      // No user gesture exists in a headless render.
      args: ['--autoplay-policy=no-user-gesture-required'],
    });
    return this;
  }

  async stop() {
    if (this.browser) await this.browser.close().catch(() => {});
    if (this.server) await this.server.close().catch(() => {});
    this.browser = null;
    this.server = null;
  }

  /**
   * Choose slice length as a whole number of bars, nearest `targetSliceSec`.
   * Whole bars keep seams on the grid; without this, seams land mid-bar.
   */
  sliceBarsFor(barSeconds) {
    const ideal = this.targetSliceSec / barSeconds;
    return Math.max(1, Math.round(ideal));
  }

  /**
   * Render one slice on its own page. Never reuse a page across slices.
   * @returns {Promise<{audio: Float32Array, sampling_rate: number, channels: number}>}
   */
  async renderSlice(code, { cps, beginCycle, endCycle }) {
    const page = await this.browser.newPage();
    try {
      const errors = [];
      const consoleErrors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      // Strudel reports pattern errors through console.error, not by throwing, so
      // without this a bad pattern surfaces only as "evaluate() returned no
      // pattern" with no indication of what went wrong.
      page.on('console', (msg) => {
        // Strudel's logger writes through console.log with %c styling, so a
        // pattern failure arrives as type 'log' containing the word error.
        const text = msg.text();
        if (msg.type() === 'error' || /error/i.test(text)) consoleErrors.push(text);
      });
      await page.goto(this.url, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__itmReady, null, { timeout: 120000 });
      await page.evaluate(() => window.__itmReady);

      let result;
      try {
        result = await page.evaluate(
          ({ code, cps, beginCycle, endCycle }) => window.__itmRender({ code, cps, beginCycle, endCycle }),
          { code, cps, beginCycle, endCycle }
        );
      } catch (err) {
        // The page's own failure says only "evaluate() returned no pattern". The
        // actual reason appears on the console, so attach it or the error is
        // unactionable.
        const detail = consoleErrors.map(stripAnsi).filter(Boolean).slice(0, 3).join(' | ');
        throw new Error(
          `slice at cycles ${beginCycle.toFixed(3)}-${endCycle.toFixed(3)} failed: ${err.message}` +
            (detail ? `\n  Strudel said: ${detail.slice(0, 500)}` : '')
        );
      }
      if (consoleErrors.length) {
        throw new Error(`Strudel pattern error: ${stripAnsi(consoleErrors[0]).slice(0, 400)}`);
      }
      if (errors.length) {
        throw new Error(`harness error while rendering a slice: ${errors[0]}`);
      }
      const buffer = Buffer.from(result.base64, 'base64');
      // Drop the 44-byte RIFF header; concatenate works on raw bodies.
      return decodePcm(buffer, result.sampleRate ?? this.sampling_rate);
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * Render a whole track, sliced and concatenated.
   *
   * The pattern is regenerated per slice from that slice's bars. Generating the
   * whole arrangement once and asking for a window does not work: `replicate()`
   * expands eagerly, `queryArc` returns every hap in the track rather than the
   * requested window, and the slice renders in 530 s instead of 4 s.
   *
   * @param {object} options
   * @param {(args: {fromBar: number, toBar: number}) => string} options.codeFor
   * @param {Rat} options.bpm
   * @param {Rat} options.barSeconds
   * @param {Rat} options.totalSec
   * @returns {Promise<object>} an audio buffer
   */
  async render({ codeFor, bpm, barSeconds, totalSec }) {
    // Convert to plain numbers at the page boundary. A Rat structured-clones as
    // {n, d}, so passing one where the harness expects a number makes the frame
    // count NaN and OfflineAudioContext construction fails with "frames (0)".
    const cps = bpm.div(240).toNumber();
    const barSec = barSeconds.toNumber();
    const sliceBars = this.sliceBarsFor(barSec);
    const sliceCycles = sliceBars;
    const padCycles = this.padSec * cps;

    // cps is cycles per *second*, so cycles = seconds * cps. Dividing by 60 here
    // silently rendered only the first 6 seconds of a 6-minute track and padded
    // the rest with silence.
    const totalCycleNum = totalSec.toNumber() * cps;

    // Number of slices, at least one.
    const sliceCount = Math.max(1, Math.ceil(totalCycleNum / sliceCycles));

    log.info(`  music: ${sliceBars} bars per slice (${(sliceBars * barSeconds.toNumber()).toFixed(2)}s), ${sliceCount} slices`);

    const slices = [];
    const started = Date.now();
    for (let i = 0; i < sliceCount; i++) {
      const begin = i * sliceCycles;
      const end = Math.min(totalCycleNum, (i + 1) * sliceCycles);

      // Asymmetric padding: no left pad on the first slice, no right on the last.
      const left = i === 0 ? 0 : padCycles;
      const right = i === sliceCount - 1 ? 0 : padCycles;

      // Padding reaches into neighbouring bars, so the code is generated for the
      // padded window. Bars are whole, and the pad is far shorter than a bar, so
      // this rounds out to the bars actually covered.
      //
      // i is a *slice* number, not a bar number. Slice i covers bars
      // i*sliceBars..(i+1)*sliceBars, and begin above is i*sliceCycles, so the
      // window has to be scaled by sliceBars. Using i raw made every slice after
      // the first ask for bars it had already played, which queryArc then tiled
      // across the slice: overlapping audio, rising level, and clipping.
      const padBars = Math.ceil((left + right) / sliceCycles);
      const code = codeFor({
        fromBar: Math.max(0, i * sliceBars - padBars),
        toBar: Math.min(sliceCount * sliceBars, (i + 1) * sliceBars + padBars),
      });

      const t0 = Date.now();
      const raw = await this.renderSlice(code, {
        cps,
        beginCycle: begin - left,
        endCycle: end + right,
      });
      const renderMs = Date.now() - t0;

      // Trim the pad off in frames. left/right are in *cycles*, so they have to go
      // through cps to become seconds before they become frames. Multiplying
      // cycles straight by sampleRate trims padSec/cps seconds - at 128 BPM that is
      // 0.53 s of a 1 s pad, so every slice kept most of its pad, the track came out
      // 117 s instead of 105 s, each boundary drifted progressively late, and
      // neighbouring bars overlapped into a rising level.
      const leftFrames = Math.round((left / cps) * this.sampling_rate);
      const rightFrames = Math.round((right / cps) * this.sampling_rate);
      const totalFrames = bufferFrames(raw);
      const from = Math.min(leftFrames, totalFrames);
      const to = Math.max(from, totalFrames - rightFrames);
      slices.push({ audio: raw.audio.subarray(from * raw.channels, to * raw.channels), channels: raw.channels, sampling_rate: raw.sampling_rate });

      const elapsed = (Date.now() - started) / 1000;
      log.info(`    slice ${i + 1}/${sliceCount}  render ${(renderMs / 1000).toFixed(1)}s for ${((end - begin) * 60 / 32).toFixed(1)}s of audio  (${elapsed.toFixed(0)}s elapsed)`);
    }

    const joined = concat(slices.map((s) => ({ audio: s.audio, channels: s.channels, sampling_rate: s.sampling_rate })));
    return { buffer: joined, sliceBars, sliceCount };
  }
}

/** Strip ANSI colour codes from browser console text. */
function stripAnsi(text) {
  return String(text).replace(/\x1b\[[0-9;]*m/g, '');
}

/** Minimal RIFF reader for the 16-bit int WAV Strudel emits. */
function decodePcm(buffer, fallbackRate) {
  const channels = buffer.readUInt16LE(22);
  const sampling_rate = buffer.readUInt32LE(24) || fallbackRate;
  const bits = buffer.readUInt16LE(34);
  if (bits !== 16) throw new Error(`expected 16-bit int WAV from the harness, got ${bits}`);
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'data') {
      const dataStart = offset + 8;
      const frames = Math.floor(size / (channels * 2));
      const audio = new Float32Array(frames * channels);
      for (let i = 0; i < audio.length; i++) audio[i] = buffer.readInt16LE(dataStart + i * 2) / 32768;
      return { audio, sampling_rate, channels };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error('harness WAV has no data chunk');
}