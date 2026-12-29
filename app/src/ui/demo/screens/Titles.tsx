import { useTranslation } from 'react-i18next';
import { Categories } from '../../components/Categories';
import { Button } from '../../components/Button';
import { Page } from '../../components/Menu';
import { Message } from '../../components/Message';
import { Option } from '../../components/Option';
import { Scale } from '../../components/Scale';
import { VirtualGrid } from '../../components/VirtualGrid';
import { Artwork } from '../Artwork';
import {
  ALL,
  episodeOf,
  episodesOf,
  FAVORITES,
  movieCategories,
  seasonsOf,
  seriesCategories,
  titlesOf,
} from '../content';
import { useCategoryItems } from '../categories';
import { useDemo } from '../DemoState';
import { clock, useFormat } from '../../format';
import { useNavigation, useScreenState, type TitleKind } from '../../navigation';

/** The grid of films or series. */
export function TitlesScreen({ kind }: { kind: TitleKind }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { favorites } = useDemo();
  const itemsOf = useCategoryItems();
  const [category, setCategory] = useScreenState('category', ALL);
  const shown = titlesOf(kind).filter(
    (title) =>
      category === ALL ||
      (category === FAVORITES ? favorites.has(`${kind}:${title.id}`) : title.category === category),
  );

  return (
    <Page section={kind === 'movie' ? 'movies' : 'series'}>
      <div className="browse">
        <Categories
          categories={itemsOf(kind === 'movie' ? movieCategories : seriesCategories)}
          current={category}
          autoFocus={shown.length === 0}
          onChange={(chosen) => setCategory(chosen ?? ALL)}
        />
        {shown.length > 0 ? (
          <div className="browse__posters">
            <VirtualGrid
              key={category}
              name={`titles:${category}`}
              focusId="titles"
              label={t(kind === 'movie' ? 'menu.movies' : 'menu.series')}
              count={shown.length}
              columns={5}
              rowHeight={414}
              visibleRows={2.1}
              restingRow={0}
              autoFocus
              onSelect={(index) => {
                const title = shown[index];
                if (title) go({ screen: 'title', kind, id: title.id });
              }}
              renderItem={(index) => {
                const title = shown[index];
                if (!title) return null;
                return (
                  <div className="poster">
                    <div className="poster__picture">
                      <Artwork seed={title.art} />
                    </div>
                    <span className="poster__title">{title.name}</span>
                  </div>
                );
              }}
            />
          </div>
        ) : (
          <Message
            icon="star"
            title={t('title.emptyFavorites')}
            detail={t('title.emptyFavoritesDetail')}
          />
        )}
      </div>
    </Page>
  );
}

export function TitleScreen({ kind, id }: { kind: TitleKind; id: number }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { favorites, toggleFavorite, progress } = useDemo();
  const format = useFormat();
  const title = titlesOf(kind)[id];
  const seasons = title && kind === 'series' ? seasonsOf(title) : 0;
  const key = `${kind}:${id}`;
  // The episode in progress, or the first one.
  const started = Object.keys(progress)
    .filter((watched) => watched.startsWith(`${key}:`) && (progress[watched] ?? 0) > 0)
    .map((watched) => Number(watched.split(':')[2]))
    .sort((a, b) => b - a)[0];
  const current = title && kind === 'series' ? episodeOf(title, started ?? 101) : undefined;
  const [season, setSeason] = useScreenState('season', current?.season ?? 1);
  if (!title) return null;

  const favorite = favorites.has(key);
  const watched = progress[key] ?? 0;
  const watch = (extra: { episode?: number; restart?: boolean } = {}) =>
    go({ screen: 'watch', kind, id, ...extra });

  return (
    <main className={kind === 'series' ? 'title title--series' : 'title'}>
      <div className="title__poster">
        <Artwork seed={title.art} />
      </div>
      <div className="title__text">
        <h1 className="title__name">{title.name}</h1>
        <p className="title__facts">
          <span>{title.year}</span>
          <span>{title.category}</span>
          {kind === 'movie' && (
            <span>{t('common.minutes', { number: format.number(title.minutes) })}</span>
          )}
        </p>
        {watched > 0 && (
          <Scale
            value={watched / title.minutes}
            label={t('common.percent', { number: Math.round((watched / title.minutes) * 100) })}
          />
        )}
        <div className="actions">
          {kind === 'movie' && (
            <Button primary icon="play" autoFocus focusId="watch" onClick={() => watch()}>
              {watched > 0 ? t('title.resume', { time: clock(watched) }) : t('title.watch')}
            </Button>
          )}
          {current && (
            <Button
              primary
              icon="play"
              autoFocus
              focusId="watch"
              onClick={() => watch({ episode: current.id })}
            >
              {t(started === undefined ? 'title.watchEpisode' : 'title.resumeEpisode', {
                episode: t('title.episode', { season: current.season, number: current.number }),
              })}
            </Button>
          )}
          {watched > 0 && (
            <Button icon="restart" focusId="restart" onClick={() => watch({ restart: true })}>
              {t('title.restart')}
            </Button>
          )}
          <Button
            icon="star"
            iconFilled={favorite}
            focusId="favorite"
            onClick={() => toggleFavorite(key)}
          >
            {t(favorite ? 'common.unfavorite' : 'common.favorite')}
          </Button>
        </div>
        <p className="title__synopsis">{title.synopsis}</p>
      </div>
      {kind === 'series' && (
        <div className="episodes">
          <div
            className="episodes__seasons"
            role="radiogroup"
            aria-label={t('title.seasons')}
            data-scroll="y"
            data-focus-group=""
          >
            {Array.from({ length: seasons }, (_, index) => index + 1).map((number) => (
              <Option
                key={number}
                title={t('title.season', { number })}
                checked={number === season}
                focusId={`season:${number}`}
                onClick={() => setSeason(number)}
              />
            ))}
          </div>
          <div className="episodes__list" key={season} data-scroll="y">
            {episodesOf(title, season).map((episode) => (
              <Option
                key={episode.id}
                title={episode.name}
                detail={
                  <>
                    <span>{t('title.episode', { season, number: episode.number })}</span>
                    <span>{t('common.minutes', { number: format.number(episode.minutes) })}</span>
                  </>
                }
                value={
                  (progress[`${key}:${episode.id}`] ?? 0) > 0 && (
                    <Scale
                      small
                      value={(progress[`${key}:${episode.id}`] ?? 0) / episode.minutes}
                      label={t('common.percent', {
                        number: Math.round(
                          ((progress[`${key}:${episode.id}`] ?? 0) / episode.minutes) * 100,
                        ),
                      })}
                    />
                  )
                }
                focusId={`episode:${episode.id}`}
                onClick={() => watch({ episode: episode.id })}
              />
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
