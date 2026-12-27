import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { leaveApp, onBack } from '../platform/back';
import type { Language } from '../platform/language';
import { keepFocus } from './focus/keepFocus';

export function App() {
  const { t, i18n } = useTranslation();
  const otherLanguage: Language = i18n.language === 'pt-BR' ? 'en' : 'pt-BR';

  useEffect(() => onBack(() => leaveApp()), []);
  useEffect(() => keepFocus(), []);

  return (
    <main className="welcome">
      <h1 className="welcome__title">{t('app.name')}</h1>
      <p className="welcome__tagline">{t('app.tagline')}</p>
      <p className="welcome__status">{t('foundation.status')}</p>
      <button
        type="button"
        className="button"
        lang={otherLanguage}
        autoFocus
        onMouseEnter={(event) => event.currentTarget.focus()}
        onClick={() => void i18n.changeLanguage(otherLanguage)}
      >
        {t('foundation.switchLanguage')}
      </button>
    </main>
  );
}
