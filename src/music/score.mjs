/**
 * The music as text.
 *
 * The generator produces the same thing internally - one Strudel source per
 * section kind - but only ever as a finished string. This makes that intermediate
 * a real, editable artefact: `itm score` prints it, you edit it, `itm render
 * --score` plays it.
 *
 * The point is that the arrangement stops being a side effect of the timeline.
 * Six sections, written once, is a small enough surface to hold in your head and
 * to change on purpose - which matters, because the generated versions of house
 * and dnb were indistinguishable from techno by ear.
 *
 * Section sources are ordinary Strudel, not a new notation. `~` is a rest, a
 * mini-notation string is a cycle (one bar), and gain takes a linear multiplier,
 * so write `db(-12)` rather than `-12` - see `db()` in styles/common.mjs.
 */

import { getStyle, SECTION_KINDS, VARY_EVERY_BARS, planSections, sectionSource } from './generate.mjs';

export const SCORE_HEADER = `# itm music score - edit this and render it with: itm render --score <this file>
#
# One block per section kind. A block is a phrase: one or more bars, written one
# per group and separated by a line holding only "|". Each group is one bar
# (one cycle) and the groups cycle across the section, so a two-bar groove
# written as two groups plays bar 1, bar 2, bar 1, bar 2... The phrase restarts
# at each run of the section, so the drop bar and the first work bar are bar 1.
#
# A line ending in "*" plays in every bar of the phrase - the drums, usually.
# Every other line belongs to the group it is written in.
#
# A group is one cycle, so a line must fit in one bar. A pattern that spans more
# than one cycle is frozen on its first cycle: note("<a1 g1>") plays a1 forever
# and never reaches g1. Write the alternation as two groups instead.
#
# The blocks are laid over the timeline, so you are writing the music, not the
# arrangement code.
#
# Kind meanings: intro before the first work, drop the first bar of work,
# work every other work bar, relief rest, build the last bars of rest,
# outro the cool-down tail.
#
# Vocabulary, each line below verified to parse and render in this harness:
#   samples   bd cp hh oh rim perc        the dirt pack; declared for you
#             bank("TR909") switches the drums to the 909 kit - declare the bank
#             on a style (see banks in src/music/styles/*.mjs); a score file cannot
#             fetch one, so only banks the style already resolves will sound
#   waves     sine sawtooth square triangle supersaw pulse noise
#   melody    note("c3 e3 g3")   n("0 2 4").scale("c4:minor")   chord("<Cmin7>")
#             note("c3 e3").add(12)        transpose; .root() does not exist
#   rhythm    euclid(3,8)  .ply(2)  .off(1/8, x => x.fast(2))
#             sometimesBy(0.3, x => x.fast(2))   seq([...])  slowcat(...)
#   filters   .lpf(hz) .hpf(hz) .bpf(hz) .resonance(n) .lpenv(n)
#   envelope  .attack(s) .decay(s) .sustain(v) .release(s)
#   space     .room(0..1) .pan(0..1) .gain(v) .shape(0..1) .speed(n)
#   fx        .distort(n) .delay(0..1) .delaytime(s) .delayfeedback(0..1)
#             .tremolo(n) .vowel("<a e i>")
#
# Three traps, all measured:
#   gain takes a linear multiplier, so write db(-12) for -12 dB. A negative
#   number there is a 12x amplification: it clips and gets louder, not quieter.
#   .off() and sometimesBy() take a function. .off(1/8, x => x.fast(2)), not
#   .off(1/8, x.fast(2)) - the second form fails with "t is not a function".
#   .crush() .coarse() .chorus() .roomsize() parse but do nothing in this
#   engine, and .voicing() renders silence. .shape() and .distort() raise the
#   level a lot, so a driven part can clip: check with spike/p4-levels.mjs.
#   arp() and .cutoff() are not usable here; superimpose() needs a different
#   signature than the docs show. Check with itm render --dry-run before a full
#   render if you use anything not listed above.
#
# A group may be several lines; each becomes its own layer.
#
# A score may also state the key it plays in, which the card then shows:
#   # key: A minor
#
`;

/**
 * The default arrangement for a style, as text.
 *
 * Emitted with the same sectionSource() the generator uses, so what is printed
 * is what is currently rendered - not an approximation of it. The template
 * placeholder is left in for the values that vary per bar, because a score file
 * has no way to express "rotate every 4 bars" without becoming a program.
 */
export function defaultScore(styleName = 'techno') {
  const style = getStyle(styleName);
  const blocks = [];

  for (const kind of SECTION_KINDS) {
    const ctx = { barIndex: 4, barInSection: 1, barsInSection: 8, degree: 1, seedIndex: 4 };
    const source = sectionSource(style, kind, ctx, {});
    blocks.push(`# ${kind} - ${describe(kind)}`);
    blocks.push(`[${kind}]`);
    // The rotation is inlined as the concrete value for the context above.
    blocks.push(untemplate(source));
    blocks.push('');
  }

  return `${SCORE_HEADER}\n${blocks.join('\n')}\n`;
}

function describe(kind) {
  return {
    intro: 'before the first work interval',
    build: 'the last bars of a rest, ramping into the next work interval',
    work: 'every other bar of a work interval',
    drop: 'the first bar of a work interval',
    relief: 'during rest',
    outro: 'the cool-down tail',
  }[kind];
}

/** Replace the rotating values with the ones the reference context produced. */
function untemplate(source) {
  if (!source) return '# (silent in this style)';
  return source
    .split('\n')
    .map((line) => `  ${line.trim().replace(/,$/, '')}`)
    .join('\n');
}

/**
 * Parse a score file into a `{ [kind]: string[] }` map.
 *
 * A missing block means "fall back to the style", so a score file can carry only
 * the sections you want to change. That is the common case: the arrangement is
 * mostly fine and one part needs replacing.
 *
 * Each block is a phrase of one or more bars. A line holding only `|` starts a
 * new bar; the lines of a bar are its layers. A line ending in `*` is a shared
 * layer: it is merged into every bar of the phrase, which is how a drum kit is
 * written once and then varied per bar without repeating it.
 *
 * The result is one source per bar of the phrase, in order. The generator picks
 * the bar for the bar it is laying out, so a two-bar phrase alternates.
 */
export function parseScore(text) {
  /** @type {Map<string, string[][]>} kind -> groups -> lines */
  const blocks = new Map();
  let current = null;
  let lines = [];

  const flush = () => {
    if (current) blocks.get(current).push(lines);
    lines = [];
  };

  for (const raw of String(text).split('\n')) {
    const line = raw.trimEnd();
    const open = /^\s*\[([a-z]+)\]\s*$/.exec(line);
    if (open) {
      flush();
      current = open[1];
      if (!blocks.has(current)) blocks.set(current, []);
      continue;
    }
    if (!current) continue;
    // Comments and blank lines are for the reader, not the renderer.
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    // A bar separator: the next lines are the next bar of the phrase.
    if (trimmed === '|') {
      flush();
      continue;
    }
    lines.push(trimmed);
  }
  flush();

  for (const kind of blocks.keys()) {
    if (!SECTION_KINDS.includes(kind)) {
      throw new Error(`score file has unknown section [${kind}]. Known: ${SECTION_KINDS.join(', ')}`);
    }
  }

  const sources = {};
  for (const [kind, groups] of blocks) {
    // Shared layers are collected across the whole phrase first, so a shared
    // line written in the last bar still reaches the first one.
    const shared = [];
    for (const group of groups) {
      for (const line of group) {
        if (isShared(line)) shared.push(stripShared(line));
      }
    }
    sources[kind] = groups.map((group) => {
      const own = group.filter((line) => !isShared(line));
      return asSource([...shared, ...own]);
    });
  }
  return sources;
}

/** A trailing `*` marks a layer that plays in every bar of the phrase. */
const SHARED = /^(.*\S)\s*\*$/;

function isShared(line) {
  return SHARED.test(line);
}

function stripShared(line) {
  return line.replace(SHARED, '$1');
}

/**
 * The key a score declares, for display.
 *
 * A hand-written score can play in a different key from its style - the house
 * style is D dorian, and the house groove is written in A minor. The generator
 * cannot know that from the music, so the score states it and the card shows it.
 */
export function scoreKey(text) {
  const match = /^\s*#\s*key:\s*(.+?)\s*$/m.exec(String(text));
  return match ? match[1] : null;
}

/**
 * Turn a bar's lines into one expression.
 *
 * generateMusic wraps every section in `stack(...)` at the top level, so a block
 * of two lines joined by a newline becomes `stack(line1\nline2)` - a syntax error
 * whose position points at the second line, naming neither the file nor the
 * section. Layers have to be joined with commas instead.
 */
function asSource(lines) {
  const usable = lines.filter(Boolean);
  if (usable.length === 0) return 'silence';
  if (usable.length === 1) return usable[0];
  return `stack(${usable.join(', ')})`;
}

/**
 * A readable table of where each section falls, so a score file can be checked
 * against the timeline it will be laid over.
 */
export function scoreMap(timeline) {
  const barSec = timeline.tempo.barSeconds.toNumber();
  const runs = planSections(timeline);
  const rows = runs.map((run) => {
    const seconds = run.startBar * barSec;
    return {
      kind: run.kind,
      startBar: run.startBar,
      bars: run.bars,
      seconds,
      times: clock(seconds),
    };
  });
  const kinds = [...new Set(rows.map((r) => r.kind))];
  return { rows, kinds, varyEveryBars: VARY_EVERY_BARS };
}

function clock(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

/** Render the map as fixed-width text. */
export function formatScoreMap(timeline) {
  const { rows } = scoreMap(timeline);
  const lines = [`${'kind'.padEnd(8)}${'bars'.padStart(7)}${'from bar'.padStart(10)}${'at'.padStart(9)}`];
  for (const r of rows) lines.push(`${r.kind.padEnd(8)}${String(r.bars).padStart(7)}${String(r.startBar).padStart(10)}${r.times.padStart(9)}`);
  return lines.join('\n');
}