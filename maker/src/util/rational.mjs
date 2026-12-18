/**
 * Exact rational arithmetic.
 *
 * Interval lengths are frequently non-integer (22.5s work, a bar length of
 * 1.875s) and the bar-snap algorithm in src/plan/snap.mjs has to reason about
 * them exactly. Binary floats cannot represent 0.1 or 1/3, so every duration in
 * this project travels as a Rat rather than a Number.
 *
 * Numerator and denominator are plain Numbers, not BigInt: our magnitudes stay
 * far below 2^53 (seconds up to ~3600, denominators under ~10^6), so integer
 * arithmetic here is exact. `assertExact` guards the input side.
 */

function assertFinite(value, label) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number, got ${value}`);
  }
}

export function gcd(a, b) {
  a = Math.abs(Math.trunc(a));
  b = Math.abs(Math.trunc(b));
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}

/**
 * Parse a decimal literal ("45", "22.5", ".5", "-1.25") or a fraction ("1/3")
 * to an exact rational. Going through the literal string avoids inheriting
 * binary float error, and accepting "n/d" means a Rat can round-trip through
 * its own toString().
 */
export function parseDecimal(input) {
  const str = String(input).trim();
  const fraction = /^([+-]?\d+)\s*\/\s*(\d+)$/.exec(str);
  if (fraction) return new Rat(Number(fraction[1]), Number(fraction[2]));
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(str);
  if (!match || (!match[2] && !match[3])) {
    throw new SyntaxError(`cannot parse ${JSON.stringify(input)} as a decimal or fraction`);
  }
  const [, sign, whole = '', frac = ''] = match;
  const numerator = Number(`${whole}${frac}` || '0');
  const denominator = 10 ** frac.length;
  return new Rat(sign === '-' ? -numerator : numerator, denominator);
}

export class Rat {
  constructor(numerator, denominator = 1) {
    assertFinite(numerator, 'numerator');
    assertFinite(denominator, 'denominator');
    if (denominator === 0) throw new RangeError('denominator must not be zero');
    if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
      throw new TypeError(`rational components must be integers, got ${numerator}/${denominator}`);
    }
    if (denominator < 0) {
      numerator = -numerator;
      denominator = -denominator;
    }
    const divisor = gcd(numerator, denominator) || 1;
    this.n = numerator / divisor;
    this.d = denominator / divisor;
    Object.freeze(this);
  }

  /** Accepts a Rat, a Number, or a decimal string. */
  static of(value) {
    if (value instanceof Rat) return value;
    if (typeof value === 'number') return parseDecimal(value);
    if (typeof value === 'string') return parseDecimal(value);
    throw new TypeError(`cannot coerce ${typeof value} to Rat`);
  }

  /** Alias that documents intent at call sites dealing in durations. */
  static seconds(value) {
    return Rat.of(value);
  }

  static zero() {
    return ZERO;
  }
  static one() {
    return ONE;
  }

  add(other) {
    const o = Rat.of(other);
    return new Rat(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  sub(other) {
    const o = Rat.of(other);
    return new Rat(this.n * o.d - o.n * this.d, this.d * o.d);
  }
  mul(other) {
    const o = Rat.of(other);
    return new Rat(this.n * o.n, this.d * o.d);
  }
  div(other) {
    const o = Rat.of(other);
    if (o.n === 0) throw new RangeError('division by zero rational');
    return new Rat(this.n * o.d, this.d * o.n);
  }
  neg() {
    return new Rat(-this.n, this.d);
  }
  abs() {
    return this.n < 0 ? this.neg() : this;
  }

  cmp(other) {
    const o = Rat.of(other);
    const left = this.n * o.d;
    const right = o.n * this.d;
    return left < right ? -1 : left > right ? 1 : 0;
  }
  lt(other) {
    return this.cmp(other) < 0;
  }
  lte(other) {
    return this.cmp(other) <= 0;
  }
  gt(other) {
    return this.cmp(other) > 0;
  }
  gte(other) {
    return this.cmp(other) >= 0;
  }
  eq(other) {
    return this.cmp(other) === 0;
  }

  isInteger() {
    return this.d === 1;
  }
  isPositive() {
    return this.n > 0;
  }

  toNumber() {
    return this.n / this.d;
  }

  /** Exact string, never a float. "45/2" or "45". */
  toString() {
    return this.d === 1 ? `${this.n}` : `${this.n}/${this.d}`;
  }

  toJSON() {
    return this.toString();
  }

  floor() {
    return Math.floor(this.toNumber());
  }
  ceil() {
    return Math.ceil(this.toNumber());
  }
  round() {
    return Math.round(this.toNumber());
  }
}

const ZERO = new Rat(0);
const ONE = new Rat(1);

/**
 * The greatest common measure of two rationals: the largest positive rational
 * g such that a/g and b/g are both integers.
 *
 * This is the `g` that the bar-snap algorithm divides by. For work=45, rest=15
 * it yields 15. For work=22.5, rest=15 it yields 7.5 (22.5/7.5 = 3, 15/7.5 = 2).
 *
 * With a = an/ad and b = bn/bd in lowest terms:
 *   a/g and b/g are integers  <=>  g = gcd(an*bd, bn*ad) / (ad*bd)
 */
export function greatestCommonMeasure(a, b) {
  const x = Rat.of(a);
  const y = Rat.of(b);
  if (!x.isPositive() || !y.isPositive()) {
    throw new RangeError('greatestCommonMeasure requires positive inputs');
  }
  return new Rat(gcd(x.n * y.d, y.n * x.d), x.d * y.d);
}

/** True when value/unit is a positive integer, i.e. unit divides value exactly. */
export function isWholeMultipleOf(value, unit) {
  const quotient = Rat.of(value).div(Rat.of(unit));
  return quotient.isInteger() && quotient.isPositive();
}

/** value/unit as a whole number, assuming isWholeMultipleOf(value, unit). */
export function wholeMultipleCount(value, unit) {
  const quotient = Rat.of(value).div(Rat.of(unit));
  if (!quotient.isInteger() || !quotient.isPositive()) {
    throw new RangeError(`${value} is not a positive whole multiple of ${unit}`);
  }
  return quotient.toNumber();
}
