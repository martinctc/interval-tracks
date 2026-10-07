import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path to the repository root, regardless of cwd. */
export const projectRoot = path.resolve(fileURLToPath(import.meta.url), '..', '..', '..');

export function fromRoot(...parts) {
  return path.join(projectRoot, ...parts);
}

export const paths = {
  root: projectRoot,
  content: fromRoot('content'),
  presets: fromRoot('presets'),
  cache: fromRoot('cache'),
  out: fromRoot('out'),
  voices: () => path.join(fromRoot('cache'), 'voices'),
  drums: () => path.join(fromRoot('cache'), 'drums'),
  /** Transformers.js caches Kokoro weights inside node_modules — see preflight. */
  modelCache: () => path.join(fromRoot('node_modules'), '@huggingface', 'transformers', '.cache'),
  catalogue: () => path.join(fromRoot('content'), 'catalogue.json'),
  catalogueSeed: () => path.join(fromRoot('content'), 'catalogue.seed.json'),
};
