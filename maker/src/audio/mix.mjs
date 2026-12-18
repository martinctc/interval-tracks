import {
  PROJECT_RATE,
  bufferSeconds,
  bufferFrames,
  createBuffer,
  conform,
  dbToGain,
  mixInto,
  normalise,
  highpass,
  busCompress,
  writeWavFile,
} from './dsp.mjs';
import { encodeMp3 } from './ffmpeg.mjs';
import { renderBell } from './bells.mjs';
import { cacheFromSpec } from './voices-cache.mjs';
import { ensureDir } from '../util/fs.mjs';
import { log } from '../util/logger.mjs';

/**
 * The mix: place cues on a timeline, duck the music under speech, normalise, and
 * encode.
 *
 * Ducking is an explicit gain envelope over the music samples, built from the
 * *voice clip timings only*. That is the whole point of doing this in JS rather
 * than with ffmpeg's `sidechaincompress`: bells and speech would already be
 * summed on one bus by the time a sidechain filter saw them, so "only voice
 * ducks" would be a convention rather than a guarantee. Here it is structural -
 * a bell is never passed to `duckProfile`.
 */

/** Duck attack and release, in seconds. */
export const DUCK_ATTACK_SEC = 0.18;
export const DUCK_RELEASE_SEC = 0.55;

/**
 * Build a per-sample gain multiplier for the music bed.
 *
 * @param {Array} voiceSpans  [{ startSec, endSec }] - spoken clips only
 * @param {number} duckDb     how far the music drops while speech plays
 * @returns {Float32Array} one gain per frame of `totalFrames`
 */
export function duckProfile({ voiceSpans, duckDb, totalFrames, sampling_rate = PROJECT_RATE }) {
  const gain = new Float32Array(totalFrames);
  gain.fill(1);
  const target = dbToGain(duckDb);

  for (const span of voiceSpans) {
    const start = Math.max(0, Math.round(span.startSec * sampling_rate));
    // Hold through the clip plus a little tail, so the music does not come back
    // up under the last syllable.
    const end = Math.min(totalFrames, Math.round((span.endSec + 0.1) * sampling_rate));
    const attack = Math.round(DUCK_ATTACK_SEC * sampling_rate);
    const release = Math.round(DUCK_RELEASE_SEC * sampling_rate);

    for (let i = 0; i < end - start; i++) {
      const at = start + i;
      if (at >= totalFrames) break;
      let factor;
      if (i < attack) {
        factor = 1 + (target - 1) * (i / attack);
      } else if (at < end - release) {
        factor = target;
      } else {
        const t = (at - (end - release)) / release;
        factor = target + (1 - target) * Math.max(0, Math.min(1, t));
      }
      if (factor < gain[at]) gain[at] = factor;
    }
  }
  return gain;
}

/** Apply a duck profile to a music buffer in place. */
export function applyDuck(music, profile) {
  const frames = bufferFrames(music);
  for (let i = 0; i < frames; i++) {
    const g = profile[i];
    if (g === 1) continue;
    music.audio[i * music.channels] *= g;
    if (music.channels > 1) music.audio[i * music.channels + 1] *= g;
  }
  return music;
}

/**
 * Build the placement list: every clip with its start time, buffer and gain.
 *
 * @param {object} selection  from selectPhrases
 * @param {number} sampling_rate  render rate for the bells
 * @param {Array}  voiceBuffers Map of spoken text -> buffer
 */
export async function buildPlacements({ selection, sampling_rate, voiceClips }) {
  const placements = [];

  for (const bell of selection.bells) {
    // The countdown pitch depends on which of the three it is.
    const buffer = renderBell(bell.bell, { sampling_rate, ordinal: bell.ordinal ?? null });
    placements.push({
      role: 'bell',
      name: bell.bell,
      ordinal: bell.ordinal ?? null,
      atSec: bell.cue.atSec.toNumber(),
      buffer,
      gainDb: bellGainDb(bell.bell),
    });
  }

  for (const clip of selection.voiceClips) {
    const buffer = voiceClips.get(clip.text);
    if (!buffer) continue;
    placements.push({
      role: 'voice',
      name: clip.phrase.id,
      atSec: clip.cue.atSec.toNumber(),
      buffer,
      gainDb: clip.speechGainDb ?? 0,
      text: clip.text,
    });
  }

  placements.sort((a, b) => a.atSec - b.atSec);
  return placements;
}

/** Per-bell levels, relative to each other. Countdown ticks sit well back. */
function bellGainDb(name) {
  switch (name) {
    case 'workStart':
      return 0;
    case 'workEnd':
      return -1.5;
    case 'intervalMidpoint':
      return -4;
    case 'countdown':
      return -8;
    case 'introChime':
      return -10;
    case 'outroChime':
      return -10;
    default:
      return -2;
  }
}

/**
 * Render and mix a complete track.
 *
 * @param {object} options
 * @param {object} options.spec
 * @param {object} options.timeline
 * @param {object} options.selection  from selectPhrases
 * @param {string} options.outFile    output path, .mp3 or .wav
 * @param {object} [options.music]     optional music bed (P4); bells-only omits it
 * @param {boolean} [options.keepIntermediates]
 */
export async function mixTrack({ spec, timeline, selection, outFile, music = null, keepIntermediates = false }) {
  const channels = 2;
  const sampling_rate = PROJECT_RATE;
  const totalSeconds = bufferSeconds(
    createBuffer({ seconds: timeline.totalSec.toNumber(), sampling_rate, channels })
  );

  // Voice clips come from the content-addressed cache; a render never synthesises.
  const cache = cacheFromSpec(spec);
  const voiceClips = new Map();
  const missing = [];
  for (const clip of selection.voiceClips) {
    if (voiceClips.has(clip.text)) continue;
    const found = await cache.lookup(clip.text);
    if (found) voiceClips.set(clip.text, conform(found, { sampling_rate, channels }));
    else missing.push(clip.text);
  }

  const placements = await buildPlacements({ selection, sampling_rate, voiceClips });

  const master = createBuffer({ seconds: totalSeconds, sampling_rate, channels });

  // Music first, so cues sit on top of it.
  if (music) {
    const bed = conform(music, { sampling_rate, channels });
    applyGainBuffer(bed, spec.mix.musicGainDb);
    const profile = duckProfile({
      voiceSpans: placements
        .filter((p) => p.role === 'voice')
        .map((p) => ({ startSec: p.atSec, endSec: p.atSec + bufferSeconds(p.buffer) })),
      duckDb: spec.mix.duckDb,
      totalFrames: bufferFrames(master),
      sampling_rate,
    });
    applyDuck(bed, profile);
    mixInto(master, bed, { atSec: 0, gainDb: 0 });
  }

  for (const placement of placements) {
    mixInto(master, placement.buffer, { atSec: placement.atSec, gainDb: placement.gainDb });
  }

  // Master polish: drop subsonic rumble, then gentle glue compression. The true
  // peak is still bounded by loudnorm's TP=-1.5 in the encode step; this only
  // evens out the fuller low end introduced by the layered music beds. Bells and
  // voices already sit on top, and only voice ducking is done above.
  highpass(master, 25);
  busCompress(master, { thresholdDb: -8, ratio: 2.5, attackSec: 0.005, releaseSec: 0.15 });

  // Bells and voice can both peak near 1, so normalise before encoding rather
  // than letting the sum clip.
  normalise(master, 0.97);

  await ensureDir(dirnameOf(outFile));
  const isWav = outFile.toLowerCase().endsWith('.wav');
  const intermediate = outFile.replace(/\.(mp3|wav)$/i, '.mix.wav');
  await writeWavFile(intermediate, master, { float32: false });

  let output = outFile;
  if (isWav) {
    output = intermediate;
  } else {
    encodeMp3({
      input: intermediate,
      output: outFile,
      bitrateKbps: spec.mix.bitrateKbps,
      targetLufs: spec.mix.targetLufs,
      sampleRate: sampling_rate,
    });
    if (!keepIntermediates) {
      const { rm } = await import('node:fs/promises');
      await rm(intermediate, { force: true });
    }
  }

  return {
    output,
    intermediate: keepIntermediates ? intermediate : null,
    durationSec: totalSeconds,
    placements,
    missingVoice: missing,
    hadMusic: Boolean(music),
  };
}

function applyGainBuffer(buf, gainDb) {
  const gain = dbToGain(gainDb);
  for (let i = 0; i < buf.audio.length; i++) buf.audio[i] *= gain;
  return buf;
}

function dirnameOf(file) {
  const idx = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
  return idx === -1 ? '.' : file.slice(0, idx);
}

