import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { specFor } from '../../src/cli/commands/score.mjs';
import { buildTimeline } from '../../src/plan/timeline.mjs';
import { PRESET_NAMES } from '../../src/plan/presets.mjs';

/** Spec values are exact rationals, so compare numerically rather than by identity. */
const num = (value) => (typeof value?.toNumber === 'function' ? value.toNumber() : Number(value));

/** A stand-in carrying the same option surface the score command declares. */
function scoreCommand(...argv) {
  const command = new Command();
  command
    .option('--preset <name>')
    .option('-r, --reps <n>')
    .option('-w, --work <sec>')
    .option('-R, --rest <sec>')
    .option('-s, --style <style>', 'style', 'techno');
  command.parse(['node', 'itm', ...argv]);
  return command;
}

describe('specFor', () => {
  /**
   * Regression: `--style` and `--no-snap` both carry defaults, so deciding
   * whether the run was ad-hoc from "does this option have a value" made every
   * `--preset` call look ad-hoc and build a spec of undefined. Every preset
   * failed.
   */
  it('resolves a preset when only --preset is given', () => {
    for (const preset of PRESET_NAMES) {
      const spec = specFor(scoreCommand('--preset', preset));
      expect(spec, preset).toBeDefined();
      expect(Number.isNaN(spec.reps ?? 0), `${preset} produced NaN reps`).toBe(false);
    }
  });

  it('defaults to classic-hiit when given nothing', () => {
    const spec = specFor(scoreCommand());
    expect(num(spec.reps)).toBeGreaterThan(0);
    expect(num(spec.work)).toBeGreaterThan(0);
  });

  it('honours ad-hoc numbers over a preset', () => {
    const spec = specFor(scoreCommand('--preset', 'sprint-30-15', '-r', '3', '-w', '30', '-R', '15'));
    expect(num(spec.reps)).toBe(3);
    expect(num(spec.work)).toBe(30);
    expect(num(spec.rest)).toBe(15);
  });

  it('builds a timeline from any preset', () => {
    // The reason this matters: the section map is what `itm score` prints, so a
    // spec that parses but does not build turns the command into a stack trace.
    for (const preset of PRESET_NAMES) {
      const timeline = buildTimeline(specFor(scoreCommand('--preset', preset)));
      expect(timeline.segments.length, preset).toBeGreaterThan(0);
      expect(Number.isNaN(num(timeline.totalSec)), `preset produced a NaN duration`).toBe(false);
      expect(num(timeline.totalSec), preset).toBeGreaterThan(0);
    }
  });
});