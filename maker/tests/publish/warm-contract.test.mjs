import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { parseSpec } from '../../src/plan/schema.mjs';
import { buildTimeline } from '../../src/plan/timeline.mjs';
import { defaultPreset } from '../../src/plan/presets.mjs';
import { loadCatalogue } from '../../src/content/catalogue.mjs';
import { selectPhrases } from '../../src/content/select.mjs';
import { warmSpecFor } from '../../src/cli/commands/voices.mjs';
import { expandEntries } from '../../src/publish/catalogue.mjs';
import { slugFor, trackSeed } from '../../src/publish/manifest.mjs';

/** A stand-in carrying the option surface `voices warm` declares. */
function warmCommand(...argv) {
  const command = new Command();
  command
    .option('--preset <name>')
    .option('-r, --reps <n>')
    .option('-w, --work <sec>')
    .option('-R, --rest <sec>')
    .option('--lead-in <sec>', 'lead in', '5')
    .option('--cool-down <sec>', 'cool down', '15')
    .option('--label <text>', 'label', 'interval workout')
    .option('--seed <n>', 'seed', '1')
    .option('--style <style>', 'style', 'techno')
    .option('--encouragement-every <n>', 'every n', '3');
  command.parse(['node', 'itm', ...argv]);
  return command;
}

function textsFor(spec, catalogue) {
  const selection = selectPhrases(buildTimeline(spec), catalogue, { seed: spec.seed });
  return [...new Set(selection.voiceClips.map((c) => c.text))].sort();
}

describe('the warm command a publish prints can warm every clip that track needs', () => {
  /**
   * The contract `itm publish` depends on. `voices warm --preset X --seed Y` used
   * to drop the seed, so it warmed a different set than the render drew and the
   * publish shipped silent lines; and nothing checked that the two sets matched at
   * all. If a genre's BPM range ever shifts a timeline enough to change which
   * rests qualify for a line, this fails — and the fix is to teach `voices warm`
   * about that flag, not to loosen the assertion.
   */
  it('plans the identical clip set for every catalogue entry', async () => {
    const catalogue = await loadCatalogue();
    const mismatched = [];

    for (const entry of expandEntries({ matrix: true })) {
      const slug = slugFor(entry.preset, entry.style);
      const seed = trackSeed(1, slug);
      const published = textsFor(
        parseSpec({ ...defaultPreset(entry.preset), style: entry.style, seed }),
        catalogue
      );
      const warmed = textsFor(
        warmSpecFor(warmCommand('--preset', entry.preset, '--style', entry.style, '--seed', String(seed))),
        catalogue
      );
      if (JSON.stringify(published) !== JSON.stringify(warmed)) mismatched.push(slug);
    }

    expect(mismatched).toEqual([]);
  });
});
