import { z } from 'zod';
import { readJson } from '../util/fs.mjs';
import { paths } from '../util/paths.mjs';
import { KNOWN_TOKENS, templateTokens } from './templates.mjs';

/**
 * The phrase catalogue: every eligible candidate for spoken cues.
 *
 * `content/catalogue.json` is the live catalogue and may be edited or
 * supplemented by dropping in your own packs. `content/catalogue.seed.json` is
 * the brainstormed original and is used as a fallback so the tool still works
 * before anyone has customised anything.
 *
 * The `form` category is deliberately absent. D2 requires output that never
 * names a body part, movement, or training discipline, so coaching cues like
 * "core tight" or "stay light on your feet" must not reappear here. The schema
 * rejects them, rather than leaving it to discipline.
 */

export const CATEGORIES = [
  'intro',
  'countdown',
  'workStart',
  'workEnd',
  'intervalMidpoint',
  'trackHalfway',
  'finalRound',
  'progress',
  /**
   * Round acknowledgements for the early rests. Separate from workEnd on purpose:
   * workEnd also holds "Time.", "Rest." and "Recover.", and those are
   * end-of-work phrases. Spoken just before a work bell they are not
   * encouragement, they are an instruction to stop on the way into more work.
   */
  'roundAck',
  'encouragement',
  'outro',
];

/** Categories whose phrasing is a computed fact rather than a choice. */
export const DERIVED_CATEGORIES = new Set(['progress']);

const phraseSchema = z
  .strictObject({
    id: z.string().min(1),
    text: z.string().min(1),
    /** Selection weight. Higher is more likely. */
    weight: z.coerce.number().min(0).max(10).default(1),
    /** Requires a rest period at least this long to sit in (D3: no clipping). */
    minRestSec: z.coerce.number().min(0).default(0),
    /** Hard cap on spoken length; the selector will not use a phrase that cannot finish. */
    maxDurationSec: z.coerce.number().positive().default(4),
    /** Only usable at a specific round: a number, or "final". */
    onlyAtRep: z.union([z.coerce.number().int().min(1), z.literal('final')]).optional(),
    /** Never usable at or after this round. */
    notAfterRep: z.coerce.number().int().min(1).optional(),
    /** Expands {placeholders} at selection time. */
    template: z.boolean().default(false),
    /** Extra eligibility, e.g. { rest_gt: 0 }. */
    requires: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(
    (phrase) => !(phrase.onlyAtRep && phrase.notAfterRep),
    { message: 'onlyAtRep and notAfterRep are mutually exclusive', path: ['onlyAtRep'] }
  )
  .refine(
    (phrase) => {
      const unknown = templateTokens(phrase.text).filter((t) => !KNOWN_TOKENS.includes(t));
      return unknown.length === 0;
    },
    { message: 'phrase uses an unknown token', path: ['text'] }
  );

const categorySchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().optional(),
  minRestSec: z.coerce.number().min(0).optional(),
  phrases: z.array(phraseSchema).min(1),
});

export const catalogueSchema = z.strictObject({
  version: z.coerce.number().int().default(1),
  defaultMaxDurationSec: z.coerce.number().positive().default(4),
  categories: z.array(categorySchema).min(1),
  bells: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Invariant enforcement that a plain schema cannot express: no phrase may coach
 * a specific movement. Blocked outright rather than warned about, because this is
 * the one rule that keeps the tool workout-agnostic (D2).
 */
const FORM_TERMS = [
  'squat', 'squatting', 'lunge', 'burpee', 'push-up', 'pushup', 'plank', 'deadlift',
  'curl', 'press', 'pulse', 'glute', 'core tight', 'engage your', 'knee', 'elbow',
  'lower back', 'breathe through it', 'stay light on your feet', 'heavy', 'thirsty',
];

export function findFormViolations(catalogue) {
  const found = [];
  for (const category of catalogue.categories) {
    for (const phrase of category.phrases) {
      const haystack = phrase.text.toLowerCase();
      for (const term of FORM_TERMS) {
        if (haystack.includes(term)) found.push({ id: phrase.id, text: phrase.text, term });
      }
    }
  }
  return found;
}

/** Reject any category not in the known list, so a typo is not silently ignored. */
function validateCategories(catalogue) {
  const known = new Set(CATEGORIES);
  for (const category of catalogue.categories) {
    if (known.has(category.name)) continue;
    if (category.name === 'form') {
      throw new Error(
        'the "form" category was removed deliberately (D2): output must never name a body part, ' +
          'movement, or training discipline. Delete the category, or reword the phrases.'
      );
    }
    throw new Error(
      `unknown category "${category.name}". Known categories: ${[...known].join(', ')}`
    );
  }
}

/**
 * Load and validate the catalogue. Prefers content/catalogue.json, falls back to
 * the seed. Returns a normalised structure with indexes for fast lookup.
 */
/**
 * `$`-prefixed keys are comments (the seed catalogue uses `$comment`). Strip them
 * so a documented catalogue can still be validated strictly.
 */
function stripCommentKeys(value) {
  if (Array.isArray(value)) return value.map(stripCommentKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !key.startsWith('$'))
      .map(([key, v]) => [key, stripCommentKeys(v)])
  );
}

export async function loadCatalogue({ path = null } = {}) {
  let target = path;
  if (!target) {
    const { exists } = await import('../util/fs.mjs');
    target = (await exists(paths.catalogue())) ? paths.catalogue() : paths.catalogueSeed();
  }
  const raw = await readJson(target);

  const catalogue = catalogueSchema.parse(stripCommentKeys(raw));
  validateCategories(catalogue);

  const violations = findFormViolations(catalogue);
  if (violations.length) {
    throw new Error(
      `catalogue contains workout-specific coaching, which D2 forbids: ` +
        violations.map((v) => `${v.id} ("${v.term}")`).join(', ')
    );
  }

  const byCategory = new Map();
  const byId = new Map();
  for (const category of catalogue.categories) {
    // Enrich once, then index the *same* objects in both maps. Storing the raw
    // category here would leave phrases without `categoryMinRestSec`, silently
    // disabling the category-level gating.
    const enriched = category.phrases.map((phrase) => ({
      ...phrase,
      category: category.name,
      categoryMinRestSec: category.minRestSec ?? 0,
    }));
    for (const phrase of enriched) {
      if (byId.has(phrase.id)) throw new Error(`duplicate phrase id "${phrase.id}" in the catalogue`);
      byId.set(phrase.id, phrase);
    }
    byCategory.set(category.name, { ...category, phrases: enriched });
  }

  return {
    version: catalogue.version,
    source: target,
    categories: catalogue.categories,
    byCategory,
    byId,
    count: byId.size,
  };
}

/** All phrases in a category, or an empty array. */
export function phrasesIn(catalogue, category) {
  return catalogue.byCategory.get(category)?.phrases ?? [];
}

/** Categories present in this catalogue. */
export function catalogueCategories(catalogue) {
  return catalogue.categories.map((c) => c.name);
}
