import { describe, it, expect } from 'vitest';
import { sha256, canonicalJson, hashObject, shortHash } from '../../src/util/hash.mjs';

describe('canonicalJson', () => {
  it('is insensitive to key insertion order', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  });

  it('is order-sensitive for arrays, which are meaningful', () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it('handles nesting and primitives', () => {
    expect(canonicalJson({ z: { y: [1, 'a', true, null] }, a: 1.5 })).toBe(
      '{"a":1.5,"z":{"y":[1,"a",true,null]}}'
    );
  });
});

describe('hashObject', () => {
  it('matches for structurally equal objects regardless of key order', () => {
    const a = { provider: 'kokoro', voice: 'af_heart', options: { speed: 1, speed2: 2 } };
    const b = { options: { speed2: 2, speed: 1 }, voice: 'af_heart', provider: 'kokoro' };
    expect(hashObject(a)).toBe(hashObject(b));
  });

  it('differs when any value changes', () => {
    const base = { provider: 'kokoro', voice: 'af_heart', speed: 1 };
    expect(hashObject(base)).not.toBe(hashObject({ ...base, speed: 1.05 }));
    expect(hashObject(base)).not.toBe(hashObject({ ...base, voice: 'af_bella' }));
  });

  it('produces a stable 64-char hex digest', () => {
    const h = hashObject({ a: 1 });
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashObject({ a: 1 })).toBe(h);
  });
});

describe('sha256 and shortHash', () => {
  it('hashes strings', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('truncates predictably', () => {
    expect(shortHash('0123456789abcdef')).toBe('0123456789ab');
    expect(shortHash('0123456789abcdef', 4)).toBe('0123');
  });
});
