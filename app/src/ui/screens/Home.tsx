import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Channel } from '../../domain/catalog';
import { nowAndNext } from '../../domain/guide';
import { FAVORITES, partOf, resumeOf, type Favorite, type Watched } from '../../domain/marks';
import { readLastChannel, type LastChannel } from '../../state/lastChannel';
import { countOf, type Catalog } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { useProgrammes } from '../../state/useProgrammes';
import { useFound } from '../../state/useTitle';
import { Button } from '../components/Button';
import { ChannelMark } from '../components/ChannelMark';
import { progressOf } from '../components/ChannelRow';
import { listErrorOf, useCounts, WithCatalog } from '../components/ListStatus';
import { Page } from '../components/Menu';
import { Notice } from '../components/Notice';
import { Card, Row } from '../components/Row';
import { Scale } from '../components/Scale';
import { useFormat, useNow } from '../format';
import { useNavigation } from '../navigation';
import { useScreen } from '../PlayerContext';
import { useEpisodeCode } from './Title';

const SECTIONS = [
  ['live', 'channels', 'home.openGuide'],
  ['movies', 'movies', 'home.openMovies'],
  ['series', 'series', 'home.openSeries'],
] as const;

/** Each row begins with the newest. The rest is in its own section. */
const MAX_CARDS = 20;

/** The list on the screen is older than it should be. */
function Outdated({ catalog }: { catalog: Catalog }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const format = useFormat();
  const failure = useListsState(({ current, failures }) => failures[current ?? '']);
  const isInterrupted = useListsState(({ current, interrupted }) =>
    interrupted.includes(current ?? ''),
  );
  if (!failure && !isInterrupted) return null;
  return (
    <div className="welcome__problem" data-scroll-section="">
      <Notice>
        <p>{failure ? t(`listErrors.${listErrorOf(failure)}.title`) : t('lists.interrupted')}</p>
        <p>{t('lists.stillFrom', { date: format.moment(catalog.manifest.updatedAt) })}</p>
        <Button focusId="lists" onClick={() => go({ screen: 'profiles' })}>
          {t('lists.see')}
        </Button>
      </Notice>
    </div>
  );
}

/** Before anything was watched. */
function Welcome({ catalog }: { catalog: Catalog }) {
  const { t } = useTranslation();
  const { openSection } = useNavigation();
  const name = useListsState(
    ({ current, profiles }) => profiles.find(({ id }) => id === current)?.name,
  );
  const counts = useCounts();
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
      <Outdated catalog={catalog} />
    </section>
  );
}

/** The channel that the user was watching, with what is on now. */
function Hero({ channel, last }: { channel: Channel | undefined; last: LastChannel }) {
  const { t } = useTranslation();
  const { go, openSection } = useNavigation();
  const screen = useScreen();
  const format = useFormat();
  const now = useNow();
  const { current } = nowAndNext(useProgrammes(channel, true), now);
  const { list, category, id, index, generation } = last;
  const watch = () => {
    if (channel) screen.setShown(list, channel);
    go({ screen: 'watch-live', list, category, id, index, generation });
  };
  return (
    <section className="hero" data-scroll-section="">
      <div className={channel ? 'hero__picture' : 'hero__picture skeleton__row'}>
        {channel && <ChannelMark name={channel.name} logo={channel.logo} />}
      </div>
      <div className="hero__text">
        <p className="hero__reason">{t('home.lastChannel')}</p>
        <h2 className="hero__title">{channel?.name}</h2>
        {/* The guide comes later, and the buttons must not move under the user. */}
        <div className="hero__now">
          {current && (
            <>
              <p className="hero__program">{current.title}</p>
              <Scale value={progressOf(current, now)} label={t('live.progress')} />
              <p className="hero__times">
                <span>{format.time(current.start)}</span>
                <span>{format.time(current.stop)}</span>
              </p>
            </>
          )}
        </div>
        <div className="actions">
          <Button primary icon="play" autoFocus focusId="watch" onClick={watch}>
            {t('home.watchChannel')}
          </Button>
          <Button icon="list" focusId="guide" onClick={() => openSection('live')}>
            {t('home.openGuide')}
          </Button>
        </div>
      </div>
    </section>
  );
}

function WatchedCard({ mark, autoFocus }: { mark: Watched; autoFocus: boolean }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { titles } = useLists();
  const format = useFormat();
  const codeOf = useEpisodeCode();
  const point = resumeOf(mark);
  if (!point) return null;
  const { episode, position, duration } = point;
  const { profile: list, kind, id, item, origin } = mark;
  const left = duration === null ? 0 : Math.ceil((duration - position) / 60);
  return (
    <Card
      focusId={`${kind}:${id}`}
      autoFocus={autoFocus}
      title={item.name}
      logo={item.logo}
      tall
      detail={
        <>
          {episode && <span>{codeOf(episode)}</span>}
          {left > 0 && (
            <span>{t('home.minutesLeft', { count: left, number: format.number(left) })}</span>
          )}
        </>
      }
      progress={{
        value: partOf(point),
        label: t('common.percent', { number: Math.round(partOf(point) * 100) }),
      }}
      onClick={() => {
        titles.remember(kind, item);
        go({ screen: 'watch', list, kind, id, origin, episode: episode?.id ?? null });
      }}
    />
  );
}

function ChannelCard({
  mark,
  ...rest
}: {
  mark: Favorite<'channels'>;
  autoFocus: boolean;
  onClick: () => void;
}) {
  const now = useNow();
  const { current } = nowAndNext(useProgrammes(mark.item), now);
  const { id, name, logo } = mark.item;
  return (
    <Card focusId={`channel:${id}`} title={name} logo={logo} detail={current?.title} {...rest} />
  );
}

function Rows({ hasHero, children }: { hasHero: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const { titles } = useLists();
  const screen = useScreen();
  const { channels, movies, series, watched } = useListsState(({ marks }) => marks);
  const generation = useListsState(({ catalog }) => catalog?.manifest.generation ?? 0);
  const resumable = watched.filter((mark) => resumeOf(mark) !== null).slice(0, MAX_CARDS);
  const saved = [...movies, ...series].sort((a, b) => b.at - a.at).slice(0, MAX_CARDS);
  /** The cards of the channels are not as tall as the posters. */
  const endsLow = saved.length === 0 && channels.length > 0;
  const isFirst = (index: number, before: number) => !hasHero && before === 0 && index === 0;
  return (
    <>
      {children}
      {resumable.length > 0 && (
        <Row title={t('home.continue')}>
          {resumable.map((mark, index) => (
            <WatchedCard
              key={`${mark.kind}:${mark.id}`}
              mark={mark}
              autoFocus={isFirst(index, 0)}
            />
          ))}
        </Row>
      )}
      {channels.length > 0 && (
        <Row title={t('home.favorites')}>
          {channels.slice(0, MAX_CARDS).map((mark, index) => (
            <ChannelCard
              key={mark.id}
              mark={mark}
              autoFocus={isFirst(index, resumable.length)}
              onClick={() => {
                const { profile: list, id, item } = mark;
                screen.setShown(list, item);
                go({ screen: 'watch-live', list, category: FAVORITES, id, index, generation });
              }}
            />
          ))}
        </Row>
      )}
      {saved.length > 0 && (
        <Row title={t('home.savedTitles')}>
          {saved.map(({ profile: list, kind, id, item, origin }, index) => (
            <Card
              key={`${kind}:${id}`}
              focusId={`saved:${kind}:${id}`}
              autoFocus={isFirst(index, resumable.length + channels.length)}
              title={item.name}
              detail={item.year}
              logo={item.logo}
              tall
              onClick={() => {
                titles.remember(kind, item);
                go({ screen: 'title', list, kind, id, origin });
              }}
            />
          ))}
        </Row>
      )}
      {(saved.length > 0 || channels.length > 0 || resumable.length > 0) && (
        <div className={endsLow ? 'home__end home__end--low' : 'home__end'} />
      )}
    </>
  );
}

function Home({ catalog }: { catalog: Catalog }) {
  const list = useListsState(({ current }) => current);
  const saved = readLastChannel(list);
  const isFavorite = useListsState(({ marks }) =>
    marks.channels.some(({ id }) => id === saved?.id),
  );
  // It may have left the favorites, and still be in the list.
  const last =
    saved?.category === FAVORITES && !isFavorite && saved.origin
      ? { ...saved, ...saved.origin }
      : saved;
  const channel = useFound('channels', last?.id, last ?? undefined);
  const hasMarks = useListsState(
    ({ marks: { channels, movies, series, watched } }) =>
      channels.length + movies.length + series.length > 0 ||
      watched.some((mark) => resumeOf(mark) !== null),
  );
  // It left the list.
  const hasHero = last !== null && channel !== null;
  if (!hasHero && !hasMarks) return <Welcome catalog={catalog} />;
  return (
    <div className="home" data-scroll="y">
      <Rows hasHero={hasHero}>
        {hasHero && <Hero channel={channel} last={last} />}
        <Outdated catalog={catalog} />
      </Rows>
    </div>
  );
}

export function HomeScreen() {
  return (
    <Page section="home">
      <WithCatalog>{(catalog) => <Home catalog={catalog} />}</WithCatalog>
    </Page>
  );
}
