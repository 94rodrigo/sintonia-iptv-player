/** Languages that streams name, by the two ways in which they do it. */
const CODES = {
  portuguese: ['por', 'pt'],
  english: ['eng', 'en'],
  spanish: ['spa', 'es'],
  french: ['fra', 'fre', 'fr'],
  german: ['deu', 'ger', 'de'],
  italian: ['ita', 'it'],
  japanese: ['jpn', 'ja'],
  korean: ['kor', 'ko'],
  chinese: ['zho', 'chi', 'zh'],
  russian: ['rus', 'ru'],
  arabic: ['ara', 'ar'],
  original: ['qaa', 'mis', 'mul'],
} as const;

export type LanguageKey = keyof typeof CODES;

const KEYS = new Map<string, LanguageKey>(
  (Object.keys(CODES) as LanguageKey[]).flatMap((key) =>
    CODES[key].map((code) => [code, key] as const),
  ),
);

/** `por`, `pt` and `pt-BR` are the same. Undefined when it is another one. */
export const languageKey = (code: string): LanguageKey | undefined =>
  KEYS.get(code.trim().toLowerCase().split(/[-_]/)[0] ?? '');
