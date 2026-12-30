import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Items } from '../../domain/catalog';
import type { FailureCode } from '../../domain/failure';
import {
  episodeToWatch,
  isFinished,
  partOf,
  resumeOf,
  type Origin,
  type TitleKind,
  type Watched,
} from '../../domain/marks';
import type { Details, SeriesEpisode } from '../../domain/xtream';
import { KEY } from '../../platform/keys';
import { useLists, useListsState } from '../../state/ListsContext';
import type { SeriesPage } from '../../state/titles';
import { useFound, useMovieDetails, useSeriesPage } from '../../state/useTitle';
import { Button } from '../components/Button';
import { ChannelMark } from '../components/ChannelMark';
import { Icon } from '../components/Icon';
import { Plate } from '../components/ListStatus';
import { Panel } from '../components/Overlay';
import { Scale } from '../components/Scale';
import { VirtualGrid } from '../components/VirtualGrid';
import { clock, useFormat } from '../format';
import { TuningEye } from '../components/TuningEye';
import { focusQuietly, moveFocus } from '../focus/spatial';
import {
  useFocusOnArrival,
  useFocusOnLateArrival,
  useNavigation,
  useScreenState,
} from '../navigation';

interface PageProps<K extends TitleKind> {
  list: string;
  item: Items[K];
  origin: Origin;
}

/** Leaves out what the provider did not say. */
function Facts({ item, details }: { item: Items[TitleKind]; details: Details | null | undefined }) {
  const { t } = useTranslation();
  const format = useFormat();
  const year = details?.year ?? item.year;
  const rating = details?.rating ?? item.rating;
  return (
    <p className="title__facts">
      {year !== null && <span>{year}</span>}
      {details?.genre && <span className="title__genre">{details.genre}</span>}
      {details?.minutes ? (
        <span>{t('common.minutes', { number: format.number(details.minutes) })}</span>
      ) : null}
      {rating !== null && <span>{t('title.rating', { number: format.decimal(rating) })}</span>}
    </p>
  );
}

/** What it is about. Holds its place while it is on its way. */
function About({
  details,
  short = false,
}: {
  details: Details | null | undefined;
  short?: boolean;
}) {
  const { t } = useTranslation();
  if (details === undefined) return <div className="skeleton__row title__waiting" />;
  if (details === null) return null;
  const { plot, director, cast } = details;
  return (
    <>
      {plot && <p className="title__synopsis">{plot}</p>}
      {!short && director && (
        <p className="title__people">{t('title.director', { names: director })}</p>
      )}
      {!short && cast && <p className="title__people">{t('title.cast', { names: cast })}</p>}
    </>
  );
}

/** Of each press, over a text that does not fit: four lines. */
const SCROLL_STEP = 176;

/** Everything the provider tells, which does not fit over the episodes. */
function AboutPanel({ details, onClose }: { details: Details; onClose: () => void }) {
  const { t } = useTranslation();
  const { plot, director, cast } = details;
  const text = useRef<HTMLDivElement>(null);
  const [hasMore, setMore] = useState(false);
  const look = () => {
    const area = text.current;
    if (area) setMore(area.scrollTop + area.clientHeight < area.scrollHeight - 1);
  };
  useLayoutEffect(look, []);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.keyCode === KEY.down ? 1 : event.keyCode === KEY.up ? -1 : 0;
    if (step === 0 || !text.current) return;
    text.current.scrollTop += step * SCROLL_STEP;
    event.preventDefault();
  };
  return (
    <Panel title={t('title.about')} onClose={onClose}>
      <div onKeyDown={onKeyDown}>
        <div className="about" data-scroll="y" ref={text} onScroll={look}>
          {plot && <p>{plot}</p>}
          {director && <p className="about__names">{t('title.director', { names: director })}</p>}
          {cast && <p className="about__names">{t('title.cast', { names: cast })}</p>}
        </div>
        <p className="about__more" aria-hidden="true">
          {hasMore && <Icon name="down" />}
        </p>
        <Button autoFocus onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
    </Panel>
  );
}

function FavoriteButton({ kind, item, origin }: PageProps<TitleKind> & { kind: TitleKind }) {
  const { t } = useTranslation();
  const { titles } = useLists();
  const isFavorite = useListsState(({ marks }) => {
    const favorites: readonly { id: string }[] = marks[kind];
    return favorites.some(({ id }) => id === item.id);
  });
  return (
    <Button
      icon="star"
      iconFilled={isFavorite}
      focusId="favorite"
      onClick={() => titles.toggleFavorite(kind, item, origin)}
    >
      {t(isFavorite ? 'common.unfavorite' : 'common.favorite')}
    </Button>
  );
}

const useWatched = (kind: TitleKind, id: string): Watched | undefined =>
  useListsState(({ marks }) => marks.watched.find((mark) => mark.kind === kind && mark.id === id));

function MoviePage({ list, item, origin }: PageProps<'movies'>) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  useFocusOnArrival();
  const details = useMovieDetails(item);
  const watched = useWatched('movies', item.id);
  const last = watched && resumeOf(watched);
  const watch = (restart = false) =>
    go({ screen: 'watch', list, kind: 'movies', id: item.id, origin, episode: null, restart });
  return (
    <main className="title">
      <div className="title__poster">
        <ChannelMark name={item.name} logo={item.logo} />
      </div>
      <div className="title__text">
        <h1 className="title__name">{item.name}</h1>
        <Facts item={item} details={details} />
        {last && (
          <Scale
            value={partOf(last)}
            label={t('common.percent', { number: Math.round(partOf(last) * 100) })}
          />
        )}
        <div className="actions">
          <Button primary icon="play" autoFocus focusId="watch" onClick={() => watch()}>
            {last ? t('title.resume', { time: clock(last.position / 60) }) : t('title.watch')}
          </Button>
          {last && (
            <Button icon="restart" focusId="restart" onClick={() => watch(true)}>
              {t('title.restart')}
            </Button>
          )}
          <FavoriteButton kind="movies" list={list} item={item} origin={origin} />
        </div>
        <About details={details} />
      </div>
    </main>
  );
}

/** "S2 E5", or the number of a special. */
export function useEpisodeCode() {
  const { t } = useTranslation();
  return ({ season, episode }: Pick<SeriesEpisode, 'season' | 'episode'>) =>
    season === 0
      ? t('title.special', { number: episode })
      : t('title.episode', { season, number: episode });
}

function EpisodeRow({
  episode,
  watched,
}: {
  episode: SeriesEpisode;
  watched?: Watched | undefined;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const seen = watched?.seen.get(episode.id);
  const part = seen ? (isFinished(seen) ? 1 : partOf(seen)) : 0;
  return (
    <div className="channel">
      <span className="channel__number">{episode.episode}</span>
      <span className="channel__text">
        <span className="channel__name">
          <span className="channel__label">
            {episode.name || t('title.untitled', { number: episode.episode })}
          </span>
        </span>
        <span className="channel__program">
          {episode.minutes ? (
            <span>{t('common.minutes', { number: format.number(episode.minutes) })}</span>
          ) : null}
          {part > 0 && <span>{t('common.percent', { number: Math.round(part * 100) })}</span>}
        </span>
      </span>
      {part > 0 && (
        <span className="episodes__part">
          <Scale
            small
            value={part}
            label={t('common.percent', { number: Math.round(part * 100) })}
          />
        </span>
      )}
    </div>
  );
}

interface EpisodesProps {
  page: SeriesPage;
  current: SeriesEpisode | null;
  watched: Watched | undefined;
  onWatch: (episode: SeriesEpisode) => void;
}

function Episodes({ page, current, watched, onWatch }: EpisodesProps) {
  const { t } = useTranslation();
  const { episodes } = page;
  useFocusOnLateArrival('watch');
  const seasons = useMemo(
    () =>
      [...new Set(episodes.map(({ season }) => season))].sort((a, b) => (a || 1e9) - (b || 1e9)),
    [episodes],
  );
  const [chosen, setSeason] = useScreenState<number | null>('season', null);
  const isKnown = chosen !== null && seasons.includes(chosen);
  const season = isKnown ? chosen : (current?.season ?? seasons[0] ?? 0);
  const position = Math.max(0, seasons.indexOf(season));
  const choose = (index: number) => setSeason(seasons[index] ?? null);
  const shown = useMemo(
    () => episodes.filter((episode) => episode.season === season),
    [episodes, season],
  );
  if (episodes.length === 0) return <p className="episodes__none">{t('title.noEpisodes')}</p>;
  return (
    <div className="episodes">
      <div className="episodes__seasons">
        <VirtualGrid
          name="seasons"
          label={t('title.seasons')}
          count={seasons.length}
          rowHeight={76}
          visibleRows={8}
          restingRow={3}
          initial={position}
          chosen={position}
          onActive={choose}
          onSelect={(index) => {
            if (index === position) moveFocus('right');
            else choose(index);
          }}
          renderItem={(index) => (
            <div className="category">
              <span className="category__name">
                {seasons[index] === 0
                  ? t('title.specials')
                  : t('title.season', { number: seasons[index] })}
              </span>
            </div>
          )}
        />
      </div>
      <div className="episodes__list">
        <VirtualGrid
          key={season}
          name={`episodes:${season}`}
          focusId="episodes"
          label={t('title.episodes')}
          count={shown.length}
          rowHeight={104}
          visibleRows={6}
          restingRow={2}
          initial={Math.max(
            0,
            shown.findIndex(({ id }) => id === current?.id),
          )}
          onSelect={(index) => {
            const episode = shown[index];
            if (episode) onWatch(episode);
          }}
          renderItem={(index) => {
            const episode = shown[index];
            return episode && <EpisodeRow episode={episode} watched={watched} />;
          }}
        />
      </div>
    </div>
  );
}

/** The provider did not send the episodes. */
interface NoAnswerProps {
  list: string;
  code: FailureCode;
  onRetry: () => void;
}

function NoAnswer({ list, code, onRetry }: NoAnswerProps) {
  const { t } = useTranslation();
  const { back, openLists } = useNavigation();
  const known = code === 'offline' || code === 'credentials' || code === 'expired' ? code : null;
  return (
    <div className="episodes__none" role="alert">
      <h2 className="episodes__problem">
        {t(known ? `listErrors.${known}.title` : 'title.noAnswer')}
      </h2>
      <p>{t(known ? `listErrors.${known}.detail` : 'title.noAnswerDetail')}</p>
      <div className="actions">
        {code === 'credentials' && (
          <Button
            primary
            focusId="edit"
            onClick={() => openLists(list, { screen: 'profile', id: list })}
          >
            {t('errors.editList')}
          </Button>
        )}
        {code === 'expired' ? (
          <Button primary focusId="back" onClick={back}>
            {t('common.back')}
          </Button>
        ) : (
          <Button icon="refresh" focusId="retry" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )}
      </div>
    </div>
  );
}

function SeriesTitle({ list, item, origin }: PageProps<'series'>) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const codeOf = useEpisodeCode();
  useFocusOnArrival();
  const { page, failure, retry } = useSeriesPage(item);
  const watched = useWatched('series', item.id);
  const current = page
    ? episodeToWatch(page.episodes, watched)
    : ((watched && resumeOf(watched)?.episode) ?? null);
  const seen = current && watched?.seen.get(current.id);
  const isResuming = Boolean(seen && !isFinished(seen));
  const watch = (episode: SeriesEpisode) =>
    go({ screen: 'watch', list, kind: 'series', id: item.id, origin, episode: episode.id });
  // OK before the episodes arrive counts for when they do, if the user stays.
  const [isWaiting, setWaiting] = useState(false);
  const latest = useRef(watch);
  useEffect(() => {
    latest.current = watch;
  });
  const first = isWaiting ? current : null;
  useEffect(() => {
    if (first) latest.current(first);
  }, [first]);
  const isEmpty = page !== null && page.episodes.length === 0;
  if (isWaiting && (failure || isEmpty)) setWaiting(false);
  // Trying again does not solve these, and the screen offers what does.
  const isRefused = !current && (failure === 'credentials' || failure === 'expired');
  const [isReading, setReading] = useState(false);
  const about = page?.details;
  return (
    <main className="title title--series">
      <div className="title__poster">
        <ChannelMark name={item.name} logo={item.logo} />
      </div>
      <div className="title__text">
        <h1 className="title__name">{item.name}</h1>
        <Facts item={item} details={page?.details} />
        <div className="actions" onBlur={() => setWaiting(false)}>
          {!isEmpty && (
            <Button
              primary={!isRefused}
              icon="play"
              autoFocus
              focusId="watch"
              onClick={() => {
                if (current) watch(current);
                else {
                  if (failure) retry();
                  setWaiting(true);
                }
              }}
            >
              {current
                ? t(isResuming ? 'title.resumeEpisode' : 'title.watchEpisode', {
                    episode: codeOf(current),
                  })
                : t(isWaiting ? 'title.opening' : 'title.watch')}
            </Button>
          )}
          <FavoriteButton kind="series" list={list} item={item} origin={origin} />
          {about && (about.plot || about.director || about.cast) && (
            <Button icon="list" focusId="about" onClick={() => setReading(true)}>
              {t('title.about')}
            </Button>
          )}
        </div>
        <About short details={failure ? null : page ? page.details : undefined} />
      </div>
      <div className="title__episodes">
        {page && <Episodes page={page} current={current} watched={watched} onWatch={watch} />}
        {!page && !failure && (
          <div className="skeleton" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => (
              <div className="skeleton__row" key={index} />
            ))}
          </div>
        )}
        {failure && <NoAnswer list={list} code={failure} onRetry={retry} />}
      </div>
      {isReading && about && <AboutPanel details={about} onClose={() => setReading(false)} />}
    </main>
  );
}

/** What the user came for left the list. */
export function GoneTitle() {
  const { t } = useTranslation();
  useFocusOnArrival();
  const { back } = useNavigation();
  return (
    <main className="soon">
      <Plate icon="list" title={t('title.gone')} detail={t('title.goneDetail')}>
        <Button primary autoFocus onClick={back}>
          {t('common.back')}
        </Button>
      </Plate>
    </main>
  );
}

/** Reading where it is in the list. Holds the focus, which has nowhere else to be. */
export function LoadingTitle({ label }: { label?: string }) {
  const { t } = useTranslation();
  const main = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (main.current) focusQuietly(main.current);
  }, []);
  return (
    <main className="soon" ref={main} tabIndex={-1}>
      <TuningEye large label={label ?? t('common.loading')} />
    </main>
  );
}

/** Goes back to the section when the list is no longer the one in use. */
export function useOwnList(list: string, kind: TitleKind): boolean {
  const { replace } = useNavigation();
  const isHere = useListsState(({ catalog, current }) => catalog !== null && current === list);
  useEffect(() => {
    if (!isHere) replace({ screen: kind });
  }, [isHere, kind, replace]);
  return isHere;
}

interface Props {
  list: string;
  kind: TitleKind;
  id: string;
  origin: Origin;
}

/** The page of a film or series. */
export function TitleScreen({ list, kind, id, origin }: Props) {
  const isHere = useOwnList(list, kind);
  const movie = useFound('movies', isHere && kind === 'movies' ? id : undefined, origin);
  const series = useFound('series', isHere && kind === 'series' ? id : undefined, origin);
  if (movie === null || series === null) return <GoneTitle />;
  if (movie) return <MoviePage list={list} item={movie} origin={origin} />;
  if (series) return <SeriesTitle list={list} item={series} origin={origin} />;
  return <LoadingTitle />;
}
