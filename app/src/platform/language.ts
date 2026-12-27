export const LANGUAGES = ['en', 'pt-BR'] as const;
export type Language = (typeof LANGUAGES)[number];

/** First-run language: pt-BR when the TV uses it, English otherwise. */
export function detectLanguage(tvLanguage: string | undefined): Language {
  const tag = (tvLanguage ?? '').toLowerCase().replace('_', '-');
  return tag === 'pt' || tag.startsWith('pt-br') ? 'pt-BR' : 'en';
}
