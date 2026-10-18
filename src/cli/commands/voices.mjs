import { Command } from 'commander';
import { getProvider, PROVIDERS, KOKORO_MODEL } from '../../tts/index.mjs';
import { loadCatalogue, phrasesIn, catalogueCategories } from '../../content/catalogue.mjs';
import { VoiceCache } from '../../audio/voices-cache.mjs';
import { buildTimeline } from '../../plan/timeline.mjs';
import { selectPhrases } from '../../content/select.mjs';
import { parseSpec } from '../../plan/schema.mjs';
import { defaultPreset } from '../../plan/presets.mjs';
import { log } from '../../util/logger.mjs';
import { formatBytes } from '../../util/fs.mjs';

const pad = (v, n) => String(v).padEnd(n);

/** itm voices list */
async function listVoices(command) {
  const opts = command.opts();
  const wanted = opts.provider;
  const providers = wanted ? [wanted] : Object.keys(PROVIDERS);

  log.info('');
  for (const id of providers) {
    const provider = getProvider(id);
    const available = await provider.isAvailable();
    log.info(`  ${pad(id, 12)}${available ? 'available' : 'not available'}${provider.model ? `  (${provider.model})` : ''}`);

    let voices = [];
    try {
      voices = await provider.listVoices();
    } catch (err) {
      log.warn(`    could not list voices: ${err.message}`);
    }

    if (opts.json) {
      log.info(JSON.stringify({ provider: id, available, voices }, null, 2));
      continue;
    }

    if (!voices.length) {
      log.info('    no voices reported');
      continue;
    }

    const byLanguage = voices.reduce((acc, voice) => {
      (acc[voice.language] ??= []).push(voice);
      return acc;
    }, {});
    for (const [language, list] of Object.entries(byLanguage)) {
      log.info(`    ${language} (${list.length}): ${list.map((v) => v.id).join(', ')}`);
    }
  }
  log.info('');
  return 0;
}

/**
 * itm voices warm - synthesise everything a plan needs, into the cache.
 *
 * This is the batch step D1 calls for: synthesis happens here, not during a
 * render, so a render never has to load the model or hit the network.
 */
async function warm(command) {
  const opts = command.opts();

  let texts;
  let label;

  if (opts.category) {
    const catalogue = await loadCatalogue();
    const category = opts.category;
    if (!catalogueCategories(catalogue).includes(category)) {
      throw new Error(
        `unknown category "${category}". Available: ${catalogueCategories(catalogue).join(', ')}`
      );
    }
    const phraseList = phrasesIn(catalogue, category);
    texts = phraseList.map((p) => p.text);
    label = `category "${category}" (${texts.length} phrases)`;
    // Templates cannot be synthesised without a plan to expand them against.
    const templated = phraseList.filter((p) => p.template);
    if (templated.length) {
      log.warn(
        `  note: ${templated.length} of these use placeholders and will be skipped; ` +
          'they depend on the workout. Warm them with --preset instead.'
      );
      texts = texts.filter((t) => !/\{\w+\}/.test(t));
    }
  } else if (opts.preset || isAdHoc(command)) {
    // Every flag the user typed has to reach the spec here. It used not to: on the
    // preset path the spec was `parseSpec(defaultPreset(opts.preset))` with no
    // overrides, so `--preset X --seed 7` warmed the preset's *default* seed and
    // reported a full cache while the render that followed drew seed 7's wording
    // and left those clips silent.
    const spec = warmSpecFor(command);
    texts = await planTexts(spec);
    label = opts.preset
      ? `preset "${opts.preset}" (${texts.length} clips)`
      : `this workout (${texts.length} clips)`;
  } else {
    throw new Error(
      'specify --preset <name>, --category <name>, or the same -r/-w/-R flags ' +
        'you rendered with, so we know what to synthesise'
    );
  }

  const voice = {
    provider: opts.provider,
    model: opts.provider === 'kokoro' ? KOKORO_MODEL : getProvider(opts.provider).model,
    voiceId: opts.voiceId,
    speed: Number(opts.voiceSpeed),
  };

  const cache = new VoiceCache(voice);
  await cache.init();

  log.info('');
  log.info(`  warming ${label}`);
  log.info(`  provider ${voice.provider}  voice ${voice.voiceId}  speed ${voice.speed}`);
  log.info('');

  const started = Date.now();
  let done = 0;
  await cache.warmAll(texts, {
    onProgress: (text) => {
      done++;
      process.stdout.write(`\r  [${String(done).padStart(3)}/${texts.length}] ${text.slice(0, 60).padEnd(60)}`);
    },
  });
  const elapsed = (Date.now() - started) / 1000;

  process.stdout.write('\r'.padEnd(80) + '\r');
  const summary = await cache.summary();
  log.info(`  ${texts.length - summary.hits} synthesised, ${summary.hits} already cached in ${elapsed.toFixed(1)}s`);
  log.info(`  wrote ${formatBytes(summary.bytes)} to ${summary.dir}`);
  log.info(`  cache now holds ${summary.cachedClips} clips`);
  log.info('');
  return 0;
}

/** The distinct texts a plan will actually speak. */
/**
 * Whether the caller described a workout directly rather than naming a preset.
 *
 * Asked by provenance, not by value: `--reps` and friends carry defaults, so
 * "does this option exist" would call every invocation ad-hoc.
 */
function isAdHoc(command) {
  return ['reps', 'work', 'rest', 'leadIn', 'coolDown', 'label', 'seed', 'encouragementEvery'].some(
    (key) => command.getOptionValueSource(key) === 'cli'
  );
}

/** Build a spec from only the flags that were actually typed. */
/**
 * The spec whose clips `warm` will synthesise: the preset with the user's typed
 * flags applied, or an ad-hoc workout from the interval flags. `null` when
 * neither was given, so the caller can fall back to `--category` or explain.
 *
 * Exported for tests, because the bug it guards is invisible from the CLI: the
 * preset path once dropped every typed flag, so it warmed the preset's default
 * seed and still reported a full cache.
 */
export function warmSpecFor(command) {
  const opts = command.opts();
  if (!opts.preset && !isAdHoc(command)) return null;
  return parseSpec(applyTyped(command, opts.preset ? defaultPreset(opts.preset) : {}));
}

/**
 * Merge the flags the user actually typed onto a base spec.
 *
 * Commander gives every option a default, so "the user asked for seed 7" has to be
 * distinguished from "the default happened to be 1" -- hence
 * getOptionValueSource. Only the wording-affecting flags are listed: the ones that
 * change which phrases get drawn, plus the label, which is spoken.
 *
 * `style` earns its place because a genre's BPM range can snap the timeline to a
 * different tempo, which moves the rests and so changes which of them qualify for
 * a line. Seven of the current preset x genre pairs need it --
 * `sprint-30-15--dnb` draws a clip that `sprint-30-15` alone does not, because dnb
 * snaps to 176 where the preset's default style snaps to 144. The rest are
 * harmless if omitted, which is why only this one bites.
 */
function applyTyped(command, base) {
  const opts = command.opts();
  const spec = { ...base };
  const copy = (key, target = key) => {
    if (command.getOptionValueSource(key) === 'cli') spec[target] = opts[key];
  };
  for (const key of ['reps', 'work', 'rest', 'leadIn', 'coolDown', 'label', 'seed', 'style']) copy(key);
  if (command.getOptionValueSource('encouragementEvery') === 'cli') {
    spec.voice = { ...(spec.voice ?? {}), encouragementEvery: opts.encouragementEvery };
  }
  return spec;
}

async function planTexts(spec) {
  const catalogue = await loadCatalogue();
  const timeline = buildTimeline(spec);
  const selection = selectPhrases(timeline, catalogue, { seed: spec.seed });
  return [...new Set(selection.voiceClips.map((clip) => clip.text))];
}

export function registerVoicesCommand(program) {
  const voices = new Command('voices')
    .description('inspect and warm the text-to-speech cache');

  voices
    .command('list', { isDefault: true })
    .description('list available voices per provider')
    .option('--provider <provider>', `restrict to one provider (${Object.keys(PROVIDERS).join(', ')})`)
    .option('--json', 'emit JSON')
    .action(async (_options, command) => {
      process.exitCode = await listVoices(command);
    });

  voices
    .command('warm')
    .description('synthesise phrases into the cache so renders never have to')
    .option('--category <name>', 'warm one catalogue category')
    .option('--preset <name>', 'warm every clip a preset needs')
    // The same flags render takes. `voices warm --preset <spec name>` never
    // worked - it names an output, not a preset - so without these an ad-hoc
    // render had no way to warm its phrases at all.
    .option('-r, --reps <n>', 'rounds, when warming an ad-hoc workout')
    .option('-w, --work <sec>', 'work interval seconds')
    .option('-R, --rest <sec>', 'rest interval seconds')
    .option('--lead-in <sec>', 'countdown before the first interval')
    .option('--cool-down <sec>', 'music and outro after the last interval')
    .option('--label <text>', 'spoken in the intro')
    .option('--seed <n>', 'seed, which affects phrase choice')
    .option('--style <style>', 'genre, when it snaps the timeline differently')
    .option('--encouragement-every <n>', 'speak encouragement in every Nth rest')
    .option('--provider <provider>', `provider to use (${Object.keys(PROVIDERS).join(', ')})`, 'kokoro')
    .option('--voice-id <id>', 'voice id', 'af_heart')
    .option('--voice-speed <speed>', 'speech rate', '1.0')
    .action(async (_options, command) => {
      process.exitCode = await warm(command);
    });

  program.addCommand(voices);
  return voices;
}
