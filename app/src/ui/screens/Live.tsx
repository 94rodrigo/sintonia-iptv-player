import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Channel } from '../../domain/catalog';
import { nowAndNext } from '../../domain/guide';
import { readLastChannel, type Place } from '../../state/lastChannel';
import type { Catalog } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { useChannel, type Spot } from '../../state/useChannel';
import { useItems } from '../../state/useItems';
import { useProgrammes } from '../../state/useProgrammes';
import { Button } from '../components/Button';
import { Categories } from '../components/Categories';
import { ChannelMark } from '../components/ChannelMark';
import { ChannelRow, progressOf } from '../components/ChannelRow';
import { Icon } from '../components/Icon';
import { BrokenCatalog, WithCatalog } from '../components/ListStatus';
import { Page } from '../components/Menu';
import { Scale } from '../components/Scale';
import { TuningEye } from '../components/TuningEye';
import { VirtualGrid } from '../components/VirtualGrid';
import { useFormat, useNow } from '../format';
import { useNavigation, useScreenState, useScreenUpdate } from '../navigation';
import { usePlayer, usePlayerState, useScreen, VideoSlot } from '../PlayerContext';
import { NoFavorites, NothingHere, useCategory } from './Browse';

const WAITING = {
  tuning: 'live.opening',
  buffering: 'live.waiting',
  reconnecting: 'live.reconnecting',
} as const;

/** Resting on a channel for this long opens it. */
const PREVIEW_MS = 700;

interface PictureProps {
  channel: Channel | undefined;
  /** The user is choosing a channel, and not on the way to somewhere else. */
  mayStart: boolean;
}

/** The picture of a channel, once the user stops at it. */
function Picture({ channel, mayStart }: PictureProps) {
  const { t } = useTranslation();
  const lists = useLists();
  const player = usePlayer();
  const state = usePlayerState();
  const screen = useScreen();
  const profile = useListsState(({ current, profiles }) =>
    profiles.find(({ id }) => id === current),
  );
  useListsState(({ allowed }) => allowed);
  const target = channel ? lists.targetOf(channel) : null;
  const mayPreview = channel !== undefined && lists.mayPreview(channel);
  const id = mayPreview ? target?.id : undefined;
  const list = profile?.id ?? '';
  const latest = useRef(channel);
  useEffect(() => {
    latest.current = channel;
  });

  useEffect(() => {
    const play = () => {
      const next = latest.current && lists.targetOf(latest.current);
      if (!next) return;
      player.play(next);
      if (latest.current) screen.setShown(list, latest.current);
    };
    if (id === undefined) return undefined;
    // It comes from the whole screen already playing.
    const isPlaying = player.getState().target === id;
    if (isPlaying) play();
    else if (!mayStart) return undefined;
    const timer = isPlaying ? undefined : setTimeout(play, PREVIEW_MS);
    return () => {
      clearTimeout(timer);
      player.leave();
    };
  }, [lists, list, player, screen, id, mayStart]);

  const isMine = id !== undefined && state.target === id;
  const status = isMine ? state.status : 'idle';
  const hasPicture = status === 'playing' || status === 'buffering';
  return (
    <div className="preview__picture">
      <VideoSlot className="preview__slot" />
      {!hasPicture && channel && (
        <div className="preview__cover">
          <ChannelMark key={channel.id} name={channel.name} logo={channel.logo} />
        </div>
      )}
      {!channel && <div className="skeleton__row preview__cover" />}
      {(status === 'tuning' || status === 'reconnecting' || status === 'buffering') && (
        <div className="preview__status">
          <TuningEye label={t(WAITING[status])} />
        </div>
      )}
      {channel && !mayPreview && <p className="preview__status">{t('live.pressOk')}</p>}
      {status === 'failed' && state.problem && (
        <p className="preview__status preview__status--problem">
          <Icon name="warning" />
          <span>{t(`errors.${state.problem}.title`)}</span>
        </p>
      )}
    </div>
  );
}

interface PreviewProps extends PictureProps {
  onWatch: () => void;
  onFavorite: () => void;
}

function Preview({ channel, mayStart, onWatch, onFavorite }: PreviewProps) {
  const { t } = useTranslation();
  const isFavorite = useListsState(({ marks }) =>
    marks.channels.some(({ id }) => id === channel?.id),
  );
  const format = useFormat();
  const now = useNow();
  const programmes = useProgrammes(channel, true);
  const { current } = nowAndNext(programmes, now);
  const next = programmes
    .filter(({ start }) => start > now)
    // Some guides say the same thing twice.
    .filter(({ start }, index, all) => start !== all[index - 1]?.start)
    .slice(0, current?.description ? 1 : 2);
  return (
    <section className="preview">
      <Picture channel={channel} mayStart={mayStart} />
      {channel && (
        <>
          {current && <p className="preview__channel">{channel.name}</p>}
          <h2 className="preview__title">{current?.title ?? channel.name}</h2>
          {current && (
            <>
              <Scale value={progressOf(current, now)} label={t('live.progress')} />
              <p className="hero__times">
                <span>{format.time(current.start)}</span>
                <span>{format.time(current.stop)}</span>
              </p>
            </>
          )}
          <div className="actions actions--stacked">
            <Button icon="play" focusId="watch" onClick={onWatch}>
              {t('live.watch')}
            </Button>
            <Button icon="star" iconFilled={isFavorite} focusId="favorite" onClick={onFavorite}>
              {t(isFavorite ? 'common.unfavorite' : 'common.favorite')}
            </Button>
          </div>
          {current?.description && <p className="preview__about">{current.description}</p>}
          {next.length > 0 && (
            <>
              <h3 className="preview__next">{t('live.next')}</h3>
              <ul className="programs">
                {next.map((programme) => (
                  <li key={programme.start}>
                    <span className="programs__time">{format.time(programme.start)}</span>
                    <span className="programs__title">{programme.title}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

const START: Place = { id: '', index: 0, generation: 0 };

/** The names come from the list, and one of them may be `constructor`. */
function spotIn(spots: Readonly<Record<string, Spot>>, place: string): Spot {
  const spot: unknown = Object.hasOwn(spots, place) ? spots[place] : undefined;
  // Another version may have saved something else.
  const isSpot = typeof spot === 'object' && spot !== null && 'index' in spot;
  return isSpot ? (spot as Spot) : START;
}

function Channels({ catalog }: { catalog: Catalog }) {
  const { t } = useTranslation();
  const { go } = useNavigation();
  const lists = useLists();
  const list = useListsState(({ current }) => current) ?? '';
  const screen = useScreen();
  const now = useNow();
  // The user may have changed channels in the whole screen, or in another day.
  useScreenUpdate((remembered) => {
    const last = readLastChannel(list);
    if (!last || last.at === remembered('watched')) return null;
    const place = last.category ?? '';
    const { id, index, generation } = last;
    const spots = remembered('spots');
    return {
      watched: last.at,
      category: last.category,
      spots: { ...(typeof spots === 'object' ? spots : {}), [place]: { id, index, generation } },
      [`grid:channels:${place}`]: index,
    };
  });
  const { categories, category, chosen, setCategory, source } = useCategory(catalog, 'channels');
  const [spots, setSpots] = useScreenState<Record<string, Spot>>('spots', {});
  const { count, itemAt, failure, show } = useItems(source, 'channels', category);
  const place = category ?? '';
  // The category left the list, perhaps with another name, and not the channel.
  const isGone = chosen !== null && category === null;
  const saved = spotIn(spots, isGone ? chosen : place);
  const position = Math.max(0, Math.min(saved.index, count - 1));
  const move = (spot: Spot) => {
    setSpots((before) => ({ ...before, [place]: spot }));
    if (isGone) setCategory(null);
  };
  /** Only if the user did not go to another one in the meantime. */
  const correct = (spot: Spot) => {
    setSpots((before) =>
      spotIn(before, isGone ? chosen : place) === saved ? { ...before, [place]: spot } : before,
    );
    if (isGone) setCategory(null);
  };
  const [isChoosing, setChoosing] = useState(true);
  const { generation } = catalog.manifest;
  const channel = useChannel({
    catalog: source,
    category,
    spot: position === saved.index ? saved : { ...saved, index: position },
    itemAt,
    onMove: correct,
    first: screen.getShown(list),
  });
  const watch = (index: number) => {
    const wanted = itemAt(index) ?? (index === position ? channel : undefined);
    if (!wanted) return;
    screen.setShown(list, wanted);
    go({ screen: 'watch-live', list, category, index, id: wanted.id, generation });
  };
  const favorite = () => {
    if (channel)
      lists.titles.toggleFavorite('channels', channel, { category, index: position, generation });
  };
  if (catalog.count('channels') === 0) return <NothingHere kind="channels" />;
  if (failure) return <BrokenCatalog />;
  return (
    <div
      className="browse"
      onFocus={({ target }) => setChoosing(target.closest('.browse__categories') === null)}
      onBlur={() => setChoosing(false)}
    >
      <Categories
        categories={categories}
        current={category}
        autoFocus={count === 0}
        onChange={setCategory}
      />
      {count === 0 && <NoFavorites kind="channels" />}
      {count > 0 && (
        <>
          <div className="browse__channels">
            <VirtualGrid
              key={place}
              name={`channels:${place}`}
              focusId="channels"
              label={t('live.channels')}
              count={count}
              rowHeight={104}
              visibleRows={8}
              restingRow={3}
              autoFocus
              initial={position}
              chosen={position}
              restMs={300}
              onShow={show}
              onActive={(index) => move({ index, id: itemAt(index)?.id ?? '', generation })}
              onSelect={watch}
              renderItem={(index) => <ChannelRow channel={itemAt(index)} index={index} now={now} />}
            />
          </div>
          <Preview
            channel={channel}
            mayStart={isChoosing}
            onWatch={() => watch(position)}
            onFavorite={favorite}
          />
        </>
      )}
    </div>
  );
}

export function LiveScreen() {
  return (
    <Page section="live">
      <WithCatalog>{(catalog) => <Channels catalog={catalog} />}</WithCatalog>
    </Page>
  );
}
