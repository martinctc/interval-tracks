import { Command } from 'commander';
import { preflight } from './commands/preflight.mjs';
import { render } from './commands/render.mjs';
import { listPresets, PRESET_NAMES } from '../plan/presets.mjs';
import { registerVoicesCommand } from './commands/voices.mjs';
import { registerScoreCommand } from './commands/score.mjs';
import { registerAuditionCommand } from './commands/audition.mjs';
import { registerPublishCommand } from './commands/publish.mjs';
import { STYLE_NAMES } from '../plan/styles.mjs';
import { log } from '../util/logger.mjs';

export function buildProgram() {
  const program = new Command();

  program
    .name('itm')
    .description('Generate interval-workout audio tracks from code.')
    .option('--log-level <level>', 'silent | error | warn | info | debug', 'info')
    .version('0.0.0')
    .showHelpAfterError();

  program
    .command('preflight')
    .alias('doctor')
    .description('check that ffmpeg, Chromium, Kokoro weights and the catalogue are ready')
    .action(async () => {
      process.exitCode = await preflight();
    });

  program
    .command('presets')
    .description('list the named workouts available to --preset')
    .action(() => {
      log.info('');
      log.info('  Named presets:');
      log.info('');
      for (const preset of listPresets()) {
        log.info(`    ${preset.name.padEnd(22)}${preset.summary}`);
      }
      log.info('');
    });

  const renderCommand = new Command('render')
    .description('build an interval track')
    .option('-p, --preset <name>', `use a named workout (${PRESET_NAMES.join(', ')})`)
    .option('-r, --reps <n>', 'number of intervals')
    .option('-w, --work <seconds>', 'seconds of work per interval')
    .option('-R, --rest <seconds>', 'seconds of rest per interval; 0 for continuous', '15')
    .option('--lead-in <seconds>', 'countdown before the first interval', '5')
    .option('--cool-down <seconds>', 'music and outro after the last interval', '15')
    .option('-n, --name <name>', 'name used in the output filename')
    .option('--label <text>', 'spoken in the intro; keeps output workout-agnostic', 'interval workout')
    .option('-s, --style <style>', `music style (${STYLE_NAMES.join(', ')})`, 'techno')
    .option('--drums <source>', 'drum kit: dirt | synth | auto', 'dirt')
    .option('-b, --bpm <bpm>', 'force a tempo, disabling bar snapping')
    .option('--no-snap', 'disable bar snapping and use the style default tempo')
    .option('--bpm-tolerance <bpm>', 'how far from the style target to move for whole-bar alignment', '6')
    .option('--halfway <spec>', 'mid-interval ping position: a fraction (0.5), seconds (20), or "off"')
    .option('-v, --voice-id <id>', 'TTS voice id', 'af_heart')
    .option('--voice-provider <provider>', 'kokoro | edge | sapi | openrouter', 'kokoro')
    .option('--voice-speed <speed>', 'speech rate, 0.5 to 1.5', '1.0')
    .option('--no-voice', 'disable all spoken cues, leaving bells only')
    .option('--encouragement-every <n>', 'speak encouragement in every Nth rest', '3')
    .option('--no-intro', 'disable the spoken intro')
    .option('--no-boundary', 'disable the work start/end bells')
    .option('--no-midpoint', 'disable the mid-interval ping')
    .option('--midpoint-voice', 'also speak over the mid-interval ping (chatty)')
    .option('--no-countdown', 'disable the lead-in countdown')
    .option('--no-progress', 'disable round-count and halfway announcements')
    .option('--no-encouragement', 'disable encouragement lines')
    .option('--no-outro', 'disable the spoken outro')
    .option('-o, --out <file>', 'output file path')
    .option('--format <format>', 'mp3 | wav', 'mp3')
    .option('--target-lufs <lufs>', 'loudness target', '-14')
    .option('--duck-db <db>', 'how far the music ducks under speech', '-9')
    .option('--seed <n>', 'seed for all randomness', '1')
    .option('--score <file>', 'play a hand-authored music score instead of the style default')
    .option('--dry-run', 'print the resolved plan instead of rendering')
    .option('--json', 'print the plan as JSON')
    .option('--force', 'render the cue layer alone even for styles with no music engine yet')
    .option('--keep-intermediates', 'keep the un-encoded WAV alongside the output')
    .action(async (_options, command) => {
      process.exitCode = await render(command);
    });

  registerAuditionCommand(program);
  registerVoicesCommand(program);
  registerScoreCommand(program);
  registerPublishCommand(program);
  program.addCommand(renderCommand);
  return program;
}