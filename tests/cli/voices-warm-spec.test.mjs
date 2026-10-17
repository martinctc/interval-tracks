import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { warmSpecFor } from '../../src/cli/commands/voices.mjs';
import { defaultPreset } from '../../src/plan/presets.mjs';
import { parseSpec } from '../../src/plan/schema.mjs';

/**
 * A stand-in carrying the same option surface `voices warm` declares. The bug
 * this file guards was invisible from the CLI, so the wiring is tested directly.
 */
function warmCommand(...argv) {
  const command = new Command();
  command
    .option('--category <name>')
    .option('--preset <name>')
    .option('-r, --reps <n>')
    .option('-w, --work <sec>')
    .option('-R, --rest <sec>')
    .option('--lead-in <sec>', 'lead in', '5')
    .option('--cool-down <sec>', 'cool down', '15')
    .option('--label <text>', 'label', 'interval workout')
    .option('--seed <n>', 'seed', '1')
    .option('--encouragement-every <n>', 'every n', '3');
  command.parse(['node', 'itm', ...argv]);
  return command;
}

describe('warmSpecFor', () => {
  /**
   * Regression: the preset path was `parseSpec(defaultPreset(opts.preset))` with
   * no overrides applied, so `--preset X --seed 7` warmed the preset's *default*
   * seed. It reported "9 already cached" and the render that followed drew seed
   * 7's wording, found the clips missing, and left those lines silent — the
   * recovery advice the tool printed could not fix the problem it described.
   */
  it('applies a typed seed to a preset', () => {
    const spec = warmSpecFor(warmCommand('--preset', 'classic-hiit-45-15', '--seed', '7'));
    expect(spec.seed).toBe(7);
  });

  it('applies the other typed flags that change the wording', () => {
    const base = parseSpec(defaultPreset('classic-hiit-45-15'));
    const spec = warmSpecFor(
      warmCommand(
        '--preset',
        'classic-hiit-45-15',
        '--label',
        'tabata session',
        '--lead-in',
        '3',
        '--cool-down',
        '30',
        '--encouragement-every',
        '2'
      )
    );
    expect(spec.label).toBe('tabata session');
    expect(spec.leadIn.toNumber()).toBe(3);
    expect(spec.coolDown.toNumber()).toBe(30);
    expect(spec.voice.encouragementEvery).toBe(2);
    // Untouched preset fields must survive the merge.
    expect(spec.reps).toBe(base.reps);
    expect(spec.work.toNumber()).toBe(base.work.toNumber());
  });

  it('leaves the preset alone when the user typed nothing', () => {
    // Commander defaults must not be mistaken for user intent: echoing the default
    // seed would warm a set the render never asks for. Compared against the preset
    // as parsed, since a preset object carries only the fields it overrides.
    const spec = warmSpecFor(warmCommand('--preset', 'classic-hiit-45-15'));
    const base = parseSpec(defaultPreset('classic-hiit-45-15'));
    expect(spec.seed).toBe(base.seed);
    expect(spec.label).toBe(base.label);
    expect(spec.leadIn.toNumber()).toBe(base.leadIn.toNumber());
    expect(spec.coolDown.toNumber()).toBe(base.coolDown.toNumber());
    expect(spec.voice.encouragementEvery).toBe(base.voice.encouragementEvery);
    expect(spec.reps).toBe(base.reps);
  });

  it('still builds an ad-hoc workout from the interval flags', () => {
    const spec = warmSpecFor(warmCommand('-r', '3', '-w', '40', '-R', '20'));
    expect(spec.reps).toBe(3);
    expect(spec.work.toNumber()).toBe(40);
    expect(spec.rest.toNumber()).toBe(20);
  });

  it('returns null when there is nothing to warm against', () => {
    expect(warmSpecFor(warmCommand())).toBeNull();
  });
});
