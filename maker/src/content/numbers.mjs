/**
 * Integer to English words.
 *
 * Never hand a digit to the TTS engine. "45" and "forty-five" are read with
 * different emphasis, and the intro is the one line the listener most needs to
 * trust, so the wording is chosen here rather than left to the model.
 *
 * Supports 0 to 999,999, which comfortably covers reps, seconds, and progress
 * counts. Non-integers are rendered as a whole part plus a fraction ("twenty two
 * and a half").
 */

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
];

const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

const SCALES = [
  { value: 1000000, name: 'million' },
  { value: 1000, name: 'thousand' },
  { value: 100, name: 'hundred' },
];

export class NumberToWordsError extends Error {}

function wordsUnderThousand(n) {
  if (n < 20) return ONES[n];
  if (n < 100) {
    const tens = TENS[Math.floor(n / 10)];
    const ones = n % 10;
    return ones ? `${tens}-${ONES[ones]}` : tens;
  }
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const head = `${ONES[hundreds]} hundred`;
  return rest ? `${head} and ${wordsUnderThousand(rest)}` : head;
}

function wordsUnderMillion(n) {
  if (n === 0) return '';
  const parts = [];
  for (const { value, name } of SCALES) {
    const count = Math.floor(n / value);
    if (count === 0) continue;
    if (value === 100) {
      // "three hundred", not "three hundreds"
      parts.push(`${ONES[count]} hundred`);
    } else {
      parts.push(`${wordsUnderThousand(count)} ${name}`);
      n -= count * value;
    }
  }
  const remainder = n % 100;
  const tens = Math.floor(n / 10) % 10;
  const ones = n % 10;
  if (n >= 100) {
    if (remainder) parts.push(wordsUnderThousand(remainder));
  } else if (tens) {
    const chunk = tens * 10 + ones;
    parts.push(wordsUnderThousand(chunk));
  } else if (ones) {
    parts.push(ONES[ones]);
  }
  return parts.join(' ');
}

/**
 * Render a non-negative number as English words.
 *
 * @param {number} value
 * @param {{ hyphenate?: boolean }} options hyphenate: "forty-five" instead of
 *   "forty five". Hyphenated is easier to read aloud; the catalogue uses it.
 */
export function numberToWords(value, { hyphenate = true } = {}) {
  if (!Number.isFinite(value)) throw new NumberToWordsError(`cannot spell ${value}`);
  if (value < 0) throw new NumberToWordsError('negative numbers are not supported');
  if (value > 999999) throw new NumberToWordsError(`${value} exceeds the supported range of 999999`);

  if (Number.isInteger(value)) {
    const words = wordsUnderMillion(value) || 'zero';
    return hyphenate ? words : words.replace(/-/g, ' ');
  }

  const whole = Math.floor(value);
  const fraction = value - whole;
  // Half steps are by far the common case (a midpoint at 22.5s) and read better
  // as "and a half" than as a percentage or a decimal.
  const halfSteps = { 0.25: 'a quarter', 0.5: 'a half', 0.75: 'three quarters' };
  const rounded = Math.round(fraction * 100) / 100;
  const known = halfSteps[rounded];
  if (known) {
    return whole === 0 ? known : `${numberToWords(whole, { hyphenate })} and ${known}`;
  }
  throw new NumberToWordsError(`${value} has no convenient spoken form; round it to a quarter`);
}

/** Convenience wrapper used by templates, which may be handed a Rat. */
export function secondsToWords(value) {
  const n = typeof value === 'number' ? value : Number(value.toNumber ? value.toNumber() : value);
  return numberToWords(roundToSpeakable(n), { hyphenate: true });
}

function roundToSpeakable(n) {
  // Snap to the nearest quarter second: anything finer has no natural spoken form.
  return Math.round(n * 4) / 4;
}

/**
 * Ordinals for "the third one down" style phrases.
 *
 * Only 1-20 are irregular (fifth, ninth, twelfth), so those are tabulated. Above
 * 20, English is regular: only the *last* word of the cardinal changes, and a
 * compound joins with a hyphen ("forty-five" -> "forty-fifth"). Slicing off the
 * final character of the cardinal does not work, because it mangles that word.
 */
const IRREGULAR = {
  1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', 6: 'sixth',
  7: 'seventh', 8: 'eighth', 9: 'ninth', 10: 'tenth', 11: 'eleventh', 12: 'twelfth',
  13: 'thirteenth', 14: 'fourteenth', 15: 'fifteenth', 16: 'sixteenth',
  17: 'seventeenth', 18: 'eighteenth', 19: 'nineteenth', 20: 'twentieth',
};

export function ordinal(n) {
  if (!Number.isInteger(n) || n < 1) throw new NumberToWordsError(`cannot ordinal ${n}`);

  if (n < 21) return IRREGULAR[n];

  if (n >= 100) {
    const base = `${numberToWords(Math.floor(n / 100))} hundred`;
    const rem = n % 100;
    if (rem === 0) return `${base}th`;
    return `${base} and ${ordinal(rem)}`;
  }

  const tens = Math.floor(n / 10);
  const ones = n % 10;
  const tensWord = TENS[tens];
  // "fortieth" not "fortyieth": a tens word ending in y takes "ieth".
  if (ones === 0) return tensWord.endsWith('y') ? `${tensWord.slice(0, -1)}ieth` : `${tensWord}ieth`;
  // "twenty-first", "thirty-second" - a single-word tens joins with a hyphen.
  return `${tensWord}-${ordinal(ones)}`;
}

/** Pluralise a count: 1 -> "round", 4 -> "rounds". */
export function plural(count, singular, pluralForm = `${singular}s`) {
  return count === 1 ? singular : pluralForm;
}
