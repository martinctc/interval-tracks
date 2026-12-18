/**
 * The only place in the project that writes to the console. Modules return
 * data and let the CLI decide how to present it (see AGENTS.md).
 */

const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

let currentLevel = LEVELS.info;
let sink = console;

export function setLevel(level) {
  if (!(level in LEVELS)) throw new Error(`unknown log level: ${level}`);
  currentLevel = LEVELS[level];
}

export function getLevel() {
  return Object.keys(LEVELS).find((k) => LEVELS[k] === currentLevel);
}

/** Route output somewhere other than the console (used by tests). */
export function setSink(next) {
  sink = next;
}

function emit(level, stream, args) {
  if (LEVELS[level] > currentLevel) return;
  sink[stream](...args);
}

export const log = {
  error: (...args) => emit('error', 'error', args),
  warn: (...args) => emit('warn', 'warn', args),
  info: (...args) => emit('info', 'log', args),
  debug: (...args) => emit('debug', 'log', args),
};
