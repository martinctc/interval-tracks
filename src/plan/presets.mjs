/**
 * Named workout presets. Each is a *partial* spec: parseSpec fills the rest, so
 * adding a preset never has to restate defaults that may change.
 *
 * Presets describe uniform intervals only. Non-uniform structures (a real
 * Tabata's 20/10 then 40/20 halves, or a pyramid) are not expressible in the
 * current model and are a future addition, not an oversight.
 *
 * Every preset names techno. House and dnb still exist and still render, but the
 * three were indistinguishable by ear and dnb put its rest louder than its work,
 * so one style is the only one anyone can actually judge. Nothing was deleted:
 * the alternatives are a `--style` flag and `itm score` away, and they become
 * worth revisiting once a single track is actually worth listening to.
 */

export const PRESETS = {
  'classic-hiit-45-15': {
    summary: '12 rounds of 45s work / 15s rest',
    spec: { name: 'classic-hiit-45-15', reps: 12, work: 45, rest: 15, leadIn: 5, coolDown: 20, style: 'techno' },
  },
  'emom-45-15': {
    summary: '10 rounds of 45s work / 15s rest, continuous',
    spec: { name: 'emom-45-15', reps: 10, work: 45, rest: 15, leadIn: 10, coolDown: 15, style: 'techno' },
  },
  // `emom-10-0` (10 × 60s, no rest gap) was removed: an interval workout with no
  // rest is not an interval workout. The schema still accepts `rest: 0` for an
  // ad-hoc `-R 0` request, and the continuous code paths stay tested, but no
  // preset ships one and the publish catalogue has no continuous track.
  'sprint-30-15': {
    summary: '8 rounds of 30s work / 15s rest',
    spec: { name: 'sprint-30-15', reps: 8, work: 30, rest: 15, leadIn: 5, coolDown: 15, style: 'techno' },
  },
  'steady-30-30': {
    summary: '8 rounds of 30s work / 30s rest',
    spec: { name: 'steady-30-30', reps: 8, work: 30, rest: 30, leadIn: 5, coolDown: 15, style: 'techno' },
  },
  // `tabata-20-10` and `long-90-60` were removed alongside the site launch: 20/10
  // and 90/60 are not shapes anyone asked for, and carrying them meant rendering
  // and reviewing tracks nobody was going to use. Both are one `--work`/`--rest`
  // pair away for anyone who wants them back.
  'bells-only-45-15': {
    summary: 'bells and voice only, no music engine',
    spec: { name: 'bells-only-45-15', reps: 8, work: 45, rest: 15, leadIn: 5, coolDown: 15, style: 'bells-only' },
  },
};

export const PRESET_NAMES = Object.keys(PRESETS);

export function getPreset(name) {
  return PRESETS[name] ?? null;
}

/** Partial spec for a preset, ready to hand to parseSpec. */
export function defaultPreset(name) {
  const preset = getPreset(name);
  if (!preset) {
    throw new Error(`unknown preset "${name}". Try one of: ${PRESET_NAMES.join(', ')}`);
  }
  return { ...preset.spec };
}

export function listPresets() {
  return PRESET_NAMES.map((name) => ({ name, summary: PRESETS[name].summary }));
}