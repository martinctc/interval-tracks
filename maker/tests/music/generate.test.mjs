import { describe, it, expect } from 'vitest';
import { parseSpec } from '../../src/plan/schema.mjs';
import { buildTimeline } from '../../src/plan/timeline.mjs';
import { defaultPreset, PRESET_NAMES } from '../../src/plan/presets.mjs';
import { STYLES } from '../../src/plan/styles.mjs';
import { generateMusic, planSections, BUILD_BARS, VARY_EVERY_BARS, getStyle } from '../../src/music/generate.mjs';
import { gridPattern, degreeToNote, chordNotes, euclid, MINOR, DORIAN, PHRYGIAN, db } from '../../src/music/styles/common.mjs';
import { Rat } from '../../src/util/rational.mjs';
import { wholeMultipleCount } from '../../src/util/rational.mjs';

const SAMPLES = { bd: 'BD0050.WAV', cp: 'HANDCLP0.wav', hh: 'HT50.WAV', oh: 'OH50.WAV', rim: 'SD0050.WAV', perc: 'LT50.WAV' };
const timelineFor = (name) => buildTimeline(parseSpec(defaultPreset(name)));

/** Every music style the generator registers. */
const GENRES = ['techno', 'house', 'dnb', 'house-chill', 'dark-dubstep-dnb'];

/** Genres whose kick is not four-on-the-floor. */
const BREAKBEAT = new Set(['dnb', 'house-chill', 'dark-dubstep-dnb']);

describe('scale helpers', () => {
  it('maps degrees to note names', () => {
    // A minor: root is a, so degree 1 is b, degree 2 is c.
    expect(degreeToNote(0, 2)).toBe('a2');
    expect(degreeToNote(1, 2)).toBe('b2');
    expect(degreeToNote(2, 2)).toBe('c3');
  });

  it('carries an octave after the scale wraps', () => {
    // degree 7 is the root again, an octave up. Folding into range is bassline's
    // job (it keeps the bass inside a narrow register), not degreeToNote's.
    expect(degreeToNote(7, 2)).toBe('a3');
  });

  it('builds triads in thirds', () => {
    expect(chordNotes(0, 4)).toHaveLength(3);
  });

  it('uses a minor scale by default', () => {
    expect(MINOR).toEqual([0, 2, 3, 5, 7, 8, 10]);
  });

  it('transposes to another root', () => {
    expect(degreeToNote(0, 2, MINOR, 2)).toBe('d2');
    expect(degreeToNote(0, 2, MINOR, 5)).toBe('f2');
    expect(degreeToNote(0, 2, MINOR, 7)).toBe('g2');
  });

  it('builds the same chord shape in a different key', () => {
    expect(chordNotes(0, 4, MINOR, 9)).toEqual(['a4', 'c5', 'e5']);
    expect(chordNotes(0, 4, MINOR, 5)).toEqual(['f4', 'gs4', 'c5']);
  });

  it('offers more than one mode', () => {
    // Dorian raises the sixth, which is what makes house's IV stab major;
    // Phrygian flattens the second.
    expect(DORIAN[5]).toBe(9);
    expect(PHRYGIAN[1]).toBe(1);
  });
});

describe('euclid', () => {
  it('spreads pulses evenly', () => {
    expect(euclid(0, 8).size).toBe(0);
    expect(euclid(8, 8).size).toBe(8);
    expect(euclid(4, 8).size).toBe(4);
  });

  it('honours rotation', () => {
    const straight = [...euclid(3, 8)];
    const rotated = [...euclid(3, 8, 2)];
    expect(rotated.length).toBe(straight.length);
    expect(rotated).not.toEqual(straight);
  });
});

describe('gridPattern', () => {
  it('emits rests where there is no hit', () => {
    expect(gridPattern([0, 2], { steps: 4, token: 'bd' })).toBe('bd ~ bd ~');
  });

  /**
   * Regression: the token was hard-coded to "0", which is right for note() (a
   * scale degree) and wrong for s() (a sound name). Every drum pattern was
   * therefore referencing a sample called "0" instead of bd/hh/cp.
   */
  it('uses the supplied sound id, not a bare zero', () => {
    expect(gridPattern([0], { token: 'bd' })).not.toContain('"0"');
    expect(gridPattern([0], { token: 'bd' })).toContain('bd');
  });

  it('defaults to the 0 token for note patterns', () => {
    expect(gridPattern([0, 1], { steps: 4 })).toBe('0 0 ~ ~');
  });

  it('wraps hits beyond the step count', () => {
    expect(gridPattern([6], { steps: 4, token: 'bd' })).toBe('~ ~ bd ~');
  });

  /**
   * Step count, not hit count, is what costs. Strudel creates a hap per step
   * including rests, and the offline renderer is quadratic in hap count.
   */
  it('keeps the grids compact', () => {
    for (const steps of [4, 8]) {
      expect(gridPattern([0], { steps }).split(' ').length).toBe(steps);
    }
  });
});

describe('planSections', () => {
  it('splits the timeline into bar-aligned runs', () => {
    const timeline = timelineFor('classic-hiit-45-15');
    const runs = planSections(timeline);
    const total = runs.reduce((sum, r) => sum + r.bars, 0);
    const expectedBars = wholeMultipleCount(timeline.totalSec, timeline.tempo.barSeconds);
    expect(total).toBe(expectedBars);
  });

  it('gives runs contiguous absolute bar ranges', () => {
    const runs = planSections(timelineFor('sprint-30-15'));
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i].startBar).toBe(runs[i - 1].endBar);
    }
  });

  it('opens work with a one-bar drop and ends rest with a build', () => {
    const runs = planSections(timelineFor('sprint-30-15'));
    expect(runs[0].kind).toBe('intro');
    expect(runs.some((r) => r.kind === 'drop')).toBe(true);
    // The last run of each rest block is a build.
    const rests = runs.filter((r) => r.kind === 'build');
    expect(rests.length).toBeGreaterThan(0);
    for (const build of rests) expect(build.bars).toBeLessThanOrEqual(BUILD_BARS);
  });

  it('never produces a zero or negative run', () => {
    // Swept across every preset rather than one fixture: this was written against
    // `tabata-20-10`, whose 10s rest is the shortest and so the stress case for
    // the build/chunking arithmetic. That preset is gone, and a single surviving
    // fixture would quietly narrow what the test covers.
    //
    // `bells-only` is excluded because it has no arrangement at all: it never
    // snaps a tempo, so its 5s lead-in is not a whole number of nominal bars and
    // planSections throws. The render path skips music for it by the same
    // reasoning (`wantsMusic`).
    for (const preset of PRESET_NAMES.filter((n) => n !== 'bells-only-45-15')) {
      for (const run of planSections(timelineFor(preset))) {
        expect(run.bars, `${preset} ${run.kind}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('generateMusic', () => {
  it('emits code for every style and preset', () => {
    for (const name of PRESET_NAMES) {
      if (name.includes('bells')) continue;
      const spec = parseSpec(defaultPreset(name));
      const music = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: spec.seed });
      expect(music.code, name).toContain('setcpm(');
      expect(music.code, name).toContain('samples({');
      expect(music.code.length, name).toBeGreaterThan(200);
    }
  });

  /** The parser rejects quoted keys and a base URL string; both bite in practice. */
  it('registers samples with unquoted keys and single-quoted values', () => {
    const music = generateMusic(timelineFor('sprint-30-15'), { samples: SAMPLES, seed: 1 });
    const line = music.code.split('\n')[1];
    expect(line).toBe("samples({bd: 'BD0050.WAV', cp: 'HANDCLP0.wav', hh: 'HT50.WAV', oh: 'OH50.WAV', rim: 'SD0050.WAV', perc: 'LT50.WAV'})");
    expect(line).not.toContain('"/');
  });

  it('quotes pump gain patterns as Strudel strings', () => {
    const music = generateMusic(timelineFor('sprint-30-15'), { samples: SAMPLES, seed: 1 });
    // gain([...]) is a JS array literal and fails at evaluate(); gain("[...]") is
    // the mini-notation pattern the parser accepts.
    expect(music.code).not.toMatch(/\.gain\(\[/);
    expect(music.code).toMatch(/\.gain\("\[[0-9. ]+\]"\)/);
  });

  it('uses setcpm(BPM/4), since one cycle is one bar', () => {
    const music = generateMusic(timelineFor('sprint-30-15'), { samples: SAMPLES, seed: 1 });
    const spec = parseSpec(defaultPreset('sprint-30-15'));
    expect(music.code.split('\n')[0]).toBe(`setcpm(${timelineFor('sprint-30-15').tempo.bpm.toString()} / 4)`);
    void spec;
  });

  it('never references a drum voice the sample map does not provide', () => {
    // s() takes either a sample name or a built-in synth waveform. Only the former
    // has to be in the sample map; "sawtooth" and friends must not be flagged.
    const WAVEFORMS = new Set([
      'sine', 'sawtooth', 'square', 'triangle', 'supersaw', 'pulse', 'white', 'pink', 'brown', 'gray',
    ]);
    const withBanks = {
      ...SAMPLES,
      TR909_bd: 'Bassdrum-01.wav', TR909_cp: 'Clap.wav',
      TR808_bd: 'BD0050.WAV', TR808_cp: 'cp0.wav',
    };
    for (const name of GENRES) {
      const spec = parseSpec({ reps: 4, work: 45, rest: 15, style: name, leadIn: 3 });
      const music = generateMusic(buildTimeline(spec), { samples: withBanks, seed: 1 });
      const used = [...music.code.matchAll(/s\("([^"]*)"\)/g)].flatMap((m) => m[1].split(/\s+/));
      const sounds = new Set(used.map((t) => t.replace(/\*\d+$/, '')).filter((t) => t && t !== '~' && !WAVEFORMS.has(t)));
      expect(sounds.size, name).toBeGreaterThan(1);
      for (const sound of sounds) {
        expect(Object.keys(withBanks), `${name} uses undeclared sample "${sound}"`).toContain(sound);
      }
    }
  });

  it('generates only the requested bar window', () => {
    const timeline = timelineFor('sprint-30-15');
    const whole = generateMusic(timeline, { samples: SAMPLES, seed: 1 });
    const slice = generateMusic(timeline, { samples: SAMPLES, seed: 1, fromBar: 0, toBar: 4 });
    expect(whole.totalBars).toBeGreaterThan(20);
    expect(slice.bars).toBe(4);
    // The whole-track pattern is what made queryArc return 15,681 haps for an
    // 11-cycle slice; a windowed one must be dramatically smaller.
    expect(slice.code.length).toBeLessThan(whole.code.length / 2);
  });

  /**
   * The whole reason for windowing is that a slice can be generated in isolation,
   * so the section a given bar belongs to must not depend on where the window
   * starts. Comparing code strings would not work: a run clipped at a window edge
   * is emitted with a different replicate grouping. Section metadata is the real
   * invariant, and it is what slice boundaries are derived from.
   */
  it('assigns the same section to a bar regardless of the window it is generated in', () => {
    const timeline = timelineFor('sprint-30-15');
    const whole = generateMusic(timeline, { samples: SAMPLES, seed: 1 });
    const mid = generateMusic(timeline, { samples: SAMPLES, seed: 1, fromBar: 4, toBar: 12 });
    // Runs are contiguous and in order, so a bar's section is the last run whose
    // startBar is at or before it.
    const kindAt = (m, bar) => m.sections.filter((s) => s.startBar <= bar).pop().kind;
    const bars = [];
    for (let bar = 4; bar < 12; bar++) bars.push(kindAt(mid, bar));
    expect(bars.length).toBe(8);
    expect(bars).toEqual([4, 5, 6, 7, 8, 9, 10, 11].map((bar) => kindAt(whole, bar)));
  });

  it('is deterministic for a given seed', () => {
    const timeline = timelineFor('sprint-30-15');
    const a = generateMusic(timeline, { samples: SAMPLES, seed: 3 }).code;
    const b = generateMusic(timeline, { samples: SAMPLES, seed: 3 }).code;
    expect(a).toBe(b);
  });

  it('emits silence rather than invalid syntax for an empty window', () => {
    const music = generateMusic(timelineFor('sprint-30-15'), { samples: SAMPLES, seed: 1, fromBar: 999, toBar: 1000 });
    expect(music.code).toContain('silence');
  });

  it('reports the arrangement it will play', () => {
    const timeline = timelineFor('sprint-30-15');
    const music = generateMusic(timeline, { samples: SAMPLES, seed: 1 });
    expect(music.style).toBe('techno');
    // The tempo the plan derived, not a literal: a frozen number here turns every
    // future range change into a failing test that looks like a regression.
    expect(music.bpm).toBe(timeline.tempo.bpm.toString());
    expect(music.sections.some((s) => s.kind === 'work')).toBe(true);
  });

  it('varies the bassline across bars but not every bar', () => {
    const timeline = timelineFor('sprint-30-15');
    const music = generateMusic(timeline, { samples: SAMPLES, seed: 1 });
    expect(VARY_EVERY_BARS).toBeGreaterThan(1);
    const patterns = new Set(music.code.match(/note\("[a-g0-9~ ]*"\)\.s\("sawtooth"\)[^,]*?\.lpf\([^)]*\)/g) ?? []);
    // Several rotation positions, but rotation only advances every VARY_EVERY_BARS,
    // so four bars share one pattern rather than all four differing.
    expect(patterns.size).toBeGreaterThan(1);
    expect(patterns.size).toBeLessThanOrEqual(Math.ceil(music.totalBars / VARY_EVERY_BARS));
  });
});

describe('db', () => {
  it('converts decibels to a linear multiplier', () => {
    expect(db(0)).toBe(1);
    expect(db(-6)).toBeCloseTo(0.5012, 3);
    expect(db(-20)).toBeCloseTo(0.1, 4);
  });

  it('never returns a negative multiplier', () => {
    // gain() is linear, so a negative decibels value written as a bare number
    // amplifies instead of attenuating. This is the whole reason db() exists.
    for (const d of [-40, -20, -12, -8, -1]) expect(db(d), `${d}dB`).toBeGreaterThan(0);
  });
});

describe('generated gains', () => {
  it('emits only positive numeric gains, never a bare negative number', () => {
    // Regression: `.gain(-20)` was a 20x amplification that clipped every slice to
    // full scale and made the quiet sections the loudest thing in the mix.
    for (const name of GENRES) {
      const spec = parseSpec({ reps: 4, work: 45, rest: 15, style: name, leadIn: 3 });
      const code = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: 1 }).code;
      const gains = [...code.matchAll(/\.gain\((-?[\d.]+)\)/g)].map((m) => Number(m[1]));
      expect(gains.length, name).toBeGreaterThan(10);
      for (const g of gains) {
        expect(g, `${name} emits gain(${g})`).toBeGreaterThan(0);
        expect(g, `${name} emits gain(${g})`).toBeLessThanOrEqual(1.5);
      }
    }
  });

  it('leaves no uninterpolated template syntax in the code', () => {
    // A style line written with single quotes instead of backticks emits its
    // ${...} literally, and Strudel fails with "Unexpected token" pointing at a
    // column in the middle of the arrangement. The error names neither the style
    // nor the line, so this guards the whole generator instead.
    for (const name of GENRES) {
      const spec = parseSpec({ reps: 4, work: 45, rest: 15, style: name, leadIn: 3 });
      const code = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: 1 }).code;
      expect(code, `${name} emitted un-interpolated template syntax`).not.toMatch(/\$\{|undefined|NaN/);
      // Every gain must be a plain number literal Strudel can parse.
      expect(code, `${name} leaked a helper call into the code`).not.toMatch(/\bdb\(/);
    }
  });

  /**
   * Regression: every sequence was 7 tokens where it should have been 8, and the
   * chord stab was 3 tokens.
   *
   * A mini-notation sequence of N tokens spans one cycle = one 4/4 bar, so its
   * steps sit 4/N beats apart. 7 tokens puts hats and claps at 0.57-beat
   * intervals, so they drift across every bar against a four-on-the-floor kick,
   * and 3 tokens fills the bar with a triplet. Both read as deliberately
   * off-beat techno rather than as an accident - which is what it was.
   */
  it('keeps every sequence on the beat grid', () => {
    const EVEN = new Set([1, 2, 4, 8, 16, 32]);
    for (const name of GENRES) {
      const spec = parseSpec({ reps: 4, work: 45, rest: 15, style: name, leadIn: 3 });
      const code = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: 1 }).code;
      const patterns = new Set([...code.matchAll(/(?:s|note)\("([^"]*)"\)/g)].map((m) => m[1]));
      expect(patterns.size, name).toBeGreaterThan(3);
      for (const pattern of patterns) {
        // `[a4 c5 e5]` is one step holding a stacked chord, so it counts once.
        const steps = pattern.replace(/\[[^\]]*\]/g, '~').split(/\s+/).filter(Boolean);
        expect(EVEN.has(steps.length), `${name}: "${pattern}" has ${steps.length} steps, splitting the bar into ${(4 / steps.length).toFixed(3)} beats`).toBe(true);
      }
    }
  });

  it('stabs chords simultaneously rather than as slowcat single notes', () => {
    const source = generateMusic(timelineFor('sprint-30-15'), { samples: SAMPLES, seed: 1 }).code;
    // [] stacks the notes into one chord; <> would alternate one note per bar.
    expect(source).toMatch(/note\("[^"]*\[[a-g0-9 ]+\][^"]*"\)/);
    expect(source).not.toMatch(/note\("[^"]*<[a-g0-9 ]+>[^"]*"\)/);
  });

  it('puts house claps on beats 2 and 4, not the offbeats', () => {
    const spec = parseSpec({ reps: 1, work: 45, rest: 15, style: 'house', leadIn: 0 });
    const source = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: 1 }).code;
    expect(source).toContain('s("~ ~ cp ~ ~ ~ cp ~")');
    expect(source).not.toContain('s("~ ~ ~ cp ~ ~ ~ cp")');
  });

  it('uses the classic DnB two-step kick and backbeat snare', () => {
    const spec = parseSpec({ reps: 1, work: 45, rest: 15, style: 'dnb', leadIn: 0 });
    const source = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: 1 }).code;
    expect(source).toContain('s("bd ~ ~ ~ ~ bd ~ ~")');
    expect(source).toContain('s("~ ~ rim ~ ~ ~ rim ~")');
  });

  it('uses the same two-step skeleton for house-chill, at softer gains', () => {
    const spec = parseSpec({ reps: 1, work: 45, rest: 15, style: 'house-chill', leadIn: 0 });
    const source = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: 1 }).code;
    expect(source).toContain('s("bd ~ ~ ~ ~ bd ~ ~")');
    expect(source).toContain('s("~ ~ cp ~ ~ ~ cp ~")');
  });

  it('puts techno hats on the offbeats', () => {
    const spec = parseSpec({ reps: 1, work: 45, rest: 15, style: 'techno', leadIn: 0 });
    const source = generateMusic(buildTimeline(spec), { samples: SAMPLES, seed: 1 }).code;
    expect(source).toContain('s("~ hh ~ hh ~ hh ~ oh")');
    expect(source).not.toContain('s("hh ~ hh ~ hh ~ ~ oh")');
  });

  it('positions a windowed pattern at its absolute bar', () => {
    // Without the shift the pattern sits at cycle 0 while the renderer queries it
    // tens of bars later, and queryArc tiles it across the slice.
    const timeline = timelineFor('sprint-30-15');
    expect(generateMusic(timeline, { samples: SAMPLES, seed: 1 }).code).not.toContain('.late(');
    expect(generateMusic(timeline, { samples: SAMPLES, seed: 1, fromBar: 12, toBar: 16 }).code).toContain('.late(12)');
  });
});

describe('getStyle', () => {
  it('resolves every genre', () => {
    for (const name of GENRES) expect(getStyle(name).name).toBe(name);
  });

  it('rejects an unknown style', () => {
    expect(() => getStyle('disco')).toThrow(/unknown style/);
  });

  it('gives every style a target tempo and range', () => {
    for (const name of GENRES) {
      const style = getStyle(name);
      expect(style.targetBpm, name).toBeGreaterThan(0);
      expect(style.bpmRange[0], name).toBeLessThan(style.targetBpm);
      expect(style.bpmRange[1], name).toBeGreaterThan(style.targetBpm);
    }
  });

  /**
   * The tempo metadata exists twice on purpose — src/plan/styles.mjs is the only
   * music-side knowledge snap.mjs is allowed, and src/music/styles/ is where the
   * arrangement lives — and nothing but this test keeps them together. Techno's
   * two copies drifted once already: the plan copy said 128 while the music copy
   * said 128 with a different range, and the snap search picked a tempo the
   * arrangement had never been reasoned about.
   */
  it('agrees with the plan-side tempo metadata snap.mjs actually reads', () => {
    for (const name of GENRES) {
      const music = getStyle(name);
      const plan = STYLES[name];
      expect(plan, `${name} is missing from src/plan/styles.mjs`).toBeDefined();
      expect(plan.targetBpm, `${name} targetBpm`).toBe(music.targetBpm);
      expect(plan.bpmRange, `${name} bpmRange`).toEqual(music.bpmRange);
    }
  });
});

/**
 * Regression: each genre was hard-wired to A minor with `chordNotes(0, 4)`, so
 * the work section rotated the same three bass pitches (a, d, f) and the same
 * `<a4 c5 e5>` stab under every style. Only the drums and filters changed, which
 * is why techno, house and dnb were confusable by ear. Each style now carries a
 * key, mode and chord degree, and these guard that they stay distinct.
 */
describe('style identity', () => {
  const ctx = { barIndex: 0, barInSection: 1, barsInSection: 8, degree: 0, seedIndex: 0 };
  const names = GENRES;
  const notesOf = (source) =>
    [...source.matchAll(/note\("([^"]*)"\)/g)]
      .flatMap((m) => m[1].split(/\s+/))
      .filter((t) => t && t !== '~');

  it('gives every genre its own key', () => {
    const keys = names.map((n) => getStyle(n).key);
    for (const n of names) expect(Number.isInteger(getStyle(n).key), n).toBe(true);
    expect(new Set(keys).size).toBe(names.length);
  });

  it('plays a different bassline in every genre', () => {
    const bass = names.map((n) => notesOf(getStyle(n).section('work', ctx).bass.join(' ')).join(' '));
    expect(new Set(bass).size).toBe(names.length);
  });

  it('plays a different chord stab in every genre', () => {
    const chords = names.map((n) => notesOf(getStyle(n).section('work', ctx).chords.join(' ')).join(' '));
    expect(new Set(chords).size).toBe(names.length);
  });

  it('writes the intro/relief/build sub in the style key, not a fixed c', () => {
    for (const n of names) {
      const style = getStyle(n);
      const low = ['build', 'relief']
        .flatMap((kind) => style.section(kind, ctx).bass)
        .join(' ');
      if (!low) continue;
      expect(low, `${n} still drones on a fixed c`).not.toMatch(/note\("c\d?"\)/);
    }
  });
});

/** Every style must supply every section kind, or the generator emits holes. */
describe('style completeness', () => {
  const ctx = { barIndex: 0, barInSection: 0, barsInSection: 8, degree: 0, seedIndex: 0 };
  for (const name of GENRES) {
    it(`${name} answers every section kind`, () => {
      const style = getStyle(name);
      for (const kind of ['intro', 'build', 'work', 'drop', 'relief', 'outro']) {
        const section = style.section(kind, ctx);
        expect(section, `${name}/${kind}`).toBeTruthy();
        expect(Array.isArray(section.drums), `${name}/${kind}`).toBe(true);
        expect(Array.isArray(section.bass), `${name}/${kind}`).toBe(true);
        expect(Array.isArray(section.chords), `${name}/${kind}`).toBe(true);
      }
    });

    /**
     * The four-to-the-floor genres must land a kick on the downbeat, which is the
     * same instant as the work bell. The breakbeat genres are half-time by design,
     * so they get a separate assertion - kick on the downbeat, and a snare/clap
     * backbeat - rather than being bent into the four-on-the-floor shape.
     */
    if (BREAKBEAT.has(name)) {
      it(`${name} puts the kick on the downbeat and a backbeat, not four-on-the-floor`, () => {
        const source = getStyle(name).section('work', ctx).drums.join(' ');
        expect(source).toMatch(/s\("bd/);
        expect(source).toMatch(/\b(rim|cp)\b/);
      });
    } else {
      it(`${name} puts the kick on the downbeat of every work bar`, () => {
        expect(getStyle(name).section('work', ctx).drums.join(' ')).toMatch(/s\("(?:TR909_bd\*4|bd bd bd bd)/);
      });
    }
  }
});