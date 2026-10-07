import { safeParseSpec } from '../../plan/schema.mjs';
import { buildTimeline, formatClock, formatSeconds, CUE_KINDS } from '../../plan/timeline.mjs';
import { STYLES } from '../../plan/styles.mjs';
import { defaultPreset, getPreset } from '../../plan/presets.mjs';
import { log } from '../../util/logger.mjs';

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

  for (const key of ['reps', 'work', 'rest', 'leadIn', 'coolDown', 'name', 'label', 'style', 'bpm', 'bpmTolerance', 'seed', 'out'])
    copy(key);

  copy('snap', 'snap');
  copy('format', 'mix.format');
  copy('targetLufs', 'mix.targetLufs');
  copy('duckDb', 'mix.duckDb');

  // Nested groups.
  const nested = {};
  if (command.getOptionValueSource('voiceId') === 'cli') nested.voiceId = raw.voiceId;
  if (command.getOptionValueSource('voiceProvider') === 'cli') nested.provider = raw.voiceProvider;
  if (command.getOptionValueSource('voiceSpeed') === 'cli') nested.speed = raw.voiceSpeed;
  if (command.getOptionValueSource('voice') === 'cli') nested.enabled = raw.voice;
  if (Object.keys(nested).length) overrides.voice = { ...(overrides.voice ?? {}), ...nested };

  const cues = {};
  for (const [flag, field] of [
    ['intro', 'intro'],
    ['boundary', 'boundary'],
    ['midpoint', 'midpoint'],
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

function printPlan(timeline, { presetName }) {
  const { spec, tempo, totalSec, segments, cues, diagnostics, counts } = timeline;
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
  log.info(`  cues         ${cues.length} total — ` +
    `${counts.workCues} work start, ${counts.midpointCues} midpoint, ${counts.workEndCues} work end, ` +
    `${cues.filter((c) => c.kind === CUE_KINDS.INTRO).length} intro, ` +
    `${cues.filter((c) => c.kind === CUE_KINDS.OUTRO).length} outro`);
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
  log.info(`    ${pad('#', 4)}${padL('clock', 10)}${padL('sec', 10)}  ${pad('kind', 20)}${pad('rep', 5)}${padL('bar', 10)}${padL('deadline', 10)}`);
  cues.forEach((c, i) => {
    const onGrid = c.barPos ? (c.barPos.isInteger() ? 'yes' : `no(${c.barPos.toString()})`) : '-';
    log.info(
      `    ${pad(i, 4)}${padL(formatClock(c.atSec), 10)}${padL(formatSeconds(c.atSec), 10)}  ` +
        `${pad(c.kind, 20)}${pad(c.rep ?? '-', 5)}${padL(onGrid, 10)}${padL(formatSeconds(c.deadline), 10)}`
    );
  });
  log.info('');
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

  const timeline = buildTimeline(spec);

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(planToJson(timeline), null, 2)}\n`);
    return 0;
  }

  if (!opts.dryRun) {
    log.info('');
    log.info('Audio rendering is not implemented yet — that arrives in P2 (voice), P3 (bells) and P4 (music).');
    log.info('What P1 can do right now is show you the plan it would render. Re-run with --dry-run,');
    log.info('or use --json to get the machine-readable plan.');
    log.info('');
    return 1;
  }

  printPlan(timeline, { presetName });
  return 0;
}

function formatIssues(error) {
  return (error.issues ?? [])
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

/** Serialisable view of the plan. Rat values stringify as exact fractions. */
export function planToJson(timeline) {
  const { spec, tempo, totalSec, segments, cues, diagnostics, counts } = timeline;
  return {
    spec: { ...spec },
    tempo: { ...tempo },
    totalSec,
    segments,
    cues,
    diagnostics,
    counts,
    targets: {
      // Populated from P2 onwards. Declared here so downstream code has one shape.
      voiceClips: [],
      bells: [],
    },
  };
}

