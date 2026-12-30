import { useTranslation } from 'react-i18next';
import { DemoProvider } from './DemoState';
import { SubtitleDemo } from './Player';

/** Mockup of what the next version brings, with made-up content. */
export function DemoApp() {
  const { t } = useTranslation();
  return (
    <DemoProvider>
      <SubtitleDemo />
      <p className="mock-tag">{t('mock.tag')}</p>
    </DemoProvider>
  );
}
