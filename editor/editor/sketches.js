/**
 * Short A/B sketches for the mini editor.
 *
 * Each sketch is an 8-bar-ready one-bar loop built from the same sample map the
 * renderer uses. Everything here is verified Strudel syntax: `//` comments, `$:`
 * to layer, and `[a b c]` for a simultaneous chord (`<...>` alternates).
 *
 * The DnB pair deliberately keeps both feels side by side: classic two-step and
 * the old half-time version, so the choice can be made by ear.
 */

const starter = (s) => `// Starter groove. One bar loops until you press Stop.
// Comments use // or /* */ - a # comment makes the whole pattern fail silently.
// Each unlabelled block replaces the last one; prefix a block with $: to layer.

${s}

$: s("bd cp hh cp bd cp hh oh")
  .gain(0.65)
  .lpf(2200)
  .room(0.15)

$: note("a1 ~ d2 ~ f2 ~ ~ g1")
  .s("sawtooth")
  .decay(0.12)
  .lpf(500)
  .gain(0.45)`;

const techno = (s) => `// Tight club techno: 909 kick, offbeat hats, clap on 2/4,
// rolling offbeat bass, and a stacked (not alternating) chord.
${s}

$: s("TR909_bd*4").gain(0.95)
$: s("~ ~ TR909_cp ~ ~ ~ TR909_cp ~").gain(0.45)
$: s("~ hh ~ hh ~ hh ~ oh").gain(0.34)

$: note("a2 ~ d3 ~ f3 ~ ~ a2").s("sawtooth").decay(0.12).lpf(420).gain(0.5)
$: note("[a4 c5 e5]").s("square").decay(0.09).lpf(2400).gain(0.16)`;

const house = (s) => `// House: 909 kick, clap on 2/4 (not 2&/4&), open hats on
// the offbeats, and a stackedAm7 stab two times per bar.
${s}

$: s("TR909_bd*4").gain(0.85).room(0.05)
$: s("~ ~ TR909_cp ~ ~ ~ TR909_cp ~").gain(0.42)
$: s("~ oh ~ oh ~ oh ~ oh").gain(0.28)
$: s("hh*8").gain("[0.18 0.28]*4").pan("[0.35 0.65]*4")

$: note("a2 ~ a2 ~ c3 ~ a2 ~").s("sawtooth").decay(0.2).lpf(520).gain(0.5)
$: note("~ ~ ~ [a3 c4 e4 g4] ~ ~ ~ [a3 c4 e4 g4]").s("sawtooth").decay(0.12).lpf(2400).gain(0.2)`;

const dnbClassic = (s) => `// Classic DnB two-step at 174 BPM: kick 1 and the & of 3,
// snare on 2 and 4. Compare with the half-time sketch below.
${s}

$: note("f2 ~ ~ ~ ~ f2 ~ ~").s("sine").decay(0.35).gain(0.6)
$: note("~ ~ ~ [f3 a3 c4] ~ ~ ~ [f3 a3 c4]").s("sawtooth").decay(0.1).lpf(2800).gain(0.12)

$: s("bd ~ ~ ~ ~ bd ~ ~").gain(0.95)
$: s("~ ~ rim ~ ~ ~ rim ~").gain(0.6)
$: s("hh*8").gain(0.26)
$: s("~ rim ~ rim ~ rim ~ rim").gain(0.12)`;

const dnbHalftime = (s) => `// Rejected A/B reference: the old half-time feel. Kick 1
// and 2&, snare on 2 only. The classic two-step won the ear test.
${s}

$: note("f2 ~ ~ ~ ~ ~ ~ ~").s("sine").decay(0.4).gain(0.6)
$: note("[f3 a3 c4]").s("sawtooth").decay(0.12).lpf(2400).gain(0.12)

$: s("bd ~ ~ bd ~ ~ ~ ~").gain(0.95)
$: s("~ ~ rim ~ ~ ~ ~ ~").gain(0.6)
$: s("hh*8").gain(0.26)`;

const chill = (s) => `// House-chill: softer two-step, sine sub, warm stacked pad.
${s}

$: note("g2 ~ ~ ~ ~ g2 ~ ~").s("sine").decay(0.5).gain(0.55)
$: note("[g3 a3 d4]").s("sawtooth").attack(0.4).release(2).lpf(950).gain(0.12)

$: s("bd ~ ~ ~ ~ bd ~ ~").gain(0.85)
$: s("~ ~ cp ~ ~ ~ cp ~").gain(0.32)
$: s("hh*8").gain(0.18).hpf(6500)`;

const dark = (s) => `// Dark dubstep/DnB: half-time kick, clap on 3, stepped
// lowpass wobble, sub, and a short delayed stab.
${s}

$: note("e2 ~ ~ e2 ~ ~ b2 ~").s("sawtooth").attack(0.005).release(0.22).lpf("120 900 260 760 140 640 200 820").shape(0.5).gain(0.21)
$: note("e2").s("sine").attack(0.01).release(0.5).gain(0.27)
$: note("[e3 g3 b3]").s("sawtooth").attack(0.01).release(0.35).lpf(700).delay(0.35).delaytime(0.375).delayfeedback(0.3).gain(0.06)

$: s("TR909_bd ~ ~ ~ ~ ~ TR909_bd ~").gain(0.7)
$: s("~ ~ ~ ~ TR909_cp ~ ~ ~").gain(0.33)
$: s("hh ~ hh ~ hh ~ hh ~").gain(0.17).hpf(7000)`;

export const SKETCHES = [
  { id: 'starter', label: 'Starter', bpm: 128, code: starter },
  { id: 'techno', label: 'Techno — tight club', bpm: 144, code: techno },
  { id: 'house', label: 'House — 2/4 backbeat', bpm: 128, code: house },
  { id: 'dnb-classic', label: 'DnB — classic two-step', bpm: 174, code: dnbClassic },
  { id: 'dnb-halftime', label: 'DnB — half-time (rejected A/B)', bpm: 174, code: dnbHalftime },
  { id: 'house-chill', label: 'House-chill — soft break', bpm: 176, code: chill },
  { id: 'dark-dubstep', label: 'Dark dubstep/DnB — half-time', bpm: 172, code: dark },
];
