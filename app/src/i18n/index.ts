import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LANGUAGES, type Language } from '../platform/language';
import en from './en.json';
import ptBR from './pt-BR.json';

export const resources = {
  en: { translation: en },
  'pt-BR': { translation: ptBR },
} satisfies Record<Language, { translation: typeof en }>;

export async function createI18n(language: Language): Promise<i18n> {
  const instance = i18next.createInstance();
  instance.on('languageChanged', (current) => {
    document.documentElement.lang = current;
  });
  await instance.use(initReactI18next).init({
    lng: language,
    fallbackLng: 'en',
    supportedLngs: [...LANGUAGES],
    load: 'currentOnly',
    resources,
    // React already escapes rendered text.
    interpolation: { escapeValue: false },
  });
  return instance;
}
