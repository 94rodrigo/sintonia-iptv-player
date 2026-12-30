import { useTranslation } from 'react-i18next';
import { LIST_ERRORS, ListError, type ListErrorCode } from '../components/ListStatus';
import { ERROR_CODES, ErrorMessage, Message, type ErrorCode } from '../components/Message';
import { Option } from '../components/Option';
import { Scale } from '../components/Scale';
import { TuningEye } from '../components/TuningEye';
import { moveFocus } from '../focus/spatial';
import { useScreenState } from '../navigation';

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

type Sample = 'type' | 'loading' | 'empty' | ErrorCode | `list:${ListErrorCode}`;
const SAMPLES: Sample[] = [
  'type',
  'loading',
  'empty',
  ...LIST_ERRORS.map((code) => `list:${code}` as const),
  ...ERROR_CODES,
];
const isError = (sample: Sample): sample is ErrorCode =>
  ERROR_CODES.some((code) => code === sample);
const listErrorIn = (sample: Sample): ListErrorCode | undefined =>
  LIST_ERRORS.find((code) => sample === `list:${code}`);

export function GalleryScreen() {
  const { t } = useTranslation();
  const [sample, setSample] = useScreenState<Sample>('sample', 'type');
  const listError = listErrorIn(sample);
  const titleOf = (item: Sample) => {
    const code = listErrorIn(item);
    if (code) return t(`listErrors.${code}.title`);
    return t(isError(item) ? `errors.${item}.title` : `gallery.${item}`);
  };
  return (
    <main className="gallery">
      <h1 className="page__title">{t('gallery.title')}</h1>
      <div className="gallery__list" data-scroll="y" data-focus-group="">
        {SAMPLES.map((item) => (
          <Option
            key={item}
            title={titleOf(item)}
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
            title={t('favorites.channels.none')}
            detail={t('favorites.channels.noneDetail')}
          />
        )}
        {listError && <ListError code={listError} sample onAction={() => moveFocus('left')} />}
        {isError(sample) && <ErrorMessage code={sample} onAction={() => moveFocus('left')} />}
      </div>
    </main>
  );
}
