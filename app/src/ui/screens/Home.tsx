import { useTranslation } from 'react-i18next';
import { countOf, type Catalog } from '../../state/lists';
import { useListsState } from '../../state/ListsContext';
import { Button } from '../components/Button';
import { listErrorOf, useCounts, WithCatalog } from '../components/ListStatus';
import { Page } from '../components/Menu';
import { Notice } from '../components/Notice';
import { useFormat } from '../format';
import { useNavigation } from '../navigation';

const SECTIONS = [
  ['live', 'channels', 'home.openGuide'],
  ['movies', 'movies', 'home.openMovies'],
  ['series', 'series', 'home.openSeries'],
] as const;

function Welcome({ catalog }: { catalog: Catalog }) {
  const { t } = useTranslation();
  const { go, openSection } = useNavigation();
  const name = useListsState(
    ({ current, profiles }) => profiles.find(({ id }) => id === current)?.name,
  );
  const failure = useListsState(({ current, failures }) => failures[current ?? '']);
  const isInterrupted = useListsState(({ current, interrupted }) =>
    interrupted.includes(current ?? ''),
  );
  const counts = useCounts();
  const format = useFormat();
  const { manifest } = catalog;
  const totals = {
    channels: countOf(manifest, 'channels'),
    movies: countOf(manifest, 'movies'),
    series: countOf(manifest, 'series'),
  };
  const sections = SECTIONS.filter(([, kind]) => totals[kind] > 0);
  return (
    <section className="welcome">
      <h2 className="hero__title">{t('home.firstTitle')}</h2>
      <p className="welcome__detail">
        <span className="welcome__list">{name}</span>
        <span>{counts(totals).join(', ')}</span>
      </p>
      <div className="actions">
        {sections.map(([section, , label], index) => (
          <Button
            key={section}
            icon={section}
            primary={index === 0}
            autoFocus={index === 0}
            focusId={section}
            onClick={() => openSection(section)}
          >
            {t(label)}
          </Button>
        ))}
      </div>
      {(failure || isInterrupted) && (
        <div className="welcome__problem">
          <Notice>
            <p>
              {failure ? t(`listErrors.${listErrorOf(failure)}.title`) : t('lists.interrupted')}
            </p>
            <p>{t('lists.stillFrom', { date: format.moment(manifest.updatedAt) })}</p>
            <Button focusId="lists" onClick={() => go({ screen: 'profiles' })}>
              {t('lists.see')}
            </Button>
          </Notice>
        </div>
      )}
    </section>
  );
}

export function HomeScreen() {
  return (
    <Page section="home">
      <WithCatalog>{(catalog) => <Welcome catalog={catalog} />}</WithCatalog>
    </Page>
  );
}
