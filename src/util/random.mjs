/**
 * Deterministic seeded PRNG (mulberry32).
 *
 * Determinism is a project invariant: same seed + same spec must produce an
 * identical output. Every random choice - which encouragement line is used, drum
 * humanisation, any noise - goes through this, never Math.random().
 *
 * AGENTS.md points at src/audio/dsp.mjs for this; it lives here instead because
 * content selection needs it too, and util is the lower layer.
 */
export function createRandom(seed = 1) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    /** Float in [0, 1). */
    next,
    /** Integer in [0, max). */
    int: (max) => Math.floor(next() * max),
    /** Pick one element. Throws on an empty list rather than returning undefined. */
    pick: (items) => {
      if (items.length === 0) throw new Error('pick() from an empty list');
      return items[Math.floor(next() * items.length)];
    },
    /** True with probability p. */
    chance: (p) => next() < p,
    /** Fisher-Yates, returning a new array. */
    shuffle: (items) => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}
