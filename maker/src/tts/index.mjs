import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { numberToWords, NumberToWordsError } from '../content/numbers.mjs';
import { projectRoot } from '../util/paths.mjs';

/**
 * TTS providers.
 *
 * Kokoro is the default (D1): genuinely free, runs in-process on CPU, and is
 * offline after a one-time weight download. The interface is small on purpose so
 * that `edge`, `sapi`, and `openrouter` can slot in without the rest of the
 * project caring.
 *
 * Every provider must satisfy:
 *   id:                 stable string, used in cache keys
 *   isAvailable():      Promise<boolean>, for `itm voices list`
 *   listVoices():       Promise<{ id, language, gender }[]>, must NOT log
 *   synthesise(text, { voiceId, speed }): Promise<RawAudio-like>
 *
 * `RawAudio-like` is `{ audio: Float32Array, sampling_rate: number }`. Sample
 * rate varies by engine - Kokoro emits 24 kHz, Strudel 44.1 kHz - so the mixer
 * resamples rather than assuming (see docs/p0-findings.md).
 */

export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const KOKORO_PACKAGE = 'kokoro-js';

/**
 * Read the voice ids kokoro-js ships rather than calling its list_voices(),
 * which console.tables and returns undefined. Its published table also omits 26
 * of the 54 files on disk.
 */
async function kokoroVoiceIds() {
  const voicesDir = path.join(projectRoot, 'node_modules', KOKORO_PACKAGE, 'voices');
  if (!existsSync(voicesDir)) return [];
  const files = await readdir(voicesDir);
  return files.filter((f) => f.endsWith('.bin')).map((f) => f.replace(/\.bin$/, '')).sort();
}

/**
 * Kokoro voice ids encode accent in the first character and gender in the
 * second: af_heart is American English female, bm_george is British English
 * male. ef_dora is Spanish female, jf_alpha is Japanese female.
 */
const ACCENTS = {
  a: 'English (US)',
  b: 'English (UK)',
  e: 'Spanish',
  f: 'French',
  h: 'Hindi',
  i: 'Italian',
  j: 'Japanese',
  p: 'Portuguese',
  z: 'Chinese',
};

function describeVoice(id) {
  const accent = ACCENTS[id[0]];
  const gender = id[1] === 'f' ? 'female' : id[1] === 'm' ? 'male' : 'unknown';
  return { id, language: accent ?? `unknown-${id[0]}`, gender };
}

let cachedTts = null;

async function loadKokoro({ dtype = 'q8' } = {}) {
  if (cachedTts) return cachedTts;
  const { KokoroTTS } = await import(KOKORO_PACKAGE);
  cachedTts = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype, device: 'cpu' });
  return cachedTts;
}

export const kokoroProvider = {
  id: 'kokoro',
  model: KOKORO_MODEL,
  defaultVoice: 'af_heart',
  sampleRate: 24000,

  async isAvailable() {
    try {
      await import(KOKORO_PACKAGE);
      return true;
    } catch {
      return false;
    }
  },

  async listVoices() {
    return (await kokoroVoiceIds()).map(describeVoice);
  },

  /**
   * @returns {Promise<{audio: Float32Array, sampling_rate: number}>}
   */
  async synthesise(text, { voiceId = this.defaultVoice, speed = 1 } = {}) {
    const tts = await loadKokoro();
    const result = await tts.generate(text, { voice: voiceId, speed });
    return { audio: result.audio, sampling_rate: result.sampling_rate };
  },
};

/**
 * Windows System.Speech via PowerShell. Last-resort fallback: it is already
 * installed, needs no model download, and is robotic, but it guarantees the tool
 * can always produce audio.
 */
export const sapiProvider = {
  id: 'sapi',
  model: 'System.Speech',
  defaultVoice: null,
  sampleRate: 22050,

  async isAvailable() {
    return process.platform === 'win32';
  },

  async listVoices() {
    if (!this.isAvailable()) return [];
    // Listing SAPI voices properly needs the registry; the CLI reports that the
    // provider is present without an exact list rather than shelling out on
    // every invocation.
    return [{ id: 'default', language: 'system', gender: 'unknown' }];
  },

  async synthesise(text) {
    throw new Error('sapi synthesis is not implemented yet; use --voice-provider kokoro');
  },
};

/** Placeholder for the paid upgrade path (D1). */
export const openrouterProvider = {
  id: 'openrouter',
  model: 'openai/gpt-audio-mini',
  defaultVoice: null,
  sampleRate: 24000,

  async isAvailable() {
    return Boolean(process.env.OPENROUTER_API_KEY);
  },

  async listVoices() {
    return [];
  },

  async synthesise() {
    throw new Error('openrouter synthesis is not implemented yet; use --voice-provider kokoro');
  },
};

export const edgeProvider = {
  id: 'edge',
  model: 'msedge-tts',
  defaultVoice: 'en-GB-RyanNeural',
  sampleRate: 24000,

  async isAvailable() {
    return Boolean(process.env.ITM_EDGE_TTS);
  },

  async listVoices() {
    return [];
  },

  async synthesise() {
    throw new Error('edge synthesis is not implemented yet; use --voice-provider kokoro');
  },
};

export const PROVIDERS = {
  kokoro: kokoroProvider,
  sapi: sapiProvider,
  openrouter: openrouterProvider,
  edge: edgeProvider,
};

export function getProvider(id = 'kokoro') {
  const provider = PROVIDERS[id];
  if (!provider) throw new Error(`unknown TTS provider "${id}". Available: ${Object.keys(PROVIDERS).join(', ')}`);
  return provider;
}

/**
 * Text destined for speech. Any digits are expanded to words so the engine never
 * has to choose between "45" and "forty-five". Phrases normally arrive already
 * spelled out from the content layer; this is a safety net for hand-written
 * phrases and user catalogues.
 */
export function prepareForSpeech(text) {
  return String(text).replace(/\b(\d+)\b/g, (match, digits) => {
    const n = Number(digits);
    if (!Number.isFinite(n) || n > 999999) return match;
    try {
      return numberToWords(n);
    } catch (err) {
      if (err instanceof NumberToWordsError) return match;
      throw err;
    }
  });
}
