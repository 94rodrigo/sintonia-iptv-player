import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { version } from '../../../package.json';
import { useListsState } from '../../state/ListsContext';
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
        <h2 className="settings__heading">{t('mock.group')}</h2>
        <Option
          title={t('mock.open')}
          detail={t('mock.openDetail')}
          focusId="demo"
          opens
          onClick={() => go({ screen: 'demo' })}
        />
        <Option
          title={t('mock.gallery')}
          detail={t('mock.galleryDetail')}
          focusId="gallery"
          opens
          onClick={() => go({ screen: 'gallery' })}
        />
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
