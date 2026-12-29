import {
  app as enApp,
  page as enPage,
  profile as enProfile,
  profiles as enProfiles,
} from '../i18n/en.json';
import {
  app as ptApp,
  page as ptPage,
  profile as ptProfile,
  profiles as ptProfiles,
} from '../i18n/pt-BR.json';

// Only these parts, and not every text of the app.
const TEXTS: Record<string, object> = {
  en: { app: enApp, page: enPage, profile: enProfile, profiles: enProfiles },
  'pt-BR': { app: ptApp, page: ptPage, profile: ptProfile, profiles: ptProfiles },
};

/** The same keys as in the app, in the language that the TV put in the page. */
export function translator(language: string): (key: string) => string {
  const texts = TEXTS[language] ?? TEXTS['en'];
  return (key) => {
    let found: unknown = texts;
    for (const part of key.split('.'))
      found = (found as Record<string, unknown> | undefined)?.[part];
    return typeof found === 'string' ? found : key;
  };
}
