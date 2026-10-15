import { createRandom } from '../util/random.mjs';
import { buildTokenMap, expandTemplate, templateTokens, capitaliseSentences } from './templates.mjs';
import { phrasesIn } from './catalogue.mjs';
import { CUE_KINDS, anchorToTail } from '../plan/timeline.mjs';
import { DEFAULT_LABEL } from '../plan/schema.mjs';
import { Rat } from '../util/rational.mjs';

/**
 * Decide which phrases are spoken, and where.
 *
 * The brief was "not too chatty", so the default placement policy (D3) is
 * deliberately sparse: bells carry the boundaries and the voice is reserved for
 * things a bell cannot convey. A 12-round track produces roughly 8 spoken clips,
 * not 40.
 *
 * Two rules do the heavy lifting:
 *
 *   1. **A phrase must fit its slot.** Eligibility is checked against the cue's
 *      own window - `minRestSec` from the phrase, and `deadline` from the
 *      timeline - so nothing is ever truncated mid-word. Silence is the correct
 *      answer when nothing fits.
 *   2. **Derived facts are not randomised.** "Two rounds left" is true or false,
 *      not a matter of taste. Progress and round-count phrasing is computed.
 *      Only open-ended encouragement is drawn from the catalogue.
 */

/** Rough spoken duration, used only to decide whether a phrase fits its window. */
export const WORDS_PER_SECOND = 2.6;
export const MAX_SPEECH_SEC = 6;

/**
 * Estimate how long a line takes to say. Deliberately conservative: overestimating
 * drops a usable phrase, underestimating clips it in the render.
 */
export function estimateSpeechSeconds(text) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(MAX_SPEECH_SEC, 0.6 + words / WORDS_PER_SECOND);
}

/** Why a phrase was rejected, for the dry-run explanation. */
export const REJECTIONS = {
  MIN_REST: 'rest too short',
  OUTSIDE_WINDOW: 'no room before the next cue',
  WRONG_REP: 'wrong round',
  AFTER_REP: 'past its last round',
  UNSATISFIED_REQUIRES: 'requirements not met',
  REPEATED: 'already used in this slot',
  NO_CANDIDATES: 'no eligible phrase',
  TOKEN_UNAVAILABLE: 'needs a value this cue does not have',
};

function requiresMet(requires, context) {
  if (!requires) return true;
  return Object.entries(requires).every(([key, want]) => {
    switch (key) {
      case 'rest_gt':
        return context.restSec > Number(want);
      case 'reps_gte':
        return context.total >= Number(want);
      case 'work_gte':
        return context.workSec >= Number(want);
      default:
        // Unknown requirement: refuse rather than silently ignore, so a typo in a
        // user-supplied catalogue cannot quietly widen eligibility.
        return false;
    }
  });
}

/**
 * Filter a category's phrases to those eligible for one cue.
 *
 * @param {object} options
 * @param {object} options.cue      the timeline cue
 * @param {Rat}   options.restSec   length of the rest period this cue sits in, if any
 * @param {number} options.total    total rounds
 * @param {number} options.workSec  work interval length
 * @param {Set}    options.used     phrase ids already used (for no-repeat)
 */
export function eligible({ catalogue, category, cue, restSec, total, workSec, used = new Set(), exclude = new Set(), unavailable = new Set() }) {
  const context = { total, workSec, restSec };
  const rejected = [];

  const keep = phrasesIn(catalogue, category).filter((phrase) => {
    const record = { id: phrase.id, reason: null };
    const reject = (reason) => {
      record.reason = reason;
      rejected.push(record);
      return false;
    };

    // A phrase needing {secs} in, say, an outro slot has no value to fill and must
    // be skipped rather than thrown on.
    if (unavailable.size) {
      const needs = templateTokens(phrase.text).some((token) => unavailable.has(token));
      if (needs) return reject(REJECTIONS.TOKEN_UNAVAILABLE);
    }

    const minRest = Math.max(phrase.minRestSec ?? 0, phrase.categoryMinRestSec ?? 0);
    if (restSec !== null && restSec < minRest) return reject(REJECTIONS.MIN_REST);

    if (phrase.onlyAtRep === 'final' && cue.rep !== total) return reject(REJECTIONS.WRONG_REP);
    if (typeof phrase.onlyAtRep === 'number' && cue.rep !== phrase.onlyAtRep) return reject(REJECTIONS.WRONG_REP);

    if (phrase.notAfterRep !== undefined && cue.rep > phrase.notAfterRep) return reject(REJECTIONS.AFTER_REP);

    if (!requiresMet(phrase.requires, context)) return reject(REJECTIONS.UNSATISFIED_REQUIRES);

    if (used.has(phrase.id) || exclude.has(phrase.id)) return reject(REJECTIONS.REPEATED);

    // Must finish before the next cue.
    if (cue.deadline) {
      const window = cue.deadline.sub(cue.atSec).toNumber();
      const spoken = estimateSpeechSeconds(phrase.text.replace(/\{[^}]*\}/g, 'x'));
      if (spoken > window) return reject(REJECTIONS.OUTSIDE_WINDOW);
    }

    return true;
  });

  return { eligible: keep, rejected };
}

/** Weighted pick without immediate repeats. */
function pickPhrase({ catalogue, category, cue, restSec, total, workSec, used, random, exclude = new Set(), unavailable = new Set() }) {
  const { eligible: candidates, rejected } = eligible({ catalogue, category, cue, restSec, total, workSec, used, exclude, unavailable });

  if (candidates.length === 0) {
    // Second pass: allow a repeat rather than staying silent, because a repeated
    // line is better than no encouragement at all.
    const retry = eligible({ catalogue, category, cue, restSec, total, workSec, used: new Set(), exclude, unavailable });
    if (retry.eligible.length === 0) return { phrase: null, rejected };
    return { phrase: weightedPick(retry.eligible, random), rejected: retry.rejected };
  }
  return { phrase: weightedPick(candidates, random), rejected };
}

function weightedPick(phrases, random) {
  const totalWeight = phrases.reduce((sum, p) => sum + (p.weight ?? 1), 0);
  let ticket = random.next() * totalWeight;
  for (const phrase of phrases) {
    ticket -= phrase.weight ?? 1;
    if (ticket <= 0) return phrase;
  }
  return phrases.at(-1);
}

/**
 * Derived progress phrasing. These are computed facts, so they are not drawn
 * from the catalogue at random.
 */
function progressPhraseFor(cue, total) {
  const remaining = Math.max(0, total - cue.rep);
  const done = Math.max(0, cue.rep - 1);
  if (remaining === 1) return { id: 'derived.remaining_one', text: 'One round to go.' };
  if (remaining === 2) return { id: 'derived.remaining_two', text: 'Two rounds left.' };
  if (remaining === 3) return { id: 'derived.remaining_three', text: 'Three rounds left.' };
  if (remaining <= 5) return { id: 'derived.remaining_n', text: `${remaining} rounds left.` };
  if (done > 0 && remaining > 5) return { id: 'derived.down_more', text: `${done} down, ${remaining} to go.` };
  return { id: 'derived.start', text: `Round ${cue.rep} of ${total}.` };
}

/**
 * Build the full cue plan: every timeline cue gets a signal, and the voice clips
 * that actually get spoken.
 *
 * @param {object} timeline  from buildTimeline()
 * @param {object} catalogue from loadCatalogue()
 * @param {object} options
 * @param {number} options.encouragementEvery  speak encouragement in every Nth
 *   qualifying rest. 3 gives roughly 4 lines across a 12-round track (D3).
 * @param {number} options.seed
 * @returns {{cues: Array, voiceClips: Array, stats: object}}
 */
export function selectPhrases(timeline, catalogue, { encouragementEvery = null, seed = 1, voiceEnabled = true } = {}) {
  const { spec, cues, restSpans, tempo } = timeline;
  const random = createRandom(seed);
  const used = new Set();
  const voiceClips = [];
  const bells = [];
  const notes = [];
  const rejections = [];
  /**
   * Rounds whose work start already carries a fixed spoken cue, and rests that
   * have already been spoken into. Both are used to keep one rest to one line:
   * a rest line is tail-anchored, so anything else at that tail collides with it
   * rather than sitting alongside it.
   */
  const cueAtWorkStart = new Set();
  const spokenRests = new Set();
  const workSec = spec.work.toNumber();
  const everyNthRest = encouragementEvery ?? spec.voice.encouragementEvery ?? 3;

  /** Fill one voice slot from a category, expanding templates against this cue. */
  function fillVoice(cue, category, { restSec = null, exclude = new Set() } = {}) {
    if (!voiceEnabled || !spec.voice.enabled) return null;

    // {secs} is only meaningful where a count is being spoken: the midpoint (time
    // left in this interval) and the countdown (the ordinal itself).
    let secs = null;
    if (cue.kind === CUE_KINDS.INTERVAL_MIDPOINT && cue.deadline) {
      secs = cue.deadline.sub(cue.atSec);
    } else if (cue.kind === CUE_KINDS.COUNTDOWN && cue.ordinal != null) {
      secs = Rat.of(cue.ordinal);
    }

    const values = buildTokenMap({ spec, n: cue.rep, secs });
    const unavailable = new Set(
      Object.entries(values)
        .filter(([, v]) => v === null || v === undefined)
        .map(([k]) => k)
    );

    // When the listener has named the workout, an intro that ignores the label is
    // not doing its job. Excluded during selection rather than after, so the
    // picker chooses among label-bearing phrasings instead of going silent.
    if (category === 'intro' && spec.label !== DEFAULT_LABEL) {
      for (const phrase of phrasesIn(catalogue, 'intro')) {
        if (!templateTokens(phrase.text).includes('label')) exclude.add(phrase.id);
      }
    }

    const { phrase, rejected } = pickPhrase({
      catalogue,
      category,
      cue,
      restSec,
      total: spec.reps,
      workSec,
      used,
      random,
      unavailable,
      exclude,
    });
    if (!phrase) return null;
    if (rejected.length) rejections.push(...rejected.map((r) => ({ ...r, category })));

    const text = capitaliseSentences(expandTemplate(phrase.text, values));
    used.add(phrase.id);
    return {
      cue,
      phrase,
      text,
      category,
      derived: false,
      speechSec: estimateSpeechSeconds(text),
    };
  }

  for (const cue of cues) {
    switch (cue.kind) {
      case CUE_KINDS.INTRO: {
        const clip = fillVoice(cue, 'intro');
        if (clip) voiceClips.push(clip);
        else bells.push({ cue, signal: 'bell', bell: 'introChime' });
        break;
      }

      case CUE_KINDS.COUNTDOWN: {
        // D3: a beep, not speech. Speech over a countdown fights the bell.
        bells.push({ cue, signal: 'bell', bell: 'countdown', ordinal: cue.ordinal });
        break;
      }

      case CUE_KINDS.WORK_START: {
        if (!spec.cues.boundary) break;
        bells.push({ cue, signal: 'bell', bell: 'workStart' });
        // Speech at work start is off by default: the bell already says it.
        if (spec.cues.workStartVoice) {
          const clip = fillVoice(cue, 'workStart');
          if (clip) {
            voiceClips.push(clip);
            cueAtWorkStart.add(cue.rep);
          }
        }
        break;
      }

      case CUE_KINDS.INTERVAL_MIDPOINT: {
        if (!spec.cues.midpoint) break;
        bells.push({ cue, signal: 'bell', bell: 'intervalMidpoint' });
        // D3: the ping is the signal. Speech over it is opt-in only.
        if (spec.cues.midpointVoice) {
          const clip = fillVoice(cue, 'intervalMidpoint');
          if (clip) voiceClips.push(clip);
        }
        break;
      }

      case CUE_KINDS.WORK_END: {
        if (!spec.cues.boundary) break;
        bells.push({ cue, signal: 'bell', bell: 'workEnd' });
        break;
      }

      case CUE_KINDS.TRACK_HALFWAY: {
        if (!spec.cues.progress) break;
        const clip = fillVoice(cue, 'trackHalfway');
        if (clip) {
          voiceClips.push(clip);
          cueAtWorkStart.add(cue.rep);
        }
        break;
      }

      case CUE_KINDS.FINAL_ROUND: {
        if (!spec.cues.progress) break;
        const clip = fillVoice(cue, 'finalRound');
        if (clip) {
          voiceClips.push(clip);
          cueAtWorkStart.add(cue.rep);
        }
        break;
      }

      case CUE_KINDS.OUTRO: {
        const clip = fillVoice(cue, 'outro');
        if (clip) voiceClips.push(clip);
        else bells.push({ cue, signal: 'bell', bell: 'outroChime' });
        break;
      }

      default:
        break;
    }
  }

/**
 * How a rest is spoken into.
 *
 * The first couple of rests get a line whether or not `encouragementEvery` says
 * so, and they get it from the workEnd category rather than encouragement, so it
 * is a round acknowledgement ("First round done.") instead of more pushing.
 * Those early rounds are where a listener is still learning that the bells mean
 * something; after that, silence is the better default (D3).
 */

// Encouragement and derived progress live in the rest periods, chosen after the
// fixed slots so that fixed phrasing cannot be displaced by them, and never in a
// rest that a fixed cue already speaks into.
for (const rest of restSpans) {
    const nextWork = timeline.workSpans.find((w) => w.rep === rest.rep + 1);
    if (!nextWork) continue;

    const restSec = rest.durationSec.toNumber();
    const eligibleRests = restSec >= MIN_ENCOURAGEMENT_REST_SEC;
    const ordinalIndex = restSpans.indexOf(rest) + 1;
    const isEarly = rest.rep <= EARLY_ROUND_REPS;
    const due = eligibleRests && (isEarly || ordinalIndex % Math.max(1, everyNthRest) === 0);
    const category = isEarly ? 'roundAck' : 'encouragement';

    const slot = {
      id: `rest-${rest.rep}`,
      kind: 'encouragement',
      atSec: rest.startSec,
      deadline: nextWork.startSec,
      rep: rest.rep,
      total: spec.reps,
      barPos: rest.startSec.div(tempo.barSeconds),
    };

    if (!due || !spec.cues.encouragement) {
      notes.push({ code: 'rest-skipped', rep: rest.rep, reason: !eligibleRests ? 'rest too short' : 'not scheduled' });
      continue;
    }

    // The fixed cues are placed before this loop, so a rest that runs into one of
    // them is already spoken into. The fixed phrasing wins: it states a fact about
    // where you are in the workout, and two lines tail-anchored to the same bell
    // are heard as one garbled one.
    if (cueAtWorkStart.has(nextWork.rep)) {
      notes.push({ code: 'rest-skipped', rep: rest.rep, reason: 'the next round already speaks' });
      continue;
    }

    const clip = fillVoice(slot, category, { restSec });
    if (clip) {
      // Re-anchor after selection, because only now is the spoken length known.
      //
      // The two categories want opposite anchors, because they talk about different
      // things. An acknowledgement is retrospective - "First round done." is a
      // verdict on the work that just stopped - so it sits on the work-end bell,
      // overlapping its decay. Encouragement is prospective and belongs in the tail,
      // where it reads as the cue for the round about to start rather than
      // commentary on the rest you are already in.
      const atSec = category === 'roundAck'
        ? rest.startSec.add(Rat.of(ROUND_ACK_HEAD_GAP_SEC))
        : anchorToTail(rest.startSec, nextWork.startSec, clip.speechSec);

      // Head anchoring can in principle run past the next bell in a rest too short
      // for both. Silence beats a clipped line (D3).
      if (atSec.add(Rat.of(clip.speechSec)).gt(nextWork.startSec)) {
        notes.push({ code: 'rest-silent', rep: rest.rep, reason: 'no room after the work bell' });
        continue;
      }

      clip.cue = { ...clip.cue, atSec };
      voiceClips.push(clip);
      spokenRests.add(rest.rep);
    } else notes.push({ code: 'rest-silent', rep: rest.rep, reason: 'no eligible phrase' });
  }

  // A round-count statement, placed about a third of the way in so it reads as
  // progress rather than as something already covered by the halfway or
  // final-round cues (D3).
  if (spec.cues.progress && voiceEnabled && spec.voice.enabled) {
    const viable = restSpans.filter((rest) => {
      if (rest.durationSec.toNumber() < MIN_ENCOURAGEMENT_REST_SEC) return false;
      const next = timeline.workSpans.find((w) => w.rep === rest.rep + 1);
      if (!next) return false;
      // Same collision as above: the rest line and the derived progress line are
      // both tail-anchored, so they would stack on one another.
      return !spokenRests.has(rest.rep) && !cueAtWorkStart.has(next.rep);
    });
    const target = viable[Math.floor(viable.length / 3)];
    if (target) {
      const nextWork = timeline.workSpans.find((w) => w.rep === target.rep + 1);
      const derived = progressPhraseFor({ rep: nextWork.rep }, spec.reps);
      const speechSec = estimateSpeechSeconds(derived.text);
      // The rest ends exactly when the next round starts, so speaking from
      // endSec would give a zero-length window and the clip would be truncated.
      // Place it so it finishes a fraction of a second before the boundary.
      const lead = Rat.of(PROGRESS_TAIL_GAP_SEC);
      const atSec = target.endSec.sub(Rat.of(speechSec)).sub(lead);
      voiceClips.push({
        cue: {
          id: `progress-${target.rep}`,
          kind: 'progress',
          atSec,
          deadline: target.endSec,
          rep: nextWork.rep,
          total: spec.reps,
          barPos: atSec.div(tempo.barSeconds),
        },
        phrase: derived,
        text: derived.text,
        category: 'progress',
        derived: true,
        speechSec,
      });
    }
  }

  voiceClips.sort((a, b) => a.cue.atSec.cmp(b.cue.atSec));
  bells.sort((a, b) => a.cue.atSec.cmp(b.cue.atSec));

  return {
    cues,
    voiceClips,
    bells,
    rejections,
    notes,
    stats: {
      voiceClipCount: voiceClips.length,
      bellCount: bells.length,
      byCategory: voiceClips.reduce((acc, clip) => {
        acc[clip.category] = (acc[clip.category] ?? 0) + 1;
        return acc;
      }, {}),
      catalogueSize: catalogue.count,
    },
  };
}

/** Encouragement is only worth scheduling in a rest long enough to hold a line. */
export const MIN_ENCOURAGEMENT_REST_SEC = 8;

/**
 * How many early rests always get a spoken line.
 *
 * The first rounds are where a listener is still learning that the bells mean
 * something. Acknowledging the round there ("First round done.") is worth the
 * words; after that, silence is the better default (D3). These rests draw from
 * the workEnd category rather than encouragement, so it reads as a round
 * boundary rather than as more pushing.
 */
export const EARLY_ROUND_REPS = 2;

/** Gap left before the next round starts, so a line never runs into the bell. */
export const PROGRESS_TAIL_GAP_SEC = 0.25;

/**
 * How long after the work-end bell a round acknowledgement starts.
 *
 * Deliberately *inside* the bell: the workEnd bell runs 1.36 s, at -6 dB by 0.34 s
 * and -12 dB by 0.84 s. Waiting for it to finish leaves no overlap and a beat of
 * dead air, so the line reads as detached from the boundary it is commenting on.
 * Starting at 0.35 s puts the voice over the bell's decay while the attack still
 * lands clean - the boundary signal is heard first, then the words.
 */
export const ROUND_ACK_HEAD_GAP_SEC = 0.35;
