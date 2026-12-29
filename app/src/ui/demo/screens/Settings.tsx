import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Page } from '../../components/Menu';
import { Choice, Option } from '../../components/Option';
import { Panel } from '../../components/Overlay';
import { SubtitleLook, SubtitleText } from '../../components/Subtitles';
import { useNavigation } from '../../navigation';
import { Artwork } from '../Artwork';
import { useDemo } from '../DemoState';

export function SettingsScreen() {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { subtitleLanguage, setSubtitleLanguage, used, setUsed } = useDemo();
  const [open, setOpen] = useState(false);
  return (
    <Page section="settings">
      <div className="settings" data-scroll="y">
        <Option
          icon="subtitles"
          title={t('settings.subtitles')}
          opens
          autoFocus
          focusId="subtitles"
          onClick={() => setOpen(true)}
        />
        <Option
          icon="phone"
          title={t('mock.pair')}
          detail={t('mock.pairDetail')}
          opens
          focusId="pair"
          onClick={() => go({ screen: 'pair' })}
        />
        <Option
          title={t('mock.used')}
          detail={t('mock.usedDetail')}
          toggle
          checked={used}
          onClick={() => setUsed(!used)}
        />
      </div>
      {open && (
        <Panel title={t('settings.subtitles')} onClose={() => setOpen(false)}>
          <div className="look">
            <Artwork seed={11} />
            <SubtitleText lines={[t('subtitles.preview')]} />
          </div>
          <Choice
            title={t('subtitles.language')}
            options={['pt-BR', 'en'] as const}
            value={subtitleLanguage}
            labelOf={(language) => t(`language.${language}`)}
            onChange={setSubtitleLanguage}
          />
          <SubtitleLook />
        </Panel>
      )}
    </Page>
  );
}
