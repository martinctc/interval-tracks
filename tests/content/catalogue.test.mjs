import { describe, it, expect, beforeAll } from 'vitest';
import { loadCatalogue, phrasesIn, catalogueCategories, findFormViolations, CATEGORIES } from '../../src/content/catalogue.mjs';
import { expandTemplate, buildTokenMap, capitaliseSentences, templateTokens, TemplateError } from '../../src/content/templates.mjs';
import { parseSpec } from '../../src/plan/schema.mjs';
import { paths } from '../../src/util/paths.mjs';
import { readJson, writeJson } from '../../src/util/fs.mjs';

let catalogue;
beforeAll(async () => {
  catalogue = await loadCatalogue();
});

describe('catalogue loading', () => {
  it('loads and validates the shipped catalogue', () => {
    expect(catalogue.count).toBeGreaterThan(50);
    expect(catalogue.version).toBe(1);
  });

  it('indexes phrases by category and by id', () => {
    expect(phrasesIn(catalogue, 'encouragement').length).toBeGreaterThan(10);
    expect(catalogue.byId.get('enc.killing_it')).toBeTruthy();
    expect(catalogue.byId.get('enc.killing_it').text).toBe("You're killing it.");
  });

  it('contains no form category', () => {
    expect(catalogueCategories(catalogue)).not.toContain('form');
  });

  it('uses only known categories', () => {
    for (const name of catalogueCategories(catalogue)) expect(CATEGORIES).toContain(name);
  });
});

/** D2 is the rule most likely to be broken by a well-meaning catalogue edit. */
describe('workout-agnostic enforcement (D2)', () => {
  it('the shipped catalogue is clean', () => {
    expect(findFormViolations(catalogue)).toEqual([]);
  });

  it('flags coaching that names a movement', () => {
    const dirty = {
      version: 1,
      categories: [
        {
          name: 'encouragement',
          phrases: [
            { id: 'x', text: 'Keep your squat depth up.', weight: 1 },
            { id: 'y', text: 'Stay light on your feet.', weight: 1 },
          ],
        },
      ],
    };
    const terms = findFormViolations(dirty).map((v) => v.term);
    expect(terms).toContain('squat');
    expect(terms.some((t) => t.includes('light on your feet'))).toBe(true);
  });

  it('rejects a form category outright, with an explanation', async () => {
    const bad = {
      version: 1,
      categories: [
        { name: 'form', phrases: [{ id: 'f1', text: 'Brace your core.' }] },
        { name: 'outro', phrases: [{ id: 'o1', text: 'Nice work.' }] },
      ],
    };
    await writeJson(paths.catalogue(), bad);
    try {
      await expect(loadCatalogue()).rejects.toThrow(/"form" category was removed/);
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(paths.catalogue(), { force: true });
    }
  });

  it('rejects a catalogue containing movement coaching', async () => {
    const bad = {
      version: 1,
      categories: [
        { name: 'encouragement', phrases: [{ id: 'x', text: 'Keep your squat depth up.' }] },
      ],
    };
    await writeJson(paths.catalogue(), bad);
    try {
      await expect(loadCatalogue()).rejects.toThrow(/workout-specific coaching/);
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(paths.catalogue(), { force: true });
    }
  });

  it('falls back to the seed when no live catalogue exists', async () => {
    const catalogue2 = await loadCatalogue();
    expect(catalogue2.source).toMatch(/catalogue\.seed\.json$/);
  });
});

describe('catalogue validation', () => {
  it('rejects duplicate ids', async () => {
    const bad = {
      version: 1,
      categories: [
        { name: 'outro', phrases: [{ id: 'dup', text: 'One.' }, { id: 'dup', text: 'Two.' }] },
      ],
    };
    await writeJson(paths.catalogue(), bad);
    try {
      await expect(loadCatalogue()).rejects.toThrow(/duplicate phrase id/);
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(paths.catalogue(), { force: true });
    }
  });

  it('rejects an unknown template token', async () => {
    const bad = {
      version: 1,
      categories: [{ name: 'outro', phrases: [{ id: 'x', text: 'Good job {mojo}.' }] }],
    };
    await writeJson(paths.catalogue(), bad);
    try {
      await expect(loadCatalogue()).rejects.toThrow();
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(paths.catalogue(), { force: true });
    }
  });

  it('rejects mutually exclusive rep constraints', async () => {
    const bad = {
      version: 1,
      categories: [
        { name: 'outro', phrases: [{ id: 'x', text: 'Hi.', onlyAtRep: 3, notAfterRep: 5 }] },
      ],
    };
    await writeJson(paths.catalogue(), bad);
    try {
      await expect(loadCatalogue()).rejects.toThrow();
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(paths.catalogue(), { force: true });
    }
  });

  it('strips $comment keys so a documented catalogue still validates', async () => {
    const documented = await readJson(paths.catalogueSeed());
    expect(documented.$comment).toBeTruthy();
    // The seed loaded successfully despite $comment at the top level.
    expect(catalogue.count).toBeGreaterThan(50);
  });
});

describe('templates', () => {
  const spec = parseSpec({ reps: 12, work: 45, rest: 15, label: 'HIIT' });

  it('fills every documented token', () => {
    const values = buildTokenMap({ spec, n: 7 });
    expect(values.label).toBe('HIIT');
    expect(values.n).toBe(7);
    expect(values.total).toBe(12);
    expect(values.remaining).toBe(5);
    expect(values.done).toBe(6);
    expect(values.work).toBe('forty-five');
    expect(values.rest).toBe('fifteen');
    expect(values.reps).toBe('twelve');
  });

  it('expands a progress phrase', () => {
    const values = buildTokenMap({ spec, n: 7 });
    expect(expandTemplate("That's {n} down, {remaining} to go.", values)).toBe("That's 7 down, 5 to go.");
  });

  it('throws on an unknown token rather than leaving it in the text', () => {
    expect(() => expandTemplate('{mojo}', {})).toThrow(TemplateError);
  });

  it('throws when a token has no value for this cue', () => {
    expect(() => expandTemplate('{secs}', { secs: null })).toThrow(TemplateError);
  });

  it('lists the tokens in a template', () => {
    expect(templateTokens('{n} of {total}')).toEqual(['n', 'total']);
    expect(templateTokens('no tokens here')).toEqual([]);
  });
});

describe('capitaliseSentences', () => {
  it('capitalises the start and each new sentence', () => {
    expect(capitaliseSentences('forty-five seconds work. twelve rounds.')).toBe('Forty-five seconds work. Twelve rounds.');
  });

  it('leaves an acronym label alone', () => {
    expect(capitaliseSentences('HIIT circuit. twelve rounds.')).toBe('HIIT circuit. Twelve rounds.');
  });

  it('handles empty and punctuation-heavy text', () => {
    expect(capitaliseSentences('')).toBe('');
    expect(capitaliseSentences('go! then stop? yes.')).toBe('Go! Then stop? Yes.');
  });
});
