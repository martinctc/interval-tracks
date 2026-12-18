import { createHash } from 'node:crypto';

/**
 * Stable content hash. Used as the cache key for synthesised voice clips, so
 * that changing the text, voice, provider, or speed invalidates correctly and
 * nothing else does. Keys are order-sensitive on object keys, so callers must
 * pass a canonicalised value (see canonicalJson).
 */
export function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * JSON with object keys sorted recursively, so that two structurally equal
 * objects always hash identically regardless of insertion order.
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function hashObject(value) {
  return sha256(canonicalJson(value));
}

/** Short, human-readable prefix of a hash for log lines and filenames. */
export function shortHash(hash, length = 12) {
  return hash.slice(0, length);
}
