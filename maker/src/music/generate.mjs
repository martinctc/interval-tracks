import { Rat, wholeMultipleCount } from '../util/rational.mjs';
import { techno } from './styles/techno.mjs';
import { house } from './styles/house.mjs';
import { dnb } from './styles/dnb.mjs';
import { houseChill } from './styles/house_chill.mjs';
import { darkDubstepDnb } from './styles/dark_dubstep_dnb.mjs';
import { SECTION_KINDS } from './styles/common.mjs';

/**
 * Timeline -> Strudel code.
 *
 * One cycle is one bar, so `setcpm(BPM / 4)` fixes the grid and the arrangement
 * can be written bar by bar. Everything here works in whole bars, which is
 * guaranteed by P1's snapping: every interval boundary is a bar line, so no
 * arrangement change ever lands mid-bar.
 *
 * Rather than emitting per-bar source for a whole workout, runs of identical
 * bars collapse into a single `replicate(n)`. A 12-minute techno track is 768
 * bars; without this the generated code would be tens of kilobytes of repeated
 * pattern.
 */

export const STYLES = { techno, house, dnb, 'house-chill': houseChill, 'dark-dubstep-dnb': darkDubstepDnb };

/** How many bars at the end of a rest become a build rather than plain relief. */
export const BUILD_BARS = 2;

/**
 * How often the bassline rotates. Every bar sounds mechanical in long sections
 * and balloons the generated code; every four bars is how it is actually played.
 */
export const VARY_EVERY_BARS = 4;

export function getStyle(name) {
  const style = STYLES[name];
  if (!style) throw new Error(`unknown style "${name}". Available: ${Object.keys(STYLES).join(', ')}`);
  return style;
}

/**
 * Split the timeline's segments into bar-aligned runs of arrangement sections.
 *
 * @returns {Array<{kind: string, bars: number, segments: object[]}>}
 */
export function planSections(timeline) {
  const barSeconds = timeline.tempo.barSeconds;
  const { segments } = timeline;
  const barsIn = (segment) => wholeMultipleCount(segment.durationSec, barSeconds);

  const runs = [];
  let barCursor = 0;
  const push = (kind, bars, segments) => {
    if (bars <= 0) return;
    runs.push({ kind, bars, segments, startBar: barCursor, endBar: barCursor + bars });
    barCursor += bars;
  };

  // The lead-in is the intro.
  for (const segment of segments) {
    const bars = barsIn(segment);
    if (segment.kind === 'leadIn') {
      push('intro', bars, [segment]);
    } else if (segment.kind === 'work') {
      // The first bar of work is the drop; the rest is the body.
      push('drop', 1, [segment]);
      if (bars > 1) push('work', bars - 1, [segment]);
    } else if (segment.kind === 'rest') {
      // The last BUILD_BARS of a rest build toward the next interval.
      const buildBars = Math.min(BUILD_BARS, bars);
      const reliefBars = bars - buildBars;
      push('relief', reliefBars, [segment]);
      push('build', buildBars, [segment]);
    } else if (segment.kind === 'coolDown') {
      push('outro', bars, [segment]);
    }
  }
  return runs;
}

/** Join a section's parts into a single Strudel expression. */
export function sectionSource(style, kind, ctx, sampleMap) {
  const { drums = [], bass = [], chords = [] } = style.section(kind, ctx);
  const parts = [
    ...drums,
    ...bass,
    ...chords,
  ].filter(Boolean);
  if (!parts.length) return null;

  const body = parts.length === 1 ? parts[0] : `stack(${parts.join(', ')})`;
  // `.room()` gives the mix space; without it everything sounds bone dry.
  return `${body}.room(${kind === 'work' || kind === 'drop' ? 0.3 : 0.2})`;
}

/**
/**
 * Generate the Strudel program.
 *
 * `fromBar` / `toBar` restrict the output to a window of bars. This is not an
 * optimisation but a correctness requirement: rendering the whole workout's
 * pattern and asking for 11 cycles does not work, because `replicate()` expands
 * the entire arrangement eagerly and `queryArc` then hands back every hap in it
 * (measured: 15,681 haps for an 11-cycle slice of a 195-bar track). Everything
 * outside the slice then gets scheduled into the OfflineAudioContext, which is
 * where the quadratic cost comes from - a slice that should take 4 s took 530 s.
 * Generating per slice keeps the pattern to exactly the bars being rendered.
 *
 * @param {object} timeline from buildTimeline()
 * @param {object} options
 * @param {Record<string,string>} options.samples  sound id -> local filename
 * @param {number} [options.fromBar] inclusive
 * @param {number} [options.toBar]   exclusive
 * @param {Record<string,string|string[]|Function>} [options.sources]
 *        section kind -> source, or to a phrase of one source per bar
 * @returns {{ code: string, sections: Array, bars: number, style: string }}
 */
export function generateMusic(timeline, { samples = {}, seed = 1, fromBar = 0, toBar = null, sources = null } = {}) {
  const style = getStyle(timeline.spec.style);
  const { bpm, barSeconds } = timeline.tempo;

  /**
   * Unquoted keys and single-quoted values. Both matter: Strudel's mini-notation
   * parser rejects a quoted key ("Unexpected string") and mishandles
   * double-quoted values inside the object literal.
   */
  const sampleEntries = Object.entries(samples)
    .map(([id, file]) => `${id}: '${file}'`)
    .join(', ');
  // No baseUrl argument. A string starting with "/" is a parse error in
  // mini-notation, and the two-argument form of samples() throws. The names are
  // served from the drum cache as same-origin files instead.
  const sampleStmt = `samples({${sampleEntries}})`;

  const allRuns = planSections(timeline);
  const totalBars = allRuns.reduce((sum, run) => sum + run.bars, 0);
  const windowEnd = toBar === null ? totalBars : Math.min(toBar, totalBars);

  // Clip the runs to the requested bar window.
  const runs = allRuns.filter((run) => run.endBar > fromBar && run.startBar < windowEnd);

  /**
   * One chunk per bar, every chunk exactly one cycle, joined with cat().
   *
   * Emitting a whole section run as one chunk means mixing 1-, 2-, 6- and 23-bar
   * spans in the same expression, and the combinator then has to reconcile them.
   * It does not. With stack() a 2-bar build's second bar renders at the first
   * bar's time; with slowcat() the work section scatters instead (bars measured
   * 0.29 then 0.17). Uniform one-cycle chunks leave nothing to reconcile.
   *
   * Cost: the replicate() collapsing is gone, so the code is longer. That is not
   * the constraint it was - haps come from the steps inside a bar, not from the
   * number of bars - and slices render in ~1.4 s either way.
   */
  const bars = [];
  for (const run of runs) {
    // Bar indices are absolute, so a bar's material never depends on which slice
    // it happens to land in.
    const from = Math.max(fromBar, run.startBar);
    const to = Math.min(windowEnd, run.endBar);
    for (let bar = from; bar < to; bar++) {
      const ctx = {
        barIndex: bar,
        barInSection: bar - run.startBar,
        barsInSection: run.bars,
        // Rotation advances every VARY_EVERY_BARS, not every bar.
        degree: Math.floor(bar / VARY_EVERY_BARS),
        seedIndex: bar,
      };
      // A hand-authored source wins outright. Its `barInSection` is what lets one
      // written section differ per bar without being rewritten per bar.
      const source = sources?.[run.kind] ?? sectionSource(style, run.kind, ctx, samples);
      const resolved = resolveSource(source, ctx);
      // A bar that resolves to nothing still has to occupy a cycle, or every
      // later bar in the track shifts by one and the music drifts off the
      // timeline's boundaries.
      bars.push(resolved || 'silence');
    }
  }
  const chunks = bars;

  /**
   * Lay the bars out end to end. Every chunk is one cycle, so cat() splitting a
   * cycle evenly is exactly what is wanted here.
   */
  const arrangement = chunks.length ? `cat(${chunks.join(',\n       ')})` : 'silence';
  /**
   * Shift the window to its absolute bar position.
   *
   * A windowed pattern puts its bars at cycles 0..(toBar-fromBar), but the
   * renderer queries it at the slice's absolute cycles, tens of bars later.
   * `late` takes cycles and one cycle is one bar, so the shift is exact and
   * costs no arithmetic. Without it queryArc tiles the pattern to fill the
   * window - measured 120 haps where 62 belonged - and the slice comes out
   * louder and denser than the same bars rendered whole.
   */
  const positioned = fromBar > 0 ? `${arrangement}.late(${fromBar})` : arrangement;

  const code = [
    `setcpm(${bpm.toString()} / 4)`,
    sampleStmt,
    positioned,
  ].join('\n');

  return {
    code,
    style: style.name,
    bpm: bpm.toString(),
    barSeconds: barSeconds.toString(),
    bars: Math.max(0, windowEnd - fromBar),
    totalBars,
    fromBar,
    toBar: windowEnd,
    sections: runs.map((r) => ({ kind: r.kind, bars: r.bars, startBar: r.startBar })),
  };
}

export { SECTION_KINDS, Rat };

/**
 * Resolve one bar's source.
 *
 * Three shapes are accepted, because a score file is text but the generator is
 * also used directly by the tests and the renderer:
 *   - a string: the same bar every time.
 *   - a function of the bar context: the bar is written out per bar.
 *   - an array of strings: a phrase. The bars cycle, and the phrase restarts
 *     at each run of the section, so a drop bar is always the phrase's first
 *     bar.
 */
function resolveSource(source, ctx) {
  if (typeof source === 'function') return source(ctx);
  if (Array.isArray(source)) {
    if (!source.length) return null;
    return source[ctx.barInSection % source.length];
  }
  return source;
}
