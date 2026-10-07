import { Command } from 'commander';
import { preflight } from './commands/preflight.mjs';
import { setLevel } from '../util/logger.mjs';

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

  return program;
}
