import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { warmCommandFor } from '../../src/cli/commands/render.mjs';

/** A stand-in carrying the same option surface the render command declares. */
function renderCommand(...argv) {
  const command = new Command();
  command
    .option('-p, --preset <name>')
    .option('-r, --reps <n>')
    .option('-w, --work <sec>')
    .option('-R, --rest <sec>')
    .option('--lead-in <sec>', 'lead in', '5')
    .option('--cool-down <sec>', 'cool down', '15')
    .option('-n, --name <name>')
    .option('--label <text>', 'label', 'interval workout')
    .option('--seed <n>', 'seed', '1')
    .option('--encouragement-every <n>', 'every n', '3')
    .option('-v, --voice-id <id>', 'voice', 'af_heart')
    .option('-s, --style <style>', 'style', 'techno');
  command.parse(['node', 'itm', ...argv]);
  return command;
}

describe('warmCommandFor', () => {
  /**
   * Regression: the suggestion was `voices warm --preset ${presetName ?? spec.name}`,
   * and for an ad-hoc render spec.name is the *output name*. So it printed
   * `--preset adhoc`, which fails with "unknown preset". The tool's own recovery
   * advice was unusable for exactly the renders that most needed it.
   */
  it('never suggests a preset built from the output name', () => {
    for (const args of [['-r', '2', '-w', '30', '-R', '15'], ['-r', '3'], ['--preset', 'tabata-20-10']]) {
      expect(warmCommandFor(renderCommand(...args)), args.join(' ')).not.toMatch(/--preset adhoc/);
    }
  });

  it('echoes the preset when one was given', () => {
    expect(warmCommandFor(renderCommand('--preset', 'tabata-20-10'))).toBe('itm voices warm --preset tabata-20-10');
  });

  /**
   * Regression: the preset used to short-circuit to `voices warm --preset <name>`
   * and return, dropping every wording-affecting flag. `render --preset X --seed 7
   * --label "…"` therefore advised a warm that fetched the *default* seed's clips,
   * and the render still came up short — the recovery advice could not fix the
   * problem it was printed for. A custom voice id is in the cache key too.
   */
  it('carries the wording flags alongside a preset', () => {
    const hint = warmCommandFor(
      renderCommand('--preset', 'classic-hiit-45-15', '--seed', '7', '--label', 'tabata session', '--voice-id', 'bm_george')
    );
    expect(hint).toBe(
      'itm voices warm --preset classic-hiit-45-15 --label "tabata session" --seed 7 --voice-id bm_george'
    );
  });

  it('does not echo preset defaults the user did not type', () => {
    // --lead-in, --cool-down, --label, --seed and --voice-id all carry defaults on
    // the render command, so a preset hint must stay the bare preset.
    const hint = warmCommandFor(renderCommand('--preset', 'classic-hiit-45-15'));
    for (const flag of ['--lead-in', '--cool-down', '--label', '--seed', '--voice-id']) {
      expect(hint, flag).not.toContain(flag);
    }
  });

  it('echoes the ad-hoc numbers the user typed', () => {
    expect(warmCommandFor(renderCommand('-r', '3', '-w', '40', '-R', '20'))).toBe(
      'itm voices warm -r 3 -w 40 -R 20'
    );
  });

  it('echoes the flags that change which phrases get chosen', () => {
    // A phrase set depends on the seed and on the encouragement cadence, so a
    // warm command that omits them warms a different set.
    const hint = warmCommandFor(renderCommand('-r', '3', '--seed', '7', '--encouragement-every', '2'));
    expect(hint).toContain('--seed 7');
    expect(hint).toContain('--encouragement-every 2');
  });

  it('omits defaults the user did not type', () => {
    // --lead-in, --cool-down, --label, --seed and --voice-id all carry defaults,
    // so echoing them would suggest a command that differs from the render.
    const hint = warmCommandFor(renderCommand('-r', '3', '-w', '30'));
    expect(hint).toBe('itm voices warm -r 3 -w 30');
    for (const flag of ['--lead-in', '--cool-down', '--label', '--seed', '--voice-id']) {
      expect(hint, flag).not.toContain(flag);
    }
  });

  it('quotes a label so it survives the shell', () => {
    const hint = warmCommandFor(renderCommand('-r', '3', '--label', 'tabata session'));
    expect(hint).toContain('--label "tabata session"');
  });

  it('produces at least one usable flag even with a bare -r', () => {
    expect(warmCommandFor(renderCommand('-r', '4'))).toBe('itm voices warm -r 4');
  });
});