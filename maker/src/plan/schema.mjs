import { z } from 'zod';
import { Rat } from '../util/rational.mjs';
import { STYLE_NAMES } from './styles.mjs';

/**
 * A positive duration in seconds, stored as an exact rational.
 *
 * Accepts a number or a decimal string and returns a Rat, so that from the
 * moment a value passes through this schema it is exact. `22.5` becomes 45/2,
 * not the float that would eventually drift in the snap algorithm.
 */
const rat = (label, { allowZero = false, max = 86400 } = {}) =>
  z
    .union([z.number(), z.string()])
    .transform((value, ctx) => {
      try {
        return Rat.of(value);
      } catch {
        ctx.addIssue({ code: 'custom', message: `${label} must be a decimal number, got "${value}"` });
        return z.NEVER;
      }
    })
    .refine((r) => (allowZero ? r.gte(0) : r.isPositive()), {
      message: `${label} must be ${allowZero ? 'zero or greater' : 'greater than zero'}`,
    })
    .refine((r) => r.toNumber() <= max, { message: `${label} must be at most ${max} seconds` });

const nonNegativeRat = (label, max) => rat(label, { allowZero: true, max });

const db = (fallback) => z.coerce.number().min(-60).max(12).default(fallback);

const cuesSchema = z
  .object({
    /** Spoken structure announcement at t=0. */
    intro: z.boolean().default(true),
    /** Bells at work start / work end. D3 makes this the primary signal. */
    boundary: z.boolean().default(true),
    /** Speak over the work-start bell. Off by default: the bell already says it. */
    workStartVoice: z.boolean().default(false),
    /** Mid-interval ping at the midpoint of each work interval (D4). */
    midpoint: z.boolean().default(true),
    /** Speak over the midpoint ping. Off: the ping is the signal (D3). */
    midpointVoice: z.boolean().default(false),
    /** Countdown during the final seconds of the lead-in. */
    countdown: z.boolean().default(true),
    /** Derived round-count and progress statements. */
    progress: z.boolean().default(true),
    /** Sparse encouragement, placed in rest periods only (D3). */
    encouragement: z.boolean().default(true),
    /** Spoken sign-off after the final work interval. */
    outro: z.boolean().default(true),
  })
  .prefault({});

const voiceSchema = z
  .object({
    enabled: z.boolean().default(true),
    provider: z.enum(['kokoro', 'edge', 'sapi', 'openrouter']).default('kokoro'),
    model: z.string().default('onnx-community/Kokoro-82M-v1.0-ONNX'),
    voiceId: z.string().default('af_heart'),
    speed: z.coerce.number().min(0.5).max(1.5).default(1.0),
    /** Speak encouragement in every Nth qualifying rest. 3 keeps D3 sparse. */
    encouragementEvery: z.coerce.number().int().min(1).max(20).default(3),
  })
  .prefault({});

const mixSchema = z
  .object({
    musicGainDb: db(-6),
    voiceGainDb: db(0),
    /** How far the music ducks under speech. Bells do not duck (AGENTS.md). */
    duckDb: db(-9),
    targetLufs: z.coerce.number().min(-30).max(-5).default(-14),
    format: z.enum(['mp3', 'wav']).default('mp3'),
    bitrateKbps: z.coerce.number().int().min(96).max(320).default(192),
  })
  .prefault({});

export const DEFAULT_LABEL = 'interval workout';

/**
 * Where the per-interval midpoint ping falls.
 *
 * 'frac' is a fraction of the work interval (0.5 = halfway through). 'sec' is an
 * absolute offset, for workouts whose intervals are too short or too long for a
 * fraction to be useful. 'off' disables it. Never name an exercise here (D2) —
 * this is purely positional.
 */
const halfwaySchema = z
  .union([
    z.literal('off'),
    z.object({ frac: z.coerce.number().gt(0).lt(1) }),
    z.object({ sec: rat('halfway.sec') }),
  ])
  .default({ frac: 0.5 });

export const specSchema = z
  .strictObject({
    name: z.string().min(1).default('workout'),

    /**
     * Spoken structure label. Defaults to the workout-agnostic "interval
     * workout"; the user supplies anything more specific (D2).
     */
    label: z.string().min(1).default(DEFAULT_LABEL),

    reps: z.coerce.number().int().min(1).max(200).default(8),
    work: rat('work'),
    rest: rat('rest', { allowZero: true, max: 3600 }),
    // prefault, not default: a plain .default(0) would substitute a raw Number
    // and skip the transform, so these fields would arrive as numbers instead of
    // Rat and blow up downstream. prefault runs the default through the schema.
    leadIn: nonNegativeRat('leadIn', 300).prefault(0),
    coolDown: nonNegativeRat('coolDown', 600).prefault(0),

    style: z.enum(STYLE_NAMES).default('techno'),

    /**
     * Which drum kit. dirt is the default after auditioning both; synth stays as
     * the offline fallback. auto is an alias for dirt that stays quiet about it.
     */
    drums: z.enum(['dirt', 'synth', 'auto']).default('dirt'),

    /** Tempo override. Forces snapped:false — see snap.mjs. */
    bpm: z.coerce.number().min(40).max(300).optional(),
    snap: z.boolean().default(true),
    /** How far from the style target we will move to gain whole-bar alignment. */
    bpmTolerance: z.coerce.number().min(0).max(40).default(6),

    halfway: halfwaySchema,

    voice: voiceSchema,
    cues: cuesSchema,
    mix: mixSchema,

    seed: z.coerce.number().int().default(1),
  });

/**
 * Validate a partial input (CLI flags, a preset file) and return a fully
 * resolved spec. Unknown keys are rejected so typos surface instead of being
 * silently ignored.
 */
export function parseSpec(input = {}) {
  return specSchema.parse(input);
}

/** Like parseSpec but returns `{ ok, spec, error }` instead of throwing. */
export function safeParseSpec(input = {}) {
  const result = specSchema.safeParse(input);
  return result.success ? { ok: true, spec: result.data } : { ok: false, error: result.error };
}