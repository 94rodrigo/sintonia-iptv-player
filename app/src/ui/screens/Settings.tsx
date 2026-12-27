import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { version } from '../../../package.json';
import { Page } from '../components/Menu';
import { ERROR_CODES, ErrorMessage, Message, type ErrorCode } from '../components/Message';
import { Choice, Option } from '../components/Option';
import { Panel } from '../components/Overlay';
import { Scale } from '../components/Scale';
import { SubtitleLook, SubtitleText } from '../components/Subtitles';
import { TuningEye } from '../components/TuningEye';
import { Artwork } from '../demo/Artwork';
import { useDemo } from '../demo/DemoState';
import { moveFocus } from '../focus/spatial';
import { useFormat } from '../format';
import { useNavigation, useScreenState } from '../navigation';
import { LanguageOptions } from './Setup';

export function SettingsScreen() {
  const { t } = useTranslation();
  const { go, restart } = useNavigation();
  const { profiles, subtitleLanguage, setSubtitleLanguage, used, setUsed } = useDemo();
  const format = useFormat();
  const [panel, setPanel] = useState<'subtitles' | 'language' | null>(null);
  const close = () => setPanel(null);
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
          icon="subtitles"
          title={t('settings.subtitles')}
          opens
          onClick={() => setPanel('subtitles')}
        />
        <Option
          icon="globe"
          title={t('settings.language')}
          value={t('language.current')}
          opens
          onClick={() => setPanel('language')}
        />
        <h2 className="settings__heading">{t('mock.group')}</h2>
        <Option
          title={t('mock.gallery')}
          detail={t('mock.galleryDetail')}
          focusId="gallery"
          opens
          onClick={() => go({ screen: 'gallery' })}
        />
        <Option
          title={t('mock.restart')}
          detail={t('mock.restartDetail')}
          opens
          onClick={() => {
            setUsed(false);
            restart({ screen: 'language' });
          }}
        />
        <Option
          title={t('mock.used')}
          detail={t('mock.usedDetail')}
          toggle
          checked={used}
          onClick={() => setUsed(!used)}
        />
        <p className="settings__about">{t('settings.aboutDetail', { version })}</p>
      </div>
      {panel === 'subtitles' && (
        <Panel title={t('settings.subtitles')} onClose={close}>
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
      {panel === 'language' && (
        <Panel title={t('settings.language')} onClose={close}>
          <LanguageOptions onChosen={close} />
        </Panel>
      )}
    </Page>
  );
}

const COLORS = [
  ['surface', 'gallery.surface'],
  ['accent', 'gallery.focus'],
  ['needle', 'gallery.needle'],
] as const;

function TypeSample() {
  const { t } = useTranslation();
  return (
    <div className="samples">
      <p className="samples__display">{t('gallery.display')}</p>
      <p className="samples__title">{t('gallery.title2')}</p>
      <p className="samples__heading">{t('gallery.heading')}</p>
      <p>{t('gallery.body')}</p>
      <p className="samples__caption">{t('gallery.caption')}</p>
      <div className="samples__colors">
        {COLORS.map(([color, label]) => (
          <span key={color} className={`swatch swatch--${color}`}>
            {t(label)}
          </span>
        ))}
      </div>
      <Scale value={0.62} label={t('player.position')} />
    </div>
  );
}

function LoadingSample() {
  const { t } = useTranslation();
  return (
    <div className="samples">
      <TuningEye large label={t('common.loading')} />
      <div className="skeleton" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div className="skeleton__row" key={index} />
        ))}
      </div>
    </div>
  );
}

type Sample = 'type' | 'loading' | 'empty' | ErrorCode;
const SAMPLES: Sample[] = ['type', 'loading', 'empty', ...ERROR_CODES];
const isError = (sample: Sample): sample is ErrorCode =>
  ERROR_CODES.some((code) => code === sample);

export function GalleryScreen() {
  const { t } = useTranslation();
  const [sample, setSample] = useScreenState<Sample>('sample', 'type');
  return (
    <main className="gallery">
      <h1 className="page__title">{t('gallery.title')}</h1>
      <div className="gallery__list" data-scroll="y" data-focus-group="">
        {SAMPLES.map((item) => (
          <Option
            key={item}
            title={t(isError(item) ? `errors.${item}.title` : `gallery.${item}`)}
            checked={item === sample}
            autoFocus={item === sample}
            onFocus={() => setSample(item)}
            onClick={() => moveFocus('right')}
          />
        ))}
      </div>
      <div className="gallery__sample">
        {sample === 'type' && <TypeSample />}
        {sample === 'loading' && <LoadingSample />}
        {sample === 'empty' && (
          <Message
            icon="star"
            title={t('live.emptyFavorites')}
            detail={t('live.emptyFavoritesDetail')}
          />
        )}
        {isError(sample) && <ErrorMessage code={sample} onAction={() => moveFocus('left')} />}
      </div>
    </main>
  );
}
