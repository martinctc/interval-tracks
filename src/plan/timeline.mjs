import { Rat, wholeMultipleCount } from '../util/rational.mjs';
import { resolveTempo } from './snap.mjs';

/**
 * The single source of truth for all time arithmetic (AGENTS.md).
 *
 * Nothing else in the project computes seconds. Music generation, bell
 * placement, voice placement and the cue sheet all read the structures built
 * here. Every duration is an exact rational.
 */

const CUE_KINDS = {
  INTRO: 'intro',
  COUNTDOWN: 'countdown',
  WORK_START: 'workStart',
  INTERVAL_MIDPOINT: 'intervalMidpoint',
  WORK_END: 'workEnd',
  FINAL_ROUND: 'finalRound',
  TRACK_HALFWAY: 'trackHalfway',
  OUTRO: 'outro',
};

export { CUE_KINDS };

/**
 * Where the per-interval midpoint ping falls (D4). Distinct from trackHalfway,
 * which is progress through the workout rather than position within an interval.
 */
function midpointOffset(work, halfway) {
  if (halfway === 'off') return null;
  if ('sec' in halfway) {
    const offset = halfway.sec;
    if (offset.gte(work)) return { offset: work, collides: true };
    return { offset, collides: false };
  }
  return { offset: work.mul(Rat.of(halfway.frac)), collides: false };
}

export function buildTimeline(spec) {
  const { reps, work, rest, cues } = spec;
  const tempo = resolveTempo(spec);
  const diagnostics = [];

  // snapTempo may round lead-in and cool-down to whole bars so that the whole
  // timeline sits on the bar grid (D5). Use its values, not the raw spec's, and
  // report what moved.
  const leadIn = tempo.leadIn ?? spec.leadIn;
  const coolDown = tempo.coolDown ?? spec.coolDown;
  for (const adjustment of tempo.adjustments ?? []) {
    diagnostics.push({
      level: 'warn',
      code: `${adjustment.field}-adjusted-for-bars`,
      message:
        `${adjustment.field} was requested as ${adjustment.requested.toString()}s but that is not a whole number of ` +
        `${adjustment.barSeconds.toString()}s bars at ${tempo.bpm.toString()} BPM, so it was changed to ` +
        `${adjustment.using.toString()}s (${wholeMultipleCount(adjustment.using, adjustment.barSeconds)} bars). ` +
        'Without this, every later interval boundary would sit off the bar line.',
    });
  }

  const hasRest = rest.isPositive();
  const hasLeadIn = leadIn.isPositive();
  const hasCoolDown = coolDown.isPositive();

  // ---- segments -----------------------------------------------------------
  const segments = [];
  let cursor = Rat.zero();
  const push = (kind, rep, duration) => {
    const segment = {
      id: `${kind}-${rep}`,
      kind,
      rep,
      index: segments.length,
      startSec: cursor,
      endSec: cursor.add(duration),
      durationSec: duration,
    };
    segments.push(segment);
    cursor = cursor.add(duration);
    return segment;
  };

  if (hasLeadIn) push('leadIn', 0, leadIn);
  for (let rep = 1; rep <= reps; rep++) {
    push('work', rep, work);
    // No rest segment after the final work interval, and none at all when the
    // workout is continuous (rest === 0).
    if (hasRest && rep < reps) push('rest', rep, rest);
  }
  if (hasCoolDown) push('coolDown', 0, coolDown);

  const totalSec = cursor;
  const workSpans = segments.filter((s) => s.kind === 'work');
  const restSpans = segments.filter((s) => s.kind === 'rest');

  // ---- boundaries ---------------------------------------------------------
  // Sorted, de-duplicated times at which something changes. Used to give every
  // cue a deadline, so phrase selection can ask how much room a slot has.
  const boundaries = [...new Set([...segments.map((s) => s.startSec.toString()), totalSec.toString()])]
    .map((s) => Rat.of(s))
    .sort((a, b) => a.cmp(b));

  const deadlineAfter = (atSec) => boundaries.find((b) => b.gt(atSec)) ?? totalSec;

  // ---- cues ---------------------------------------------------------------
  const cuesOut = [];
  const addCue = (kind, atSec, extra = {}) => {
    cuesOut.push({
      id: `${kind}-${cuesOut.length}`,
      kind,
      atSec,
      deadline: deadlineAfter(atSec),
      rep: extra.rep ?? null,
      total: reps,
      ...extra,
    });
  };

  const barPos = (atSec) => atSec.div(tempo.barSeconds);

  if (cues.intro) {
    addCue(CUE_KINDS.INTRO, Rat.zero(), { barPos: barPos(Rat.zero()) });
    if (!hasLeadIn) {
      diagnostics.push({
        level: 'warn',
        code: 'intro-overlaps-work',
        message:
          'the intro is spoken at t=0 but there is no lead-in, so it will overlap the first work bell. ' +
          'Use --lead-in 5 (or more) to give it room.',
      });
    }
  }

  if (cues.countdown && hasLeadIn) {
    const beeps = Math.min(3, leadIn.floor());
    for (let ordinal = beeps; ordinal >= 1; ordinal--) {
      const at = leadIn.sub(Rat.of(ordinal));
      if (at.lte(0)) continue;
      addCue(CUE_KINDS.COUNTDOWN, at, { ordinal, barPos: barPos(at) });
    }
    if (beeps < 3) {
      diagnostics.push({
        level: 'info',
        code: 'short-lead-in',
        message: `lead-in is ${leadIn.toString()}s, so only ${beeps} countdown beep(s) fit; 3 needs at least 3s.`,
      });
    }
  }

  const mid = midpointOffset(work, spec.halfway);
  if (cues.midpoint && mid && mid.collides) {
    diagnostics.push({
      level: 'warn',
      code: 'halfway-outside-work',
      message:
        `halfway offset ${mid.offset.toString()}s is not inside the ${work.toString()}s work interval, ` +
        'so the midpoint ping was dropped. Use { frac } or a smaller { sec }.',
    });
  }

  workSpans.forEach((span, i) => {
    const rep = span.rep;
    if (cues.boundary) addCue(CUE_KINDS.WORK_START, span.startSec, { rep, barPos: barPos(span.startSec) });
    if (cues.midpoint && mid && !mid.collides) {
      const at = span.startSec.add(mid.offset);
      addCue(CUE_KINDS.INTERVAL_MIDPOINT, at, { rep, barPos: barPos(at), offset: mid.offset });
    }
    if (cues.boundary) addCue(CUE_KINDS.WORK_END, span.endSec, { rep, barPos: barPos(span.endSec) });

    // D4: progress through the workout, not position within an interval.
    // Place it on the boundary after floor(reps/2) completed rounds, which is
    // the closest whole-round boundary to the true halfway point.
    const roundsCompletedAtThisStart = i;
    const halfwayRepIndex = Math.floor(reps / 2);
    const isFinal = rep === reps;
    const halfwayCue = (i === halfwayRepIndex && reps >= 2) ?? false;
    const halfwayIsAlsoFinal = halfwayCue && isFinal;
    if (cues.progress && halfwayCue && !halfwayIsAlsoFinal) {
      addCue(CUE_KINDS.TRACK_HALFWAY, span.startSec, { rep, barPos: barPos(span.startSec), roundsCompleted: roundsCompletedAtThisStart });
    }
    if (cues.progress && isFinal && rep > 1) {
      addCue(CUE_KINDS.FINAL_ROUND, span.startSec, { rep, barPos: barPos(span.startSec) });
    }
  });

  if (cues.outro && workSpans.length) {
    const last = workSpans[workSpans.length - 1];
    addCue(CUE_KINDS.OUTRO, last.endSec, { rep: last.rep, barPos: barPos(last.endSec) });
  }

  cuesOut.sort((a, b) => a.atSec.cmp(b.atSec) || a.id.localeCompare(b.id));

  return {
    spec,
    tempo,
    totalSec,
    segments,
    workSpans,
    restSpans,
    boundaries,
    cues: cuesOut,
    diagnostics,
    // Convenient roll-ups for the dry-run summary.
    counts: {
      workCues: cuesOut.filter((c) => c.kind === CUE_KINDS.WORK_START).length,
      midpointCues: cuesOut.filter((c) => c.kind === CUE_KINDS.INTERVAL_MIDPOINT).length,
      workEndCues: cuesOut.filter((c) => c.kind === CUE_KINDS.WORK_END).length,
    },
  };
}

/**
 * Place a spoken clip so it *finishes* just before a boundary, rather than
 * starting at it.
 *
 * Anchoring a cue to the start of a rest is the natural thing to write and the
 * wrong thing to ship: the listener hears it as soon as the work bell stops, so
 * it reads as commentary on the rest they are already in rather than as a cue
 * for the round about to start. Anchored to the tail it becomes the thing you
 * hear just before the bell, which is what it was for.
 *
 * `durationSec` is a float because speech length is estimated, so the anchor is
 * inexact even though the boundaries it is measured against are rationals. It is
 * still exact in the only direction that matters: the clip never crosses the
 * boundary, and never starts before the rest begins.
 */
export const TAIL_ANCHOR_GAP_SEC = 1.5;

export function anchorToTail(startSec, deadlineSec, durationSec, gapSec = TAIL_ANCHOR_GAP_SEC) {
  const start = Rat.of(startSec);
  const deadline = Rat.of(deadlineSec);
  const latest = deadline.sub(Rat.of(gapSec)).sub(Rat.of(String(durationSec)));
  return latest.gt(start) ? latest : start;
}

/** Format seconds for display: exact when it matters, otherwise 3dp. */
export function formatSeconds(value, { exact = false } = {}) {
  const rat = Rat.of(value);
  if (exact) return rat.toString();
  const n = rat.toNumber();
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

export function formatClock(value) {
  const total = Rat.of(value).toNumber();
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return `${minutes}:${seconds.toFixed(2).padStart(5, '0')}`;
}