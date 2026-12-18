import { describe, it, expect, beforeAll } from 'vitest';
import { parseSpec } from '../../src/plan/schema.mjs';
import { buildTimeline, CUE_KINDS } from '../../src/plan/timeline.mjs';
import { loadCatalogue } from '../../src/content/catalogue.mjs';
import { selectPhrases, eligible, estimateSpeechSeconds, REJECTIONS, EARLY_ROUND_REPS, ROUND_ACK_HEAD_GAP_SEC } from '../../src/content/select.mjs';
import { defaultPreset, PRESET_NAMES } from '../../src/plan/presets.mjs';
import { Rat } from '../../src/util/rational.mjs';

let catalogue;
beforeAll(async () => {
  catalogue = await loadCatalogue();
});

const plan = (input) => buildTimeline(parseSpec(input));
const select = (input, options = {}) => {
  const spec = parseSpec(input);
  return selectPhrases(buildTimeline(spec), catalogue, { seed: spec.seed, ...options });
};

describe('placement policy (D3: bells carry boundaries, voice is commentary)', () => {
  it('produces a sparse number of spoken clips for a 12-round workout', () => {
    // D3 target: roughly 4-8 spoken clips for 12 rounds, plus one line for each of
    // the EARLY_ROUND_REPS rests that always get a round acknowledgement. The
    // bound moves with the knob rather than being a second number to forget.
    const selection = select(defaultPreset('classic-hiit-45-15'));
    expect(selection.stats.voiceClipCount).toBeGreaterThanOrEqual(4);
    expect(selection.stats.voiceClipCount).toBeLessThanOrEqual(8 + EARLY_ROUND_REPS);
  });

  it('gives every interval a work-start and work-end bell', () => {
    const selection = select(defaultPreset('classic-hiit-45-15'));
    const starts = selection.bells.filter((b) => b.bell === 'workStart');
    const ends = selection.bells.filter((b) => b.bell === 'workEnd');
    expect(starts).toHaveLength(12);
    expect(ends).toHaveLength(12);
  });

  it('keeps the midpoint a ping, not speech, by default', () => {
    // Regression: midpoint speech defaulted on, producing 12 extra clips and
    // contradicting "not too chatty".
    const selection = select(defaultPreset('classic-hiit-45-15'));
    expect(selection.bells.filter((b) => b.bell === 'intervalMidpoint')).toHaveLength(12);
    expect(selection.stats.byCategory.intervalMidpoint).toBeUndefined();
  });

  it('adds midpoint speech only when asked', () => {
    const selection = select({ ...defaultPreset('sprint-30-15'), cues: { midpointVoice: true } });
    expect(selection.stats.byCategory.intervalMidpoint).toBeGreaterThan(0);
  });

  it('uses beeps, not speech, for the countdown', () => {
    const selection = select(defaultPreset('classic-hiit-45-15'));
    expect(selection.bells.filter((b) => b.bell === 'countdown').length).toBe(3);
    expect(selection.stats.byCategory.countdown).toBeUndefined();
  });

  it('speaks the intro, halfway, final round and outro', () => {
    const byCategory = select(defaultPreset('classic-hiit-45-15')).stats.byCategory;
    expect(byCategory.intro).toBe(1);
    expect(byCategory.trackHalfway).toBe(1);
    expect(byCategory.finalRound).toBe(1);
    expect(byCategory.outro).toBe(1);
  });
});

describe('rest lines land before the next work bell, not after the last one', () => {
  /**
   * Regression: a rest line was placed at rest.startSec, so it was heard the
   * instant the work bell stopped and read as commentary on the rest you were
   * already in. It is a cue for the round that is starting.
   */
  it('finishes every rest line before the next work interval begins', () => {
    const timeline = buildTimeline(parseSpec(defaultPreset('classic-hiit-45-15')));
    const selection = select(defaultPreset('classic-hiit-45-15'));
    const rests = selection.voiceClips.filter((c) => c.cue.kind === 'encouragement');
    expect(rests.length).toBeGreaterThan(0);

    for (const clip of rests) {
      const nextWork = timeline.workSpans.find((w) => w.rep === clip.cue.rep + 1);
      expect(nextWork, `rest ${clip.cue.rep} has a following work span`).toBeDefined();
      const end = clip.cue.atSec.toNumber() + clip.speechSec;
      expect(end, `rest ${clip.cue.rep} line runs past the next work bell`).toBeLessThanOrEqual(nextWork.startSec.toNumber());
      // And it must not be back at the start of the rest either.
      const rest = timeline.restSpans.find((r) => r.rep === clip.cue.rep);
      expect(clip.cue.atSec.toNumber(), `rest ${clip.cue.rep} line is at the top of the rest`).toBeGreaterThan(rest.startSec.toNumber());
    }
  });

  it('speaks in the first two rounds whatever encouragementEvery says', () => {
    for (const every of [1, 3, 99]) {
      const selection = select(defaultPreset('classic-hiit-45-15'), { encouragementEvery: every });
      const early = new Set(selection.voiceClips.filter((c) => c.cue.kind === 'encouragement' && c.cue.rep <= EARLY_ROUND_REPS).map((c) => c.cue.rep));
      for (let rep = 1; rep <= EARLY_ROUND_REPS; rep++) {
        expect(early.has(rep), `encouragementEvery=${every} dropped round ${rep}`).toBe(true);
      }
    }
  });

  it('acknowledges the round early on rather than pushing harder', () => {
    const selection = select(defaultPreset('classic-hiit-45-15'), { encouragementEvery: 99 });
    const early = selection.voiceClips.filter((c) => c.cue.kind === 'encouragement' && c.cue.rep <= EARLY_ROUND_REPS);
    expect(early.length).toBe(EARLY_ROUND_REPS);
    // Round 1 and 2 come from workEnd, so they say what happened, not what to do.
    expect(early.map((c) => c.category)).toEqual(['roundAck', 'roundAck']);
  });

  /**
   * Regression: round acknowledgements were tail-anchored like encouragement, so
   * "First round done. Settle in." played at the *end* of the rest - eleven seconds
   * after the work bell on sprint-30-15. It is a verdict on the work that just
   * stopped, so it belongs on that bell. Encouragement stays in the tail, where it
   * reads as the cue for the round about to start.
   *
   * It deliberately overlaps the bell rather than waiting it out: the workEnd bell
   * runs 1.36 s, so a gap wider than that leaves no overlap and a beat of dead air.
   */
  const WORK_END_BELL_SEC = 1.36;

  it('speaks a round acknowledgement on the work-end bell, not at the end of the rest', () => {
    for (const name of PRESET_NAMES) {
      const timeline = buildTimeline(parseSpec(defaultPreset(name)));
      const selection = select(defaultPreset(name));
      const acks = selection.voiceClips.filter((c) => c.category === 'roundAck');
      if (acks.length === 0) continue;

      for (const ack of acks) {
        const rest = timeline.restSpans.find((r) => r.rep === ack.cue.rep);
        expect(rest, `${name}: round ${ack.cue.rep} has no rest`).toBeDefined();

        // The rest begins where the work bell stopped.
        const offset = ack.cue.atSec.toNumber() - rest.startSec.toNumber();
        expect(offset, `${name} round ${ack.cue.rep} ack is ${offset.toFixed(2)}s into the rest`).toBeCloseTo(ROUND_ACK_HEAD_GAP_SEC, 3);

        // It must overlap the bell's decay, not wait it out.
        expect(offset, `${name} round ${ack.cue.rep} ack waits for the bell to finish - no overlap`)
          .toBeLessThan(WORK_END_BELL_SEC);

        // But it must not talk over the attack, which is where the boundary reads.
        expect(offset, `${name} round ${ack.cue.rep} ack lands on the bell's attack`).toBeGreaterThan(0.1);

        // Head anchoring moves the line earlier, so it must still land inside the rest.
        expect(ack.cue.atSec.toNumber() + ack.speechSec, `${name} round ${ack.cue.rep} ack runs past the next work bell`)
          .toBeLessThanOrEqual(rest.endSec.toNumber());
      }
    }
  });

  it('keeps encouragement in the tail of the rest', () => {
    // The two categories must not drift into the same anchor.
    const timeline = buildTimeline(parseSpec(defaultPreset('classic-hiit-45-15')));
    const selection = select(defaultPreset('classic-hiit-45-15'), { encouragementEvery: 1 });
    const encouragements = selection.voiceClips.filter((c) => c.category === 'encouragement');
    expect(encouragements.length).toBeGreaterThan(0);
    for (const clip of encouragements) {
      const rest = timeline.restSpans.find((r) => r.rep === clip.cue.rep);
      const offset = clip.cue.atSec.toNumber() - rest.startSec.toNumber();
      expect(offset, `round ${clip.cue.rep} encouragement moved to the head of the rest`)
        .toBeGreaterThan(ROUND_ACK_HEAD_GAP_SEC);
    }
  });
});

describe('eligibility gating', () => {
  // A function, not a value: the catalogue is assigned in beforeAll, so an object
  // literal built at describe time would capture undefined.
  const base = () => ({ catalogue, category: 'encouragement', restSec: 20, total: 12, workSec: 45 });

  it('accepts phrases that fit', () => {
    const { eligible: list } = eligible({ ...base(), cue: { rep: 1, atSec: Rat.of(1), deadline: Rat.of(20) } });
    expect(list.length).toBeGreaterThan(0);
  });

  it('rejects phrases in a rest that is too short', () => {
    const { eligible: list, rejected } = eligible({
      ...base(),
      restSec: 4,
      cue: { rep: 1, atSec: Rat.of(1), deadline: Rat.of(6) },
    });
    expect(list).toHaveLength(0);
    expect(rejected.every((r) => r.reason === REJECTIONS.MIN_REST)).toBe(true);
  });

  it('rejects a phrase that cannot finish before the next cue', () => {
    const { eligible: list, rejected } = eligible({
      ...base(),
      cue: { rep: 1, atSec: Rat.of(1), deadline: Rat.of(2) },
    });
    expect(list).toHaveLength(0);
    expect(rejected.some((r) => r.reason === REJECTIONS.OUTSIDE_WINDOW)).toBe(true);
  });

  it('honours onlyAtRep and notAfterRep', () => {
    const finalOnly = {
      catalogue: { ...catalogue, byCategory: new Map([['finalRound', { name: 'finalRound', minRestSec: 0, phrases: [{ id: 'f', text: 'Last one.', weight: 1, onlyAtRep: 'final' }] }]]) },
      category: 'finalRound',
      restSec: 0,
      total: 12,
      workSec: 45,
    };
    expect(eligible({ ...finalOnly, cue: { rep: 3 } }).eligible).toHaveLength(0);
    expect(eligible({ ...finalOnly, cue: { rep: 12 } }).eligible).toHaveLength(1);
  });

  it('skips a phrase needing a token this cue cannot fill', () => {
    const result = eligible({
      ...base(),
      category: 'intervalMidpoint',
      cue: { rep: 1, atSec: Rat.of(1), deadline: Rat.of(40) },
      unavailable: new Set(['secs']),
    });
    // "Halfway through this one." survives; "{secs} seconds left." does not.
    expect(result.eligible.every((p) => !p.text.includes('{secs}'))).toBe(true);
  });

  it('refuses an unknown requirement rather than ignoring it', () => {
    const result = eligible({
      ...base(),
      cue: { rep: 1 },
      catalogue: {
        ...catalogue,
        byCategory: new Map([['encouragement', { name: 'encouragement', phrases: [{ id: 'x', text: 'Go.', requires: { nonsense: 1 } }] }]]),
      },
    });
    expect(result.eligible).toHaveLength(0);
    expect(result.rejected[0].reason).toBe(REJECTIONS.UNSATISFIED_REQUIRES);
  });
});

describe('one line per rest', () => {
  /**
   * Regression: rest lines and the fixed cues were chosen independently, so a rest
   * could carry two spoken lines at once. Tail anchoring made it audible by
   * clustering both at the end of the rest -- on classic-hiit-45-15 with
   * --encouragement-every 3, round 6 got encouragement at 6:02.37 followed by
   * "Halfway there" at 6:05.63. The derived progress line overlapped a rest line
   * by 1.27 s.
   *
   * Silence is the correct fallback here (D3), so the fix drops the rest line
   * rather than moving the fixed phrasing.
   */
  const MIN_GAP_SEC = 2;

  function clipsInOrder(selection) {
    return selection.voiceClips
      .map((c) => ({
        category: c.category,
        rep: c.cue.rep,
        start: c.cue.atSec.toNumber(),
        end: c.cue.atSec.toNumber() + c.speechSec,
      }))
      .sort((a, b) => a.start - b.start);
  }

  for (const every of [1, 2, 3, 99]) {
    it(`keeps spoken clips from crowding each other at encouragementEvery ${every}`, () => {
      for (const name of PRESET_NAMES) {
        for (let seed = 1; seed <= 10; seed++) {
          const selection = select(defaultPreset(name), { encouragementEvery: every, seed });
          const clips = clipsInOrder(selection);
          for (let i = 1; i < clips.length; i++) {
            const prev = clips[i - 1];
            const gap = clips[i].start - prev.end;
            const where = `${name} every=${every} seed=${seed}: "${prev.category}" (round ${prev.rep}) -> "${clips[i].category}" (round ${clips[i].rep})`;
            expect(gap, `${where} overlap or crowd each other`).toBeGreaterThanOrEqual(MIN_GAP_SEC);
          }
        }
      }
    });
  }

  it('never puts a rest line in the rest that runs into the halfway cue', () => {
    const selection = select(defaultPreset('classic-hiit-45-15'), { encouragementEvery: 1 });
    const halfway = selection.voiceClips.find((c) => c.category === 'trackHalfway');
    const crowding = selection.voiceClips.filter(
      (c) => c.cue.kind === 'encouragement' && c.cue.rep === halfway.cue.rep - 1
    );
    expect(crowding, 'the rest before the halfway cue also speaks').toHaveLength(0);
    expect(
      selection.notes.some((n) => n.rep === halfway.cue.rep - 1 && /next round already speaks/.test(n.reason ?? '')),
      'and the dry-run says why it went quiet'
    ).toBe(true);
  });

  it('keeps the derived progress line out of a rest that already speaks', () => {
    for (const every of [1, 2, 3]) {
      const selection = select(defaultPreset('classic-hiit-45-15'), { encouragementEvery: every });
      const progress = selection.voiceClips.find((c) => c.category === 'progress');
      if (!progress) continue;
      const spokenRest = selection.voiceClips.find(
        (c) => c.cue.kind === 'encouragement' && c.cue.rep === progress.cue.rep - 1
      );
      expect(spokenRest, `encouragementEvery=${every}: progress shares rest ${progress.cue.rep - 1}`).toBeUndefined();
    }
  });
});

describe('encouragement density', () => {
  const specs = [
    [1, 'every rest'],
    [2, 'every other rest'],
    [3, 'every third rest'],
  ];
  for (const [every] of specs) {
    it(`respects encouragementEvery ${every}`, () => {
      const selection = select(defaultPreset('classic-hiit-45-15'), { encouragementEvery: every });
      const count = selection.stats.byCategory.encouragement ?? 0;
      expect(count).toBeLessThanOrEqual(11);
      if (every === 1) expect(count).toBeGreaterThan(5);
    });
  }

  it('reads encouragementEvery from the spec when not overridden', () => {
    const spec = { ...defaultPreset('classic-hiit-45-15'), voice: { encouragementEvery: 1 } };
    const dense = select(spec);
    const sparse = select(defaultPreset('classic-hiit-45-15'));
    expect(dense.stats.byCategory.encouragement).toBeGreaterThan(
      sparse.stats.byCategory.encouragement ?? 0
    );
  });

  it('stays silent in rests too short to hold a line', () => {
    const selection = select({ reps: 6, work: 30, rest: 5, leadIn: 0 }, { encouragementEvery: 1 });
    expect(selection.stats.byCategory.encouragement ?? 0).toBe(0);
  });
});

describe('derived progress is not randomised', () => {
  it('computes round counts as facts', () => {
    const texts = new Set();
    for (let seed = 1; seed <= 8; seed++) {
      const selection = select(defaultPreset('classic-hiit-45-15'), { seed });
      const progress = selection.voiceClips.find((c) => c.category === 'progress');
      if (progress) texts.add(progress.text);
    }
    // The wording varies only with the round it lands on, not the seed.
    expect([...texts].every((t) => /down|left|to go/.test(t))).toBe(true);
  });

  it('marks derived clips so they are not confused with catalogue picks', () => {
    const selection = select(defaultPreset('classic-hiit-45-15'));
    const progress = selection.voiceClips.find((c) => c.category === 'progress');
    expect(progress.derived).toBe(true);
    expect(progress.phrase.id).toMatch(/^derived\./);
  });
});

describe('determinism', () => {
  it('produces identical output for the same seed', () => {
    const a = select(defaultPreset('classic-hiit-45-15'), { seed: 7 });
    const b = select(defaultPreset('classic-hiit-45-15'), { seed: 7 });
    expect(a.voiceClips.map((c) => c.text)).toEqual(b.voiceClips.map((c) => c.text));
  });

  it('varies with the seed', () => {
    const a = select(defaultPreset('classic-hiit-45-15'), { seed: 1 });
    const b = select(defaultPreset('classic-hiit-45-15'), { seed: 99 });
    expect(JSON.stringify(a.voiceClips)).not.toBe(JSON.stringify(b.voiceClips));
  });

  it('never repeats a phrase within one workout when alternatives exist', () => {
    const selection = select(defaultPreset('classic-hiit-45-15'), { seed: 3 });
    const encouragement = selection.voiceClips.filter((c) => c.category === 'encouragement');
    const ids = encouragement.map((c) => c.phrase.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('label handling', () => {
  it('uses a label-bearing intro when the listener named the workout', () => {
    const selection = select({ ...defaultPreset('sprint-30-15'), label: 'HIIT circuit' });
    const intro = selection.voiceClips.find((c) => c.category === 'intro');
    expect(intro.text).toContain('HIIT circuit');
  });

  it('still produces an intro with the default label', () => {
    const selection = select(defaultPreset('sprint-30-15'));
    expect(selection.voiceClips.some((c) => c.category === 'intro')).toBe(true);
  });
});

describe('voice disabled', () => {
  it('produces no spoken clips at all', () => {
    // Regression: the derived progress clip bypassed fillVoice and survived
    // --no-voice.
    const selection = select({ ...defaultPreset('classic-hiit-45-15'), voice: { enabled: false } });
    expect(selection.stats.voiceClipCount).toBe(0);
    expect(selection.bells.length).toBeGreaterThan(0);
  });

  it('keeps bells when voice is off', () => {
    const selection = select({ ...defaultPreset('classic-hiit-45-15'), voice: { enabled: false } });
    expect(selection.bells.filter((b) => b.bell === 'workStart')).toHaveLength(12);
  });
});

describe('every preset produces a valid selection', () => {
  for (const name of PRESET_NAMES) {
    it(name, () => {
      const selection = select(defaultPreset(name));
      for (const clip of selection.voiceClips) {
        expect(clip.text, `${name} clip`).toBeTruthy();
        expect(clip.text, `${name} clip text`).not.toMatch(/[{}]/);
        // Every clip must fit before its deadline.
        const window = clip.cue.deadline.sub(clip.cue.atSec).toNumber();
        expect(clip.speechSec, `${name} "${clip.text}" needs ${clip.speechSec}s of ${window}s`).toBeLessThanOrEqual(window);
      }
    });
  }
});

describe('estimateSpeechSeconds', () => {
  it('scales with length and stays bounded', () => {
    expect(estimateSpeechSeconds('Go.')).toBeLessThan(estimateSpeechSeconds('Go. Go. Go. Go. Go.'));
    expect(estimateSpeechSeconds('word '.repeat(200))).toBeLessThanOrEqual(6);
  });
});
