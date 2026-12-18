import { describe, it, expect } from 'vitest';
import { numberToWords, secondsToWords, ordinal, plural, NumberToWordsError } from '../../src/content/numbers.mjs';

describe('numberToWords', () => {
  it('handles the irregular teens', () => {
    const expected = {
      0: 'zero', 1: 'one', 10: 'ten', 11: 'eleven', 12: 'twelve', 13: 'thirteen',
      15: 'fifteen', 19: 'nineteen',
    };
    for (const [n, words] of Object.entries(expected)) {
      expect(numberToWords(Number(n)), String(n)).toBe(words);
    }
  });

  it('handles tens and hyphenation', () => {
    expect(numberToWords(20)).toBe('twenty');
    expect(numberToWords(21)).toBe('twenty-one');
    expect(numberToWords(45)).toBe('forty-five');
    expect(numberToWords(70)).toBe('seventy');
    expect(numberToWords(99)).toBe('ninety-nine');
  });

  it('handles hundreds with and', () => {
    expect(numberToWords(100)).toBe('one hundred');
    expect(numberToWords(101)).toBe('one hundred one');
    expect(numberToWords(110)).toBe('one hundred ten');
    expect(numberToWords(999)).toBe('nine hundred ninety-nine');
  });

  it('handles thousands', () => {
    expect(numberToWords(1000)).toBe('one thousand');
    expect(numberToWords(1234)).toBe('one thousand two hundred thirty-four');
  });

  it('drops the hyphen when asked', () => {
    expect(numberToWords(45, { hyphenate: false })).toBe('forty five');
  });

  it('rejects negative and out-of-range values', () => {
    expect(() => numberToWords(-1)).toThrow(NumberToWordsError);
    expect(() => numberToWords(1000000)).toThrow(NumberToWordsError);
    expect(() => numberToWords(NaN)).toThrow(NumberToWordsError);
  });
});

describe('secondsToWords', () => {
  it('renders the common half-second values as coach-friendly words', () => {
    expect(secondsToWords(0.5)).toBe('a half');
    expect(secondsToWords(1.5)).toBe('one and a half');
    expect(secondsToWords(22.5)).toBe('twenty-two and a half');
    expect(secondsToWords(20.25)).toBe('twenty and a quarter');
  });

  it('snaps to the nearest quarter second', () => {
    expect(secondsToWords(20.3)).toBe(secondsToWords(20.25));
  });

  it('accepts a Rat', () => {
    expect(secondsToWords({ toNumber: () => 45 })).toBe('forty-five');
  });
});

describe('ordinal', () => {
  it('handles the irregulars', () => {
    const expected = {
      1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', 8: 'eighth',
      9: 'ninth', 11: 'eleventh', 12: 'twelfth', 19: 'nineteenth', 20: 'twentieth',
    };
    for (const [n, word] of Object.entries(expected)) {
      expect(ordinal(Number(n)), String(n)).toBe(word);
    }
  });

  /**
   * Regression: slicing the last character off the cardinal produced
   * "twenty-onieth" and "one hundreieth". English compound ordinals change only
   * the last word, irregularly.
   */
  it('changes only the final word above twenty', () => {
    expect(ordinal(21)).toBe('twenty-first');
    expect(ordinal(22)).toBe('twenty-second');
    expect(ordinal(25)).toBe('twenty-fifth');
    expect(ordinal(45)).toBe('forty-fifth');
    expect(ordinal(99)).toBe('ninety-ninth');
  });

  it('turns a tens y into ieth', () => {
    // Regression: forty -> "fortyieth" instead of "fortieth".
    expect(ordinal(40)).toBe('fortieth');
    expect(ordinal(30)).toBe('thirtieth');
    expect(ordinal(90)).toBe('ninetieth');
    expect(ordinal(50)).toBe('fiftieth');
  });

  it('handles hundreds', () => {
    expect(ordinal(100)).toBe('one hundredth');
    expect(ordinal(101)).toBe('one hundred and first');
  });

  it('rejects invalid input', () => {
    expect(() => ordinal(0)).toThrow(NumberToWordsError);
    expect(() => ordinal(-1)).toThrow(NumberToWordsError);
    expect(() => ordinal(1.5)).toThrow(NumberToWordsError);
  });
});

describe('plural', () => {
  it('agrees with the count', () => {
    expect(plural(1, 'round')).toBe('round');
    expect(plural(0, 'round')).toBe('rounds');
    expect(plural(3, 'round')).toBe('rounds');
    expect(plural(2, 'second', 'seconds')).toBe('seconds');
  });
});
