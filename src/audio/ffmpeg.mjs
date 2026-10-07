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
 */
export function runFfmpeg(args, { label = 'ffmpeg' } = {}) {
  const bin = findFfmpeg();
  if (!bin) throw new Error('ffmpeg not found. Run "npm install" so ffmpeg-static can fetch its binary.');

  const result = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new Error(`${label} failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    const tail = String(result.stderr ?? '').trim().split('\n').slice(-8).join('\n');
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