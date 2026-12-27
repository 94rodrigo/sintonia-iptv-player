import { describe, expect, it } from 'vitest';
import { createI18n, resources } from '.';

type Tree = { [key: string]: string | Tree };

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function entries(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[prefix + key, value] as [string, string]]
      : entries(value, `${prefix}${key}.`),
  );
}

// Languages may have different plural forms, so keys compare without them.
const keys = (tree: Tree) =>
  [...new Set(entries(tree).map(([key]) => key.replace(PLURAL_SUFFIX, '')))].sort();

const placeholders = (text: string) => (text.match(/{{\s*[\w.]+/g) ?? []).sort();

describe('translations', () => {
  const en = resources.en.translation;
  const ptBR = resources['pt-BR'].translation;

  it('has the same keys in both languages', () => {
    expect(keys(ptBR)).toEqual(keys(en));
  });

  it.each([
    ['en', en],
    ['pt-BR', ptBR],
  ])('has no empty text in %s', (_language, tree) => {
    expect(entries(tree).filter(([, text]) => text.trim() === '')).toEqual([]);
  });

  it('uses the same placeholders in both languages', () => {
    const translated = new Map(entries(ptBR));
    for (const [key, text] of entries(en)) {
      const other = translated.get(key);
      if (other !== undefined) expect(placeholders(other), key).toEqual(placeholders(text));
    }
  });

  it('updates the document language when it changes', async () => {
    const i18n = await createI18n('en');
    expect(document.documentElement.lang).toBe('en');
    await i18n.changeLanguage('pt-BR');
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(i18n.t('app.tagline')).toBe(ptBR.app.tagline);
  });

  it('falls back to English for an unknown language', async () => {
    const i18n = await createI18n('en');
    await i18n.changeLanguage('fr');
    expect(i18n.t('app.tagline')).toBe(en.app.tagline);
    expect(document.documentElement.lang).toBe('en');
  });

  it('falls back to English for a text missing in the current language', async () => {
    const i18n = await createI18n('pt-BR');
    i18n.addResourceBundle('en', 'test', { onlyEnglish: 'Only in English' });
    expect(i18n.t('test:onlyEnglish')).toBe('Only in English');
  });

  it('starts in Portuguese when asked to', async () => {
    const i18n = await createI18n('pt-BR');
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(i18n.t('app.tagline')).toBe(ptBR.app.tagline);
  });

  it('shows names from the provider as they are, without HTML escaping', async () => {
    const i18n = await createI18n('en');
    i18n.addResourceBundle('en', 'test', { playing: 'Playing {{name}}' });
    const name = `Tom & "Jerry" <HD> d'été`;
    expect(i18n.t('test:playing', { name })).toBe(`Playing ${name}`);
  });
});
