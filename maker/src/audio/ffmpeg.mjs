import { spawnSync } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import { existsSync } from 'node:fs';
import { log } from '../util/logger.mjs';

/**
 * Thin wrapper over the bundled ffmpeg.
 *
 * ffmpeg is used for the *encode* only - loudness normalisation and MP3/AAC
 * encoding. Mixing, placement and ducking happen in JS (see dsp.mjs and mix.mjs)
 * because the "only voice ducks the music" rule is far easier to guarantee when
 * the duck envelope is built from voice clip timings rather than inferred from a
 * mixed audio bus.
 */

let cached = null;

/** Locate an ffmpeg binary. Prefers the bundled one so no system install is needed. */
export function findFfmpeg() {
  if (cached !== null) return cached;
  if (typeof ffmpegStatic === 'string' && existsSync(ffmpegStatic)) {
    cached = ffmpegStatic;
    return cached;
  }
  const probe = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', shell: process.platform === 'win32' });
  cached = probe.status === 0 ? 'ffmpeg' : null;
  return cached;
}

export function ffmpegAvailable() {
  return findFfmpeg() !== null;
}

export function ffmpegVersion() {
  const bin = findFfmpeg();
  if (!bin) return null;
  const result = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  return /^ffmpeg version (\S+)/.exec(result.stdout)?.[1] ?? 'unknown';
}

/**
 * Run ffmpeg. Throws with stderr on failure, because a silent non-zero exit here
 * produces a corrupt MP3 that looks fine until someone tries to play it.
 *
 * `encoding: 'buffer'` returns stdout as a Buffer instead of a string, for the
 * raw-PCM decodes that feed the spectrum analysis.
 */
export function runFfmpeg(args, { label = 'ffmpeg', encoding = 'utf8' } = {}) {
  const bin = findFfmpeg();
  if (!bin) throw new Error('ffmpeg not found. Run "npm install" so ffmpeg-static can fetch its binary.');

  const result = spawnSync(bin, args, {
    encoding: encoding === 'buffer' ? 'buffer' : encoding,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(`${label} failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    const raw = result.stderr;
    const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '');
    const tail = text.trim().split('\n').slice(-8).join('\n');
    throw new Error(`${label} exited ${result.status}:\n${tail}`);
  }
  return result;
}

/**
 * Encode a WAV file to MP3 with loudness normalisation.
 *
 * `loudnorm` runs in single-pass mode: one pass to measure, one to apply. That
 * is accurate enough for a prototype and avoids the two-pass dance, at the cost
 * of being slightly less precise than a full linear normalisation.
 */
export function encodeMp3({ input, output, bitrateKbps = 192, targetLufs = -14, sampleRate = 44100 }) {
  const filter = [
    // A small cut in the low-mids keeps the fuller layered beds from turning
    // muddy on phone speakers. loudnorm then handles the true peak and LUFS.
    'equalizer=f=250:t=q:w=1:g=-2',
    `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11`,
    `aresample=${sampleRate}`,
  ].join(',');

  runFfmpeg(
    [
      '-hide_banner', '-nostdin', '-y',
      '-i', input,
      '-af', filter,
      '-c:a', 'libmp3lame',
      '-b:a', `${bitrateKbps}k`,
      '-ar', String(sampleRate),
      output,
    ],
    { label: 'mp3 encode' }
  );
  log.debug(`encoded ${output} at ${bitrateKbps}kbps, ${targetLufs} LUFS`);
  return output;
}

/** Decode any audio file to a WAV on disk, for inspecting intermediates. */
export function decodeToWav({ input, output, sampleRate = 44100 }) {
  runFfmpeg(
    ['-hide_banner', '-nostdin', '-y', '-i', input, '-ar', String(sampleRate), '-c:a', 'pcm_s16le', output],
    { label: 'wav decode' }
  );
  return output;
}

/**
 * Decode to mono signed 16-bit PCM in memory, for analysis rather than playback.
 *
 * Decoding the whole track at 44.1 kHz to measure a 64-band spectrum would be
 * ~650 MB for a 12-minute track; the analysis only needs enough rate to resolve
 * 16 kHz, so `sampleRate` is deliberately low and `startSec`/`durationSec` can
 * take a window instead of the whole file. Mono, because summing to mono before
 * the transform halves the work and the cover is not trying to locate a sound in
 * the stereo field.
 */
export function decodeToPcm({ input, sampleRate = 11025, startSec = null, durationSec = null }) {
  const args = ['-hide_banner', '-nostdin', '-v', 'quiet'];
  if (startSec !== null) args.push('-ss', String(startSec));
  if (durationSec !== null) args.push('-t', String(durationSec));
  args.push('-i', input, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1');

  const result = runFfmpeg(args, { label: 'pcm decode', encoding: 'buffer' });
  const pcm = result.stdout;
  if (!Buffer.isBuffer(pcm) || pcm.length < 2) throw new Error(`pcm decode of ${input} produced no samples`);
  return pcm;
}