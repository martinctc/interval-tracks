import { Rat } from '../util/rational.mjs';
import { numberToWords, secondsToWords, ordinal, plural } from './numbers.mjs';

/**
 * Phrase template expansion.
 *
 * Phrases carry {placeholders} rather than pre-formatted text so that one
 * catalogue entry can serve any workout: "That's {n} down, {remaining} to go"
 * works for 12 rounds or 3. All numbers are spelled out - digits are never
 * handed to the TTS engine (see src/content/numbers.mjs).
 */

export class TemplateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TemplateError';
  }
}

const TOKEN = /\{(\w+)\}/g;

export const KNOWN_TOKENS = [
  'label', 'n', 'total', 'remaining', 'done', 'secs', 'work', 'rest', 'rounds', 'round', 'reps',
];

/**
 * Build the substitution map for a cue.
 *
 * @param {object} context
 * @param {object} context.spec      resolved spec (for label, work, rest, reps)
 * @param {number} [context.n]       current round, 1-based
 * @param {Rat|number} [context.secs] seconds remaining, for countdown phrases
 */
export function buildTokenMap({ spec, n = null, secs = null }) {
  const total = spec.reps;
  const values = {
    label: spec.label,
    n: n === null ? total : n,
    total,
    reps: numberToWords(total),
    remaining: n === null ? 0 : Math.max(0, total - n),
    done: n === null ? 0 : Math.max(0, n - 1),
    work: secondsToWords(spec.work),
    rest: spec.rest.isPositive() ? secondsToWords(spec.rest) : 'no',
    rounds: numberToWords(total),
    round: plural(total, 'round'),
    secs: secs === null ? null : secondsToWords(secs),
  };
  return values;
}

/**
 * Expand {placeholders}. Unknown tokens are an error rather than being left in
 * the text, because a spoken "{label}" is worse than a crash.
 */
export function expandTemplate(template, values) {
  return template.replace(TOKEN, (_match, token) => {
    if (!(token in values)) {
      throw new TemplateError(
        `unknown token {${token}} in phrase. Known tokens: ${KNOWN_TOKENS.map((t) => `{${t}}`).join(', ')}`
      );
    }
    const value = values[token];
    if (value === null || value === undefined) {
      throw new TemplateError(`token {${token}} has no value for this cue`);
    }
    return String(value);
  });
}

/** Tokens present in a template, whether or not they can be filled. */
export function templateTokens(template) {
  return [...String(template).matchAll(TOKEN)].map((m) => m[1]);
}

/**
 * Capitalise the first letter of every sentence in rendered text. Template
 * expansion lowercases everything ("Workout complete. twelve rounds done."), and
 * the dry-run reads far better with sentence capitals. Only lower-case letters
 * directly after sentence-ending punctuation are touched, so an acronym in a
 * label ("HIIT circuit") is left alone.
 */
export function capitaliseSentences(text) {
  return String(text).replace(/(^|[.!?]\s+)([a-z])/g, (_match, prefix, letter) => prefix + letter.toUpperCase());
}

/**
 * Expand a phrase for a specific cue, deriving the token map from the cue.
 * `ordinal` and plural forms are exposed separately since a few phrases want
 * them ("Round {n}" vs "{n_ordinal} one down").
 */
export function renderPhrase(phrase, { spec, cue, values = null }) {
  const n = cue?.rep ?? null;
  const map = values ?? buildTokenMap({ spec, n });
  const text = expandTemplate(phrase.text, map);
  return { text, tokens: templateTokens(phrase.text) };
}

export { numberToWords, secondsToWords, ordinal, plural, Rat };
