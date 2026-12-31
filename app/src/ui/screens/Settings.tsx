import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { version } from '../../../package.json';
import { readSetting } from '../../data/settings';
import { useListsState } from '../../state/ListsContext';
import { useSubtitlesState } from '../../state/SubtitlesContext';
import { Page } from '../components/Menu';
import { Option } from '../components/Option';
import { Panel } from '../components/Overlay';
import { useFormat } from '../format';
import { useNavigation } from '../navigation';
import { LanguageOptions } from './Setup';

export function SettingsScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { profiles } = useListsState();
  const { language } = useSubtitlesState();
  const format = useFormat();
  const [choosing, setChoosing] = useState(false);
  const close = () => setChoosing(false);
  return (
    <Page section="settings">
      <div className="settings" data-scroll="y">
        <Option
          icon="list"
          opens
          title={t('settings.lists')}
          value={t('settings.listsDetail', {
            count: profiles.length,
            number: format.number(profiles.length),
          })}
          focusId="lists"
          autoFocus
          onClick={() => go({ screen: 'profiles' })}
        />
        <Option
          icon="globe"
          title={t('settings.language')}
          value={t('language.current')}
          focusId="language"
          opens
          onClick={() => setChoosing(true)}
        />
        <Option
          icon="subtitles"
          title={t('settings.subtitles')}
          value={t(`subtitles.languages.${language}`)}
          focusId="subtitles"
          opens
          onClick={() => go({ screen: 'subtitles' })}
        />
        {readSetting('review') === '1' && (
          <>
            <h2 className="settings__heading">{t('settings.review')}</h2>
            <Option
              title={t('settings.gallery')}
              detail={t('settings.galleryDetail')}
              focusId="gallery"
              opens
              onClick={() => go({ screen: 'gallery' })}
            />
          </>
        )}
        <p className="settings__about">{t('settings.aboutDetail', { version })}</p>
      </div>
      {choosing && (
        <Panel title={t('settings.language')} onClose={close}>
          <LanguageOptions onChosen={close} />
        </Panel>
      )}
    </Page>
  );
}
