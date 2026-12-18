import { describe, it, expect } from 'vitest';
import { Rat, gcd, parseDecimal, greatestCommonMeasure, isWholeMultipleOf, wholeMultipleCount } from '../../src/util/rational.mjs';

describe('Rat construction', () => {
  it('reduces to lowest terms', () => {
    expect(new Rat(4, 8).toString()).toBe('1/2');
    expect(new Rat(6, 3).toString()).toBe('2');
  });

  it('normalises a negative denominator', () => {
    expect(new Rat(1, -2).toString()).toBe('-1/2');
  });

  it('rejects a zero denominator', () => {
    expect(() => new Rat(1, 0)).toThrow(RangeError);
  });

  it('rejects non-integer components', () => {
    expect(() => new Rat(1.5, 2)).toThrow(TypeError);
  });
});

describe('decimal parsing is exact, not binary float', () => {
  it('parses 22.5 exactly', () => {
    expect(parseDecimal('22.5').toString()).toBe('45/2');
  });

  it('parses 0.1 as 1/10 rather than the float approximation', () => {
    expect(parseDecimal('0.1').toString()).toBe('1/10');
    // The float 0.1 + 0.2 !== 0.3; the rationals must add exactly.
    expect(parseDecimal('0.1').add(parseDecimal('0.2')).eq(parseDecimal('0.3'))).toBe(true);
  });

  it('handles leading-dot, sign, and trailing-dot forms', () => {
    expect(parseDecimal('.5').toString()).toBe('1/2');
    expect(parseDecimal('-1.25').toString()).toBe('-5/4');
    expect(parseDecimal('7.').toString()).toBe('7');
  });

  it('rejects non-numeric input', () => {
    expect(() => parseDecimal('abc')).toThrow(SyntaxError);
    expect(() => parseDecimal('')).toThrow(SyntaxError);
  });

  it('round-trips through its own toString, including fractions', () => {
    for (const value of ['45', '22.5', '1/3', '15/8', '-5/4', '7']) {
      const r = parseDecimal(value);
      expect(parseDecimal(r.toString()).eq(r), `${value} should round-trip`).toBe(true);
    }
  });

  it('parses an explicit fraction string', () => {
    expect(parseDecimal('1/3').toString()).toBe('1/3');
    expect(parseDecimal('15/8').toNumber()).toBe(1.875);
    expect(parseDecimal(' 3 / 4 ').toString()).toBe('3/4');
    expect(parseDecimal('-1/2').toString()).toBe('-1/2');
  });
});

describe('arithmetic', () => {
  it('adds and subtracts exactly', () => {
    const a = Rat.seconds('45');
    const b = Rat.seconds('0.5');
    expect(a.add(b).toString()).toBe('91/2');
    expect(b.sub(b).toString()).toBe('0');
  });

  it('multiplies and divides exactly', () => {
    expect(Rat.seconds('15').div(Rat.seconds('8')).toString()).toBe('15/8');
    expect(Rat.seconds('15').mul(Rat.seconds('8')).toString()).toBe('120');
  });

  it('refuses division by zero', () => {
    expect(() => Rat.seconds('5').div(Rat.zero())).toThrow(RangeError);
  });

  it('repeats exactly where floats would drift', () => {
    let acc = Rat.zero();
    for (let i = 0; i < 10; i++) acc = acc.add(Rat.seconds('0.1'));
    expect(acc.toString()).toBe('1');
  });
});

describe('comparison', () => {
  it('orders fractions that compare wrong as decimals', () => {
    expect(Rat.seconds('0.1').lt(Rat.seconds('0.2'))).toBe(true);
    expect(Rat.seconds('1/3').lt(Rat.seconds('1/2'))).toBe(true);
    expect(Rat.seconds('1.875').eq(Rat.seconds('15/8'))).toBe(true);
  });
});

describe('greatestCommonMeasure', () => {
  it('matches gcd for integers', () => {
    expect(greatestCommonMeasure(45, 15).toString()).toBe('15');
    expect(greatestCommonMeasure(40, 20).toString()).toBe('20');
    expect(greatestCommonMeasure(20, 10).toString()).toBe('10');
  });

  it('handles fractional input (22.5 and 15 -> 7.5)', () => {
    expect(greatestCommonMeasure(Rat.seconds('22.5'), Rat.seconds('15')).toString()).toBe('15/2');
  });

  it('yields g such that both inputs are positive whole multiples of g', () => {
    for (const [a, b] of [
      ['45', '15'],
      ['22.5', '15'],
      ['40', '20'],
      ['50', '7'],
      ['90', '60'],
    ]) {
      const g = greatestCommonMeasure(Rat.seconds(a), Rat.seconds(b));
      expect(isWholeMultipleOf(a, g), `${a} should be a whole multiple of ${g}`).toBe(true);
      expect(isWholeMultipleOf(b, g), `${b} should be a whole multiple of ${g}`).toBe(true);
      // Maximality, stated exactly: g is the greatest common measure iff the
      // two whole multiples it produces are coprime. (Asserting that g*2 fails
      // is wrong -- for a=40, b=20 doubling g to 40 still divides a.)
      const ma = Rat.seconds(a).div(g);
      const mb = Rat.seconds(b).div(g);
      expect(
        gcd(ma.toNumber(), mb.toNumber()),
        `${g} should be maximal: ${ma}/${mb} are not coprime`
      ).toBe(1);
    }
  });

  it('rejects non-positive input', () => {
    expect(() => greatestCommonMeasure(Rat.zero(), Rat.seconds(5))).toThrow(RangeError);
  });
});

describe('whole multiples', () => {
  it('counts bars for the canonical 45/15 case at 128 BPM', () => {
    // 45s work / 15s rest, g=15, k=8 -> bar = 15/8 = 1.875s, BPM = 128
    const bar = Rat.seconds(15).div(8);
    expect(bar.toString()).toBe('15/8');
    expect(wholeMultipleCount('45', bar)).toBe(24);
    expect(wholeMultipleCount('15', bar)).toBe(8);
  });

  it('rejects a count for a non-multiple', () => {
    expect(() => wholeMultipleCount('50', Rat.seconds(15).div(8))).toThrow(RangeError);
  });
});

describe('gcd', () => {
  it('is correct for edge cases', () => {
    expect(gcd(0, 5)).toBe(5);
    expect(gcd(5, 0)).toBe(5);
    expect(gcd(-12, 18)).toBe(6);
    expect(gcd(45, 15)).toBe(15);
  });
});
