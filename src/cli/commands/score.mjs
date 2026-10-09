/**
 * Print the arrangement as text, or write it to a file to edit.
 *
 * The generator's music has been unauditable: it exists as a finished string, so
 * there is nothing to read and nothing to change without editing the generator.
 * This surfaces the same intermediate, and render --score plays the result.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseSpec } from '../../plan/schema.mjs';
import { buildTimeline } from '../../plan/timeline.mjs';
import { defaultPreset } from '../../plan/presets.mjs';
import { STYLE_NAMES } from '../../plan/styles.mjs';
import { defaultScore, formatScoreMap, parseScore, scoreMap } from '../../music/score.mjs';
import { log } from '../../util/logger.mjs';

/**
 * Build the spec the same way render does, without depending on its whole option
 * set.
 *
 * "Did the user give numbers?" has to be asked by whether an option came from the
 * command line, not by whether it has a value: `--style` and `--no-snap` both
 * carry defaults, so keying off defined-ness made every `--preset` run look
 * ad-hoc and build a spec of undefined.
 */
export function specFor(command) {
  const setOnCli = (name) => command.getOptionValueSource(name) === 'cli';
  if (!['reps', 'work', 'rest'].some(setOnCli)) {
    return parseSpec(defaultPreset(command.getOptionValue('preset') ?? 'classic-hiit-45-15'));
  }
  return parseSpec({
    reps: Number(command.getOptionValue('reps')),
    work: Number(command.getOptionValue('work')),
    rest: Number(command.getOptionValue('rest')),
    style: command.getOptionValue('style'),
  });
}

export function registerScoreCommand(program) {
  program
    .command('score')
    .description('print the music arrangement as editable text')
    .option('--preset <name>', 'use a preset instead of ad-hoc numbers')
    .option('-r, --reps <n>', 'rounds')
    .option('-w, --work <sec>', 'work interval seconds')
    .option('-R, --rest <sec>', 'rest interval seconds')
    .option('-s, --style <style>', `music style (${STYLE_NAMES.join(', ')})`, 'techno')
    .option('-o, --out <file>', 'write the score to this file instead of stdout')
    .option('--input <file>', 'reprint an existing score file, with its section map')
    .action(async (options, command) => {
      const text = options.input ? await readFile(options.input, 'utf8') : defaultScore(options.style);
      const timeline = buildTimeline(specFor(command));

      if (!options.input) {
        log.info(formatScoreMap(timeline));
        log.info('');
      }

      const sources = parseScore(text);
      const known = Object.keys(sources);
      log.info(`sections in this score: ${known.length ? known.join(', ') : '(none)'}`);
      const { rows } = scoreMap(timeline);
      const covered = new Set(rows.map((r) => r.kind));
      const missing = [...covered].filter((k) => !sources[k]);
      if (missing.length) log.info(`not overridden, style default used: ${missing.join(', ')}`);

      if (options.out) {
        await writeFile(options.out, text, 'utf8');
        log.info(`wrote ${options.out}`);
      } else {
        process.stdout.write(text);
      }
    });
}