import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { safeParseSpec } from '../../plan/schema.mjs';
import { buildTimeline, formatClock, formatSeconds, CUE_KINDS } from '../../plan/timeline.mjs';
import { STYLES } from '../../plan/styles.mjs';
import { defaultPreset, getPreset } from '../../plan/presets.mjs';
import { loadCatalogue } from '../../content/catalogue.mjs';
import { selectPhrases } from '../../content/select.mjs';
import { cacheFromSpec } from '../../audio/voices-cache.mjs';
import { log } from '../../util/logger.mjs';
import { parseScore } from '../../music/score.mjs';

/**
 * The `voices warm` invocation that would warm exactly this render's phrases.
 *
 * It has to echo the flags the user actually typed, not the resolved spec. Using
 * the spec name as a preset produced `voices warm --preset adhoc`, which fails
 * with "unknown preset" - the tool's own recovery advice was unusable for every
 * ad-hoc render, and those renders are the ones that most need it.
 */
export function warmCommandFor(command, { preset } = {}) {
  const presetName = preset ?? command.opts().preset ?? null;
  const typed = (key) => command.getOptionValueSource(key) === 'cli';
  const value = (key) => command.opts()[key];
  const parts = [];

  if (presetName) {
    parts.push('--preset', presetName);
    // The preset used to be the whole command, which silently dropped --seed,
    // --label, --lead-in, --cool-down, --style, --encouragement-every and
    // --voice-id. Each of those changes the cache key or the wording, so the hint
    // warmed a different set than the render needed — the tool's own recovery
    // advice was wrong. Only flags the user typed are echoed, never commander's
    // defaults.
    if (typed('leadIn')) parts.push('--lead-in', String(value('leadIn')));
    if (typed('coolDown')) parts.push('--cool-down', String(value('coolDown')));
    if (typed('label')) parts.push('--label', JSON.stringify(value('label')));
    if (typed('seed')) parts.push('--seed', String(value('seed')));
    if (typed('style')) parts.push('--style', value('style'));
    if (typed('encouragementEvery')) parts.push('--encouragement-every', String(value('encouragementEvery')));
    if (typed('voiceId')) parts.push('--voice-id', value('voiceId'));
    return ['itm', 'voices', 'warm', ...parts].join(' ');
  }

  if (typed('reps')) parts.push('-r', String(value('reps')));
  if (typed('work')) parts.push('-w', String(value('work')));
  if (typed('rest')) parts.push('-R', String(value('rest')));
  if (typed('leadIn')) parts.push('--lead-in', String(value('leadIn')));
  if (typed('coolDown')) parts.push('--cool-down', String(value('coolDown')));
  if (typed('label')) parts.push('--label', JSON.stringify(value('label')));
  if (typed('seed')) parts.push('--seed', String(value('seed')));
  if (typed('encouragementEvery')) parts.push('--encouragement-every', String(value('encouragementEvery')));
  if (typed('voiceId')) parts.push('--voice-id', value('voiceId'));
  return ['itm', 'voices', 'warm', ...parts].join(' ');
}

/**
 * Merge a preset with only the flags the user actually supplied, so that
 * `--preset emom --style dnb` does not clobber the preset's reps with a
 * commander default.
 */
function overridesFrom(command) {
  const raw = command.opts();
  const overrides = {};

  const copy = (key, target = key) => {
    if (command.getOptionValueSource(key) === 'cli') overrides[target] = raw[key];
  };

  for (const key of ['reps', 'work', 'rest', 'leadIn', 'coolDown', 'name', 'label', 'style', 'drums', 'bpm', 'bpmTolerance', 'seed'])
    copy(key);
  copy('snap');

  // Nested groups. Each flag maps explicitly, because a dotted key like
  // "voice.encouragementEvery" would not survive strictObject validation.
  const nested = {};
  if (command.getOptionValueSource('voiceId') === 'cli') nested.voiceId = raw.voiceId;
  if (command.getOptionValueSource('voiceProvider') === 'cli') nested.provider = raw.voiceProvider;
  if (command.getOptionValueSource('voiceSpeed') === 'cli') nested.speed = raw.voiceSpeed;
  if (command.getOptionValueSource('encouragementEvery') === 'cli') {
    nested.encouragementEvery = raw.encouragementEvery;
  }
  if (command.getOptionValueSource('voice') === 'cli') nested.enabled = raw.voice;
  if (Object.keys(nested).length) overrides.voice = { ...(overrides.voice ?? {}), ...nested };

  const mix = {};
  if (command.getOptionValueSource('format') === 'cli') mix.format = raw.format;
  if (command.getOptionValueSource('targetLufs') === 'cli') mix.targetLufs = raw.targetLufs;
  if (command.getOptionValueSource('duckDb') === 'cli') mix.duckDb = raw.duckDb;
  if (Object.keys(mix).length) overrides.mix = { ...(overrides.mix ?? {}), ...mix };

  const cues = {};
  for (const [flag, field] of [
    ['intro', 'intro'],
    ['boundary', 'boundary'],
    ['midpoint', 'midpoint'],
    ['midpointVoice', 'midpointVoice'],
    ['workStartVoice', 'workStartVoice'],
    ['countdown', 'countdown'],
    ['progress', 'progress'],
    ['encouragement', 'encouragement'],
    ['outro', 'outro'],
  ]) {
    // commander names --no-intro as `intro:false`
    if (command.getOptionValueSource(flag) === 'cli') cues[field] = raw[flag];
  }
  if (Object.keys(cues).length) overrides.cues = { ...(overrides.cues ?? {}), ...cues };

  if (command.getOptionValueSource('halfway') === 'cli') {
    overrides.halfway = parseHalfwayOption(raw.halfway);
  }

  return overrides;
}

const pad = (v, n) => String(v).padEnd(n);
const padL = (v, n) => String(v).padStart(n);

function parseHalfwayOption(value) {
  if (value === 'off') return 'off';
  if (value.includes('/')) {
    const [num, den] = value.split('/').map(Number);
    return { frac: num / den };
  }
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('--halfway must be a fraction (0.5), seconds (20), or "off"');
  return n > 0 && n < 1 ? { frac: n } : { sec: value };
}

function printPlan(timeline, selection, catalogue, { presetName }) {
  const { spec, tempo, totalSec, segments, cues, diagnostics } = timeline;
  const style = STYLES[spec.style];

  log.info('');
  log.info(`  ${spec.name}${presetName ? ` (preset: ${presetName})` : ''}`);
  log.info(`  ${spec.reps} x ${formatSeconds(spec.work)}s work` +
    `${spec.rest.isPositive() ? ` / ${formatSeconds(spec.rest)}s rest` : ' (continuous, no rest gap)'}` +
    `  |  ${style.label}`);
  log.info(`  label spoken in the intro: "${spec.label}"`);
  log.info('');

  log.info('  tempo');
  log.info(`    bpm          ${tempo.bpm.toString()}   ${tempo.snapped ? '(snapped)' : '(NOT snapped)'}`);
  log.info(`    bar length   ${tempo.barSeconds.toString()}s`);
  log.info(
    `    alignment    work ${tempo.workBars.toString()} bars` +
      `${tempo.restBars ? `, rest ${tempo.restBars.toString()}` : ''}` +
      `${tempo.leadInBars ? `, lead-in ${tempo.leadInBars.toString()}` : ''}` +
      `${tempo.coolDownBars ? `, cool-down ${tempo.coolDownBars.toString()}` : ''}` +
      `   [${tempo.aligned ? 'work/rest on bar lines' : 'WORK/REST OFF GRID'}]` +
      `${tempo.fullyAligned ? ' [whole timeline on grid]' : ' [lead-in/cool-down adjusted]'}`
  );
  log.info(`    reason       ${tempo.reason}`);
  log.info('');

  log.info(`  duration     ${formatClock(totalSec)}  (${formatSeconds(totalSec)}s, ${segments.length} segments)`);
  log.info(`  cues         ${cues.length} timeline cues`);
  log.info(`  bells        ${selection.bells.length}`);
  log.info(`  spoken       ${selection.voiceClips.length} clips   ${JSON.stringify(selection.stats.byCategory)}`);
  log.info('');

  if (diagnostics.length) {
    for (const d of diagnostics) log[d.level === 'warn' ? 'warn' : 'info'](`  [${d.level}] ${d.message}`);
    log.info('');
  }

  log.info('  segments');
  log.info(`    ${pad('#', 4)}${pad('kind', 11)}${pad('rep', 5)}${padL('start', 9)}${padL('end', 9)}${padL('dur', 8)}${padL('bars', 8)}`);
  for (const s of segments) {
    const bars = s.durationSec.div(tempo.barSeconds);
    log.info(
      `    ${pad(s.index, 4)}${pad(s.kind, 11)}${pad(s.rep || '-', 5)}` +
        `${padL(formatSeconds(s.startSec), 9)}${padL(formatSeconds(s.endSec), 9)}` +
        `${padL(formatSeconds(s.durationSec), 8)}${padL(bars.toString(), 8)}`
    );
  }
  log.info('');

  log.info('  cue sheet');
  log.info(`    ${pad('#', 4)}${padL('clock', 10)}${padL('sec', 10)}  ${pad('kind', 20)}${pad('rep', 5)}${padL('bar', 10)}  ${pad('signal', 10)}text`);
  for (const [i, cue] of cues.entries()) {
    const onGrid = cue.barPos ? (cue.barPos.isInteger() ? 'yes' : `no(${cue.barPos.toString()})`) : '-';
    const bell = selection.bells.find((b) => b.cue.id === cue.id);
    const clip = selection.voiceClips.find((c) => c.cue.id === cue.id);
    const signal = clip ? 'VOICE' : bell ? `bell:${bell.bell}` : '-';
    log.info(
      `    ${pad(i, 4)}${padL(formatClock(cue.atSec), 10)}${padL(formatSeconds(cue.atSec), 10)}  ` +
        `${pad(cue.kind, 20)}${pad(cue.rep ?? '-', 5)}${padL(onGrid, 10)}  ${pad(signal, 10)}${clip ? clip.text : ''}`
    );
  }
  log.info('');

  // Encouragement and progress are placed in rest slots rather than at timeline
  // cues, so they do not appear in the sheet above. Listing every clip keeps the
  // dry-run a complete account of what will be spoken.
  if (selection.voiceClips.length) {
    log.info('  spoken clips');
    for (const clip of selection.voiceClips) {
      const phraseId = clip.phrase.id;
      log.info(
        `    ${padL(formatClock(clip.cue.atSec), 10)}${padL(formatSeconds(clip.cue.atSec), 10)}  ` +
          `${pad(clip.category, 18)}${padL(`${clip.speechSec.toFixed(1)}s`, 7)}  ${pad(phraseId, 22)}${clip.text}`
      );
    }
    log.info('');
  }
}

export async function render(command) {
  const opts = command.opts();
  const explicitlySet = (key) => command.getOptionValueSource(key) === 'cli';

  // A forced tempo already disables snapping (resolveTempo gives --bpm
  // priority and reports snapped:false), so this is only worth reporting when
  // the user asked for both explicitly.
  if (opts.bpm !== undefined && explicitlySet('snap')) {
    throw new Error('--bpm and --no-snap cannot both be given: --bpm already disables snapping');
  }

  let presetName = null;
  let base = {};

  if (opts.preset) {
    const preset = getPreset(opts.preset);
    if (!preset) {
      throw new Error(`unknown preset "${opts.preset}"`);
    }
    presetName = opts.preset;
    base = defaultPreset(opts.preset);
  }

  const merged = { ...base, ...overridesFrom(command) };
  const parsed = safeParseSpec(merged);
  if (!parsed.ok) {
    throw new Error(`invalid workout specification:\n${formatIssues(parsed.error)}`);
  }
  const spec = parsed.spec;
  const catalogue = await loadCatalogue();

  const timeline = buildTimeline(spec);
  const selection = selectPhrases(timeline, catalogue, { seed: spec.seed });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(planToJson(timeline, selection, catalogue), null, 2)}\n`);
    return 0;
  }

  if (!opts.dryRun) {
    log.info('');
    return await renderAudio({ spec, timeline, selection, presetName, opts, warmHint: warmCommandFor(command, { preset: presetName }) });
  }

  printPlan(timeline, selection, catalogue, { presetName });

  if (!opts.noCacheReport) {
    const cache = cacheFromSpec(spec);
    const summary = await cache.summary();
    log.info(`  voice cache  ${summary.cachedClips} clips in ${summary.dir}`);
    const missing = [];
    for (const clip of selection.voiceClips) {
      if (!(await cache.lookup(clip.text))) missing.push(clip);
    }
    if (missing.length) {
      log.info(`               ${missing.length} of ${selection.voiceClips.length} spoken clips are not yet synthesised.`);
      log.info(`               Warm them with:  ${warmCommandFor(command, { preset: presetName })}`);
    } else if (selection.voiceClips.length) {
      log.info(`               all ${selection.voiceClips.length} spoken clips are cached; a render would not need the model.`);
    }
    log.info('');
  }

  return 0;
}

function formatIssues(error) {
  return (error.issues ?? [])
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

/**
 * Render the audio, including the music bed once the engine exists.
 *
 * Exported so `itm publish` runs the *same* pipeline as `itm render` rather than
 * a parallel copy: the music bed, the voice-only duck and the loudness encode are
 * exactly the invariants a second implementation would drift on.
 */
export async function renderAudio({ spec, timeline, selection, presetName, opts, warmHint }) {
  const { mixTrack } = await import('../../audio/mix.mjs');
  const { ffmpegAvailable } = await import('../../audio/ffmpeg.mjs');
  const { ensureDir } = await import('../../util/fs.mjs');
  const { paths } = await import('../../util/paths.mjs');
  const { MusicRenderer } = await import('../../music/render.mjs');
  const { generateMusic, getStyle } = await import('../../music/generate.mjs');
  const { resolveDrumSamples } = await import('../../audio/dirt.mjs');

  if (spec.mix.format !== 'wav' && !ffmpegAvailable()) {
    throw new Error('ffmpeg is not available, so MP3 cannot be encoded. Run: npm install');
  }

  const outFile = opts.out
    ? path.resolve(opts.out)
    : path.join(paths.out, `${spec.name}.${spec.mix.format}`);
  await ensureDir(path.dirname(outFile));

  const wantsMusic = spec.style !== 'bells-only' || opts.force;

  log.info('');
  log.info(`  rendering ${spec.name}${presetName ? ` (preset: ${presetName})` : ''}`);
  log.info(`  ${selection.voiceClips.length} spoken clips, ${selection.bells.length} bells${wantsMusic ? `, ${spec.style} music` : ', cue layer only'}`);

  if (selection.voiceClips.length) {
    const cache = cacheFromSpec(spec);
    const warm = [];
    for (const clip of selection.voiceClips) {
      if (!(await cache.lookup(clip.text))) warm.push(clip.text);
    }
    if (warm.length) {
      log.warn(`  ${warm.length} spoken clip(s) are not in the cache and a render will not synthesise them.`);
      log.warn(`  Warm them first:  ${warmHint}`);
      log.warn('  They will be silent in this render.');
    }
  }

  let music = null;
  if (wantsMusic) {
    // Resolve the drums before starting the renderer: the directory that is
    // served and the samples({...}) map have to come from one resolution, or
    // they drift. This is also the silent-drums fix - the render used to build
    // its sample map with the network disabled and no fallback, so on a machine
    // where the wait was never done it emitted samples({}) and Strudel played no
    // drums at all, leaving only the (genre-identical) melodic layer.
    //
    // `banks` comes from the style: a style that writes `.bank("TR909")` declares
    // it, and those voices are fetched and registered as `TR909_<voice>` ids. A
    // style with no `banks` fetches nothing extra.
    const style = getStyle(spec.style);
    const drums = await resolveDrumSamples({ source: spec.drums, allowNetwork: spec.drums !== 'synth', banks: style.banks ?? [] });
    if (drums.fellBack.length) {
      log.warn(`  drum pack missing ${drums.fellBack.join(', ')}; those voices use the synthesized fallback.`);
      log.warn('  Use --drums synth to choose that deliberately, or fetch the pack by rendering with network access.');
    }

    const renderer = await new MusicRenderer({ publicDir: drums.dir }).start();
    try {
      const samples = drums.map;
      // A score file overrides the style per section kind. Sections it omits keep
      // the style default, so a file can carry only the part being changed.
      const scoreFile = opts.score;
      const sources = scoreFile ? parseScore(await readFile(scoreFile, 'utf8')) : null;
      const plan = generateMusic(timeline, { samples, seed: spec.seed, sources });
      log.info(`  ${plan.style}: ${plan.totalBars} bars at ${plan.bpm} BPM  (drums: ${drums.source})`);
      if (sources) {
        const kinds = Object.keys(sources).sort();
        log.info(`  score: ${scoreFile} (${kinds.length} sections: ${kinds.join(', ')})`);
      }
      const result = await renderer.render({
        // Regenerated per slice: see the note on MusicRenderer.render.
        codeFor: ({ fromBar, toBar }) =>
          generateMusic(timeline, { samples, seed: spec.seed, fromBar, toBar, sources }).code,
        bpm: timeline.tempo.bpm,
        barSeconds: timeline.tempo.barSeconds,
        totalSec: timeline.totalSec,
      });
      music = result.buffer;
    } finally {
      await renderer.stop();
    }
  }

  const started = Date.now();
  const result = await mixTrack({
    spec,
    timeline,
    selection,
    outFile,
    music,
    keepIntermediates: Boolean(opts.keepIntermediates),
  });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  const { formatBytes } = await import('../../util/fs.mjs');
  const { stat } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const size = existsSync(result.output) ? formatBytes((await stat(result.output)).size) : 'unknown';

  log.info('');
  log.info(`  wrote ${result.output}`);
  log.info(`  ${formatClock(result.durationSec)} · ${size} · ${elapsed}s`);
  if (result.missingVoice.length) {
    log.warn(`  ${result.missingVoice.length} spoken clip(s) were missing and left silent.`);
  }
  log.info('');
  return 0;
}

/** Serialisable view of the plan. Rat values stringify as exact fractions. */
export function planToJson(timeline, selection, catalogue) {
  const { spec, tempo, totalSec, segments, cues, diagnostics, counts } = timeline;
  return {
    spec: { ...spec },
    tempo: { ...tempo },
    totalSec,
    segments,
    cues,
    diagnostics,
    counts,
    voiceClips: (selection?.voiceClips ?? []).map((clip) => ({
      atSec: clip.cue.atSec,
      deadline: clip.cue.deadline,
      kind: clip.category,
      phraseId: clip.phrase.id,
      text: clip.text,
      estimatedSpeechSec: clip.speechSec,
      derived: clip.derived,
    })),
    bells: (selection?.bells ?? []).map((bell) => ({ atSec: bell.cue.atSec, bell: bell.bell })),
    stats: selection?.stats ?? null,
    catalogue: catalogue ? { version: catalogue.version, source: catalogue.source, phrases: catalogue.count } : null,
  };
}

