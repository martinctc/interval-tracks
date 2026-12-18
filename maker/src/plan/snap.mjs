import { Rat, greatestCommonMeasure, isWholeMultipleOf, wholeMultipleCount } from '../util/rational.mjs';
import { STYLES, NOMINAL_BPM } from './styles.mjs';

/**
 * Derive a tempo at which the whole workout lands on bar lines (D5), so every
 * interval boundary coincides with a bar boundary.
 *
 * The algebra:
 *
 *   Let g be the greatest common measure of the durations that must divide the
 *   bar, so that each is g times a coprime integer. Any bar length that divides
 *   all of them must be L = g / k for an integer k. Then each duration is a
 *   whole number of bars (q * k of them), and BPM = 240 / L = 240k / g.
 *
 *   For work=45, rest=15 that gives g=15, and every valid tempo is a multiple of
 *   16: L=15/8=1.875s (k=8) is 128 BPM with 24 bars of work and 8 of rest, while
 *   k=9 gives L=5/3s, 144 BPM, 27 bars. Which one is used depends on the style's
 *   range and target, not on the arithmetic alone -- techno takes 144.
 *
 * BPM is a rational, not necessarily an integer: a fractional g can make 240k/g
 * non-integral, so all comparisons go through Rat.
 *
 * Two candidate sets are searched, in priority order:
 *
 *   1. g over work + rest + leadIn + coolDown. If any tempo in range divides all
 *      four, the entire timeline sits on the bar grid and nothing needs adjusting.
 *   2. g over work + rest only. The fallback. Lead-in and cool-down are then
 *      *not* guaranteed whole bars, which would shift every later boundary off
 *      the grid by a fixed fraction of a bar - so they are rounded to the nearest
 *      whole bar and the adjustment is reported.
 */

/** Guard against a pathological g producing an enormous search. */
const MAX_CANDIDATES = 4096;

function gcmOfPositive(values) {
  const positive = values.filter((v) => v.isPositive());
  if (positive.length === 0) throw new RangeError('greatest common measure needs at least one positive value');
  return positive.reduce((acc, v) => greatestCommonMeasure(acc, v));
}

const absent = (v) => v === null || v === undefined || !v.isPositive();
const alignedWith = (value, barSeconds) => absent(value) || isWholeMultipleOf(value, barSeconds);

/** Round a duration to the nearest whole number of bars (minimum 1 bar). */
function roundToBars(value, barSeconds) {
  if (absent(value)) return null;
  const bars = value.div(barSeconds);
  const rounded = Math.max(1, Math.round(bars.toNumber()));
  return barSeconds.mul(Rat.of(rounded));
}

/** All k in the style's BPM range that yield a bar length dividing `g`. */
function searchCandidates({ g, minBpm, maxBpm, targetBpm, leadIn, coolDown, bpmTolerance }) {
  // k must satisfy minBpm <= 240k/g <= maxBpm
  const kLo = Rat.of(minBpm).mul(g).div(240).ceil();
  const kHi = Rat.of(maxBpm).mul(g).div(240).floor();
  if (kHi < kLo) return null;
  if (kHi - kLo + 1 > MAX_CANDIDATES) {
    throw new Error(
      `bar-snap search space of ${kHi - kLo + 1} candidates is too large; a greatest common measure of ${g}s is unusual`
    );
  }

  const candidates = [];
  for (let k = kLo; k <= kHi; k++) {
    const barSeconds = g.div(k);
    candidates.push({
      k,
      barSeconds,
      bpm: Rat.of(240).div(barSeconds),
      cost: Rat.of(240).div(barSeconds).sub(targetBpm).abs(),
      allWhole: alignedWith(leadIn, barSeconds) && alignedWith(coolDown, barSeconds),
    });
  }

  // Closest to the style target wins. Among equally acceptable candidates,
  // prefer one that also aligns lead-in and cool-down.
  const withinTolerance = candidates.filter((c) => c.cost.lte(bpmTolerance));
  const pool = (withinTolerance.length ? withinTolerance : candidates).sort((a, b) => a.cost.cmp(b.cost));
  return pool.find((c) => c.allWhole) ?? pool[0];
}

function result({ snapped, reason, bpm, barSeconds, work, rest, leadIn, coolDown, k = null, adjustments = [] }) {
  const barsOf = (v) => (absent(v) ? null : v.div(barSeconds));
  const workBars = barsOf(work);
  const restBars = barsOf(rest);
  const leadInBars = barsOf(leadIn);
  const coolDownBars = barsOf(coolDown);
  const whole = (r) => r !== null && r.isInteger() && r.isPositive();
  const ok = (r) => r === null || whole(r);

  return {
    snapped,
    reason,
    k,
    bpm,
    barSeconds,
    // The durations actually in force. These may differ from the requested
    // values when lead-in or cool-down were rounded to whole bars, so the
    // timeline must build from these rather than from the spec.
    work,
    rest,
    leadIn,
    coolDown,
    workBars,
    restBars,
    leadInBars,
    coolDownBars,
    /** D5's guarantee: work and rest both land on bar lines. */
    aligned: whole(workBars) && ok(restBars),
    /** Stronger: the entire timeline sits on the grid. */
    fullyAligned: whole(workBars) && ok(restBars) && ok(leadInBars) && ok(coolDownBars),
    /** Lead-in / cool-down rounded to whole bars, when that was necessary. */
    adjustments,
  };
}

/**
 * @returns tempo info, including `adjustments` describing any lead-in or
 * cool-down that had to move to keep the whole timeline on the bar grid.
 */
export function snapTempo({ work, rest, leadIn, coolDown, style = 'techno', bpmTolerance = 6 }) {
  const styleMeta = STYLES[style] ?? STYLES.techno;

  if (styleMeta.targetBpm === null) {
    // bells-only has no music engine, so there is no tempo to snap to. A nominal
    // bar keeps the timeline arithmetic well-defined.
    const bpm = Rat.of(NOMINAL_BPM);
    const barSeconds = Rat.of(240).div(bpm);
    return result({
      snapped: false,
      reason: `style "${style}" has no music engine, so there is no tempo to snap to`,
      bpm,
      barSeconds,
      work,
      rest,
      leadIn,
      coolDown,
    });
  }

  const [minBpm, maxBpm] = styleMeta.bpmRange;
  const targetBpm = Rat.of(styleMeta.targetBpm);
  const continuous = absent(rest);

  // rest === 0 is continuous work (EMOM-style): no second constraint, so the bar
  // only has to divide work.
  const gWorkRest = gcmOfPositive([work, rest]);
  const gAll = gcmOfPositive([work, rest, leadIn, coolDown]);

  const common = { minBpm, maxBpm, targetBpm, leadIn, coolDown, bpmTolerance };
  const full = searchCandidates({ g: gAll, ...common });
  const partial = searchCandidates({ g: gWorkRest, ...common });

  const chosen = full ?? partial;

  if (!chosen) {
    // Documented edge case: work=50, rest=7 gives g=1, so every valid tempo is a
    // multiple of 240 BPM and none is musically usable.
    return result({
      snapped: false,
      reason:
        `no tempo in ${minBpm}-${maxBpm} BPM makes ${work}s work${continuous ? '' : ` and ${rest}s rest`} a whole number of bars ` +
        `(the greatest common measure is ${gWorkRest}s, so valid tempi are multiples of ${(240 / gWorkRest.toNumber()).toFixed(2)} BPM). ` +
        `Falling back to the ${styleMeta.label} default of ${styleMeta.targetBpm} BPM, with boundaries off the bar line.`,
      bpm: targetBpm,
      barSeconds: Rat.of(240).div(targetBpm),
      work,
      rest,
      leadIn,
      coolDown,
    });
  }

  // Lead-in and cool-down only need rounding when we fell back to the
  // work+rest-only search, or when even that does not divide them.
  const adjustments = [];
  let effectiveLeadIn = leadIn;
  let effectiveCoolDown = coolDown;

  if (!chosen.allWhole) {
    for (const [field, current] of [
      ['leadIn', leadIn],
      ['coolDown', coolDown],
    ]) {
      if (absent(current)) continue;
      const rounded = roundToBars(current, chosen.barSeconds);
      if (!rounded.eq(current)) {
        adjustments.push({ field, requested: current, using: rounded, barSeconds: chosen.barSeconds });
        if (field === 'leadIn') effectiveLeadIn = rounded;
        else effectiveCoolDown = rounded;
      }
    }
  }

  const adjustmentNote = adjustments.length
    ? ` Lead-in/cool-down rounded to whole bars (${adjustments.map((a) => `${a.field} ${a.using.toString()}s`).join(', ')}) to keep the whole timeline on the grid.`
    : '';

  return result({
    snapped: true,
    reason:
      `bar length ${chosen.barSeconds.toString()}s divides work (${wholeMultipleCount(work, chosen.barSeconds)} bars)` +
      `${continuous ? '' : ` and rest (${wholeMultipleCount(rest, chosen.barSeconds)} bars)`}; ` +
      `${chosen.bpm.toString()} BPM is ${chosen.cost.toNumber().toFixed(1)} from the ${styleMeta.targetBpm} BPM target.` +
      adjustmentNote,
    k: chosen.k,
    bpm: chosen.bpm,
    barSeconds: chosen.barSeconds,
    work,
    rest,
    leadIn: effectiveLeadIn,
    coolDown: effectiveCoolDown,
    adjustments,
  });
}

/**
 * Honour an explicit --bpm override. Boundaries generally no longer land on bar
 * lines, so this always reports snapped:false with a reason (D5). No adjustment
 * is made: the user asked for this tempo and these durations.
 */
export function forcedTempo({ work, rest, leadIn, coolDown, bpm, reasonOverride = null }) {
  const bpmRat = Rat.of(bpm);
  const barSeconds = Rat.of(240).div(bpmRat);
  const workBars = work.div(barSeconds);
  const restBars = absent(rest) ? null : rest.div(barSeconds);
  const drift = !workBars.isInteger() || (restBars !== null && !restBars.isInteger());
  return result({
    snapped: false,
    reason:
      reasonOverride ??
      (drift
        ? `--bpm ${bpmRat.toString()} was forced, so interval boundaries fall off the bar line ` +
          `(work is ${workBars.toString()} bars, rest is ${restBars?.toString() ?? 'n/a'} bars)`
        : `--bpm ${bpmRat.toString()} was forced and happens to align, but is not the snapped tempo`),
    bpm: bpmRat,
    barSeconds,
    work,
    rest,
    leadIn,
    coolDown,
  });
}

/** Resolve the tempo for a spec: the --bpm override if present, otherwise snap. */
export function resolveTempo(spec) {
  if (spec.bpm !== undefined) return forcedTempo(spec);
  if (!spec.snap) {
    const styleMeta = STYLES[spec.style] ?? STYLES.techno;
    const bpm = styleMeta.targetBpm ?? NOMINAL_BPM;
    return forcedTempo({
      work: spec.work,
      rest: spec.rest,
      leadIn: spec.leadIn,
      coolDown: spec.coolDown,
      bpm,
      reasonOverride: `--snap was disabled, so the ${styleMeta.label} default of ${bpm} BPM is used unaligned`,
    });
  }
  return snapTempo(spec);
}