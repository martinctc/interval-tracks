import { Command } from 'commander';
import path from 'node:path';
import { createBuffer, conform, mixInto, normalise, writeWavFile, bufferSeconds } from '../../audio/dsp.mjs';
import { renderBell, BELL_SPECS, BELL_VOCABULARY } from '../../audio/bells.mjs';
import { loadDrumKit, DRUM_NAMES } from '../../audio/drums.mjs';
import { encodeMp3, ffmpegAvailable } from '../../audio/ffmpeg.mjs';
import { VoiceCache } from '../../audio/voices-cache.mjs';
import { ensureDir } from '../../util/fs.mjs';
import { paths } from '../../util/paths.mjs';
import { log } from '../../util/logger.mjs';
import { parseSpec } from '../../plan/schema.mjs';
import { buildTimeline } from '../../plan/timeline.mjs';
import { loadCatalogue } from '../../content/catalogue.mjs';
import { selectPhrases } from '../../content/select.mjs';
import { mixTrack } from '../../audio/mix.mjs';
import { KOKORO_MODEL } from '../../tts/index.mjs';

const VOICE_OPTS = { provider: 'kokoro', model: KOKORO_MODEL };

/** How each cue should be announced before it sounds, so the listener can name it. */
const CUE_LABELS = {
  workStart: 'work start',
  workEnd: 'work end',
  intervalMidpoint: 'halfway through this one',
  countdown: 'countdown',
  introChime: 'intro chime',
  outroChime: 'outro chime',
};

const pad = (v, n) => String(v).padEnd(n);

/**
 * A reusable scratch track: silence of a given length, onto which clips are
 * placed at times. Everything in audition/ is built with this.
 */
function reel(seconds, sampling_rate = 44100) {
  return createBuffer({ seconds, sampling_rate, channels: 2 });
}

async function save(buffer, outDir, name, spec) {
  const wav = path.join(outDir, `${name}.wav`);
  await writeWavFile(wav, buffer, { float32: false });
  const mp3 = path.join(outDir, `${name}.mp3`);
  encodeMp3({
    input: wav,
    output: mp3,
    bitrateKbps: 192,
    targetLufs: spec?.mix.targetLufs ?? -14,
  });
  const { rm } = await import('node:fs/promises');
  await rm(wav, { force: true });
  return mp3;
}

/** Speak `text`, cached, and conformed for placement. */
async function speak(cache, text, sampling_rate) {
  const found = await cache.ensure(text, { synthesiseWhenMissing: true });
  return conform(found, { sampling_rate, channels: 2 });
}

/** 1. The cue reel: each cue is named aloud, then sounded. */
async function buildCueReel(cache, spec, sampling_rate) {
  const names = Object.keys(BELL_SPECS);
  const items = [];
  let cursor = 0.35;
  for (const name of names) {
    const label = await speak(cache, CUE_LABELS[name] ?? name, sampling_rate);
    const bell = conform(renderBell(name, { sampling_rate }), { sampling_rate, channels: 2 });
    items.push({ label, bell, name, start: cursor });
    cursor += bufferSeconds(label) + 0.28 + bufferSeconds(bell) + 0.85;
  }

  // The countdown only means something as a sequence, and it is the one cue
  // whose whole point is how the three relate to each other. Audition it as
  // "three, two, one - go", ending on the work bell.
  const seqLabel = await speak(cache, 'the whole countdown, then go', sampling_rate);
  const seqStart = cursor;
  let t = cursor + bufferSeconds(seqLabel) + 0.4;
  const sequence = [];
  for (const ordinal of [3, 2, 1]) {
    sequence.push({
      atSec: t,
      buffer: conform(renderBell('countdown', { sampling_rate, ordinal }), { sampling_rate, channels: 2 }),
    });
    t += 0.55;
  }
  sequence.push({ atSec: t, buffer: conform(renderBell('workStart', { sampling_rate }), { sampling_rate, channels: 2 }) });
  t += bufferSeconds(sequence.at(-1).buffer) + 0.6;
  items.push({ label: seqLabel, name: 'countdownSequence', sequence, start: seqStart });
  cursor = t + 0.4;

  const track = reel(cursor + 0.5, sampling_rate);
  for (const item of items) {
    if (item.sequence) {
      mixInto(track, item.label, { atSec: item.start, gainDb: -4 });
      for (const beat of item.sequence) mixInto(track, beat.buffer, { atSec: beat.atSec });
      continue;
    }
    mixInto(track, item.label, { atSec: item.start, gainDb: -4 });
    mixInto(track, item.bell, { atSec: item.start + bufferSeconds(item.label) + 0.28 });
  }
  normalise(track, 0.95);
  return { buffer: track, items };
}

/** 2. The drum kit: two bars of each voice, both kits, so they can be compared. */
async function buildDrumReel(spec, sampling_rate, sources) {
  const beatSec = 60 / Number(spec.style === 'dnb' ? 174 : 128);
  const barSec = beatSec * 4;

  const blocks = [];
  for (const source of sources) {
    const { kit, source: used, fellBack } = await loadDrumKit({ source, sampling_rate, seed: spec.seed });
    blocks.push({ kit, requested: source, used, fellBack });
  }

  const track = reel(blocks.length * Object.keys(blocks[0].kit).length * barSec * 2 + 0.5, sampling_rate);
  const rows = [];

  let cursor = 0.25;
  for (const block of blocks) {
    for (const [name, buffer] of Object.entries(block.kit)) {
      const hit = conform(buffer, { sampling_rate, channels: 2 });
      rows.push({ source: block.used, name, at: cursor });
      const pattern = name === 'kick' || name === 'clap' ? [0, 1, 2, 3] : [0, 2];
      for (const bar of [0, 1]) {
        for (const beat of pattern) {
          mixInto(track, hit, { atSec: cursor + bar * barSec + beat * beatSec });
        }
      }
      cursor += barSec * 2 + 0.35;
    }
    cursor += 0.5;
  }
  normalise(track, 0.95);
  return { buffer: track, rows, beatSec, barSec };
}

/** 3. Voice samples: a few candidate voices reading the same lines. */
async function buildVoiceReel(candidateVoices, spec, sampling_rate, lines) {
  const rows = [];
  let cursor = 0.4;
  for (const voiceId of candidateVoices) {
    const cache = await new VoiceCache({ ...VOICE_OPTS, voiceId, speed: spec.voice.speed }).init();
    for (const line of lines) {
      const clip = await speak(cache, line, sampling_rate);
      rows.push({ voiceId, line, clip, start: cursor });
      cursor += bufferSeconds(clip) + 0.55;
    }
    cursor += 0.5;
  }
  const track = reel(cursor + 0.4, sampling_rate);
  for (const row of rows) mixInto(track, row.clip, { atSec: row.start });
  normalise(track, 0.95);
  return { buffer: track, rows };
}

export async function audition(command) {
  const opts = command.opts();
  const outDir = path.resolve(opts.outDir ?? path.join(paths.out, 'audition'));
  await ensureDir(outDir);

  if (!ffmpegAvailable()) throw new Error('ffmpeg is not available, so nothing can be encoded. Run: npm install');

  const spec = parseSpec({
    reps: opts.reps ?? 4,
    work: 45,
    rest: 15,
    leadIn: 5,
    coolDown: 20,
    style: opts.style ?? 'techno',
    seed: 1,
  });
  const sampling_rate = 44100;
  const made = [];

  log.info('');
  log.info(`  audition reel -> ${outDir}`);
  log.info('');

  // ---- 1. cues -----------------------------------------------------------
  log.info('  1/4  building the cue reel (each cue is named, then sounded)...');
  const cueCache = await new VoiceCache({ ...VOICE_OPTS, voiceId: spec.voice.voiceId, speed: spec.voice.speed }).init();
  const cues = await buildCueReel(cueCache, spec, sampling_rate);
  made.push({ file: await save(cues.buffer, outDir, '1-cues', spec), what: 'each boundary cue, named aloud then sounded' });
  for (const item of cues.items) {
    if (item.name === 'countdownSequence') {
      log.info(`        ${pad(item.name, 20)} three rising ticks (660 -> 880 Hz) landing on the work bell`);
      continue;
    }
    log.info(`        ${pad(item.name, 20)} ${BELL_VOCABULARY[item.name]}`);
  }

  // ---- 2. drums ----------------------------------------------------------
  log.info('');
  log.info('  2/4  building the drum kit (two bars of each voice)...');
  const kits = (opts.kits ?? 'dirt,synth').split(',').map((s) => s.trim()).filter(Boolean);
  const drums = await buildDrumReel(spec, sampling_rate, kits);
  made.push({
    file: await save(drums.buffer, outDir, '2-drums', spec),
    what: `each drum voice over two bars, ${kits.join(' then ')}`,
  });
  for (const row of drums.rows) {
    log.info(`        ${pad(`${row.source}/${row.name}`, 26)} plays as "${DRUM_NAMES[row.name]}" in Strudel`);
  }

  // ---- 3. voices ---------------------------------------------------------
  const candidateVoices = (opts.voice ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    .length
    ? (opts.voice ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    : ['af_heart', 'af_bella', 'am_michael', 'bm_george'];
  log.info('');
  log.info(`  3/4  building voice samples (${candidateVoices.join(', ')})...`);
  const lines = [
    'This is a HIIT workout with forty five seconds work, fifteen seconds rest.',
    "You're killing it. That's the last one.",
  ];
  const voices = await buildVoiceReel(candidateVoices, spec, sampling_rate, lines);
  made.push({ file: await save(voices.buffer, outDir, '3-voices', spec), what: 'candidate voices reading the same lines' });

  // ---- 4. a short, complete track ---------------------------------------
  log.info('');
  log.info('  4/4  rendering a short complete track...');
  const catalogue = await loadCatalogue();
  const timeline = buildTimeline(spec);
  const selection = selectPhrases(timeline, catalogue, { seed: spec.seed });
  const result = await mixTrack({ spec, timeline, selection, outFile: path.join(outDir, '4-short-track.mp3'), music: null });
  made.push({ file: result.output, what: `complete ${spec.reps}-round track, bells and voice` });

  // ---- manifest ----------------------------------------------------------
  const readme = [
    'Interval Track Maker - audition reel',
    '',
    ...made.map((m, i) => `${i + 1}. ${path.basename(m.file)}\n     ${m.what}`),
    '',
    'The cue reel is the one to judge: can you tell work start from work end, and',
    'the halfway ping from both, while moving? If not, the timbres in',
    'src/audio/bells.mjs need work before P4 builds on them.',
    '',
    'The drum reel is raw synthesis (decision D8). It is not trying to be a 909;',
    'if it sounds wrong, that is expected and `--drums dirt` is the fix.',
    '',
  ].join('\n');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(outDir, 'README.txt'), readme);

  log.info('');
  for (const [i, m] of made.entries()) {
    log.info(`  ${i + 1}. ${path.basename(m.file).padEnd(20)} ${m.what}`);
  }
  log.info('');
  log.info(`  README.txt written alongside them.`);
  log.info('');
  return 0;
}

export function registerAuditionCommand(program) {
  program
    .command('audition')
    .description('build short audio samples so the cues, drums and voices can be judged by ear')
    .option('-r, --reps <n>', 'rounds for the short track', '4')
    .option('-s, --style <style>', 'style, which sets the drum reel tempo', 'techno')
    .option('-v, --voice <ids>', 'comma-separated voice ids to compare', 'af_heart,af_bella,am_michael,bm_george')
    .option('--kits <list>', 'comma-separated drum kits to compare', 'dirt,synth')
    .option('-o, --out-dir <dir>', 'output directory')
    .action(async (_options, command) => {
      process.exitCode = await audition(command);
    });
  return program;
}