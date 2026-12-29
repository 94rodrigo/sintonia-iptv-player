import { useEffect, useRef, useState, type KeyboardEvent, type WheelEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Channel } from '../../domain/catalog';
import { nowAndNext } from '../../domain/guide';
import type { Profile } from '../../domain/profile';
import { KEY } from '../../platform/keys';
import type { AudioTrack } from '../../player/media';
import type { Problem } from '../../player/target';
import { writeLastChannel, type Place } from '../../state/lastChannel';
import type { Catalog } from '../../state/lists';
import { useLists, useListsState } from '../../state/ListsContext';
import { useChannel, type Spot } from '../../state/useChannel';
import { useItems } from '../../state/useItems';
import { useProgrammes } from '../../state/useProgrammes';
import { Button } from '../components/Button';
import { ChannelRow } from '../components/ChannelRow';
import { Dial } from '../components/Dial';
import { Icon } from '../components/Icon';
import { ErrorMessage, Message, type ErrorAction } from '../components/Message';
import { Option } from '../components/Option';
import { Panel } from '../components/Overlay';
import { useControls, useStageFocus } from '../components/stage';
import { TuningEye } from '../components/TuningEye';
import { VirtualGrid } from '../components/VirtualGrid';
import { useFormat, useNow } from '../format';
import { useNavigation, useScreenState, useScreenUpdate } from '../navigation';
import { usePlayer, usePlayerState, useScreen, VideoSlot } from '../PlayerContext';
import { languageKey } from './languages';

/** Channels read on each side of the one that is playing. */
const AROUND = 6;

/** What each one is called. Two in the same language are told apart by a number. */
function useAudioNames(tracks: readonly AudioTrack[]): string[] {
  const { t } = useTranslation();
  const names = tracks.map(({ language, label }, index) => {
    const key = languageKey(language) ?? languageKey(label);
    return key ? t(`languages.${key}`) : label || t('player.audioTrack', { number: index + 1 });
  });
  return names.map((name, index) => {
    const isAlone = names.indexOf(name) === names.lastIndexOf(name);
    const place = names.slice(0, index + 1).filter((other) => other === name).length;
    return isAlone ? name : `${name} (${place})`;
  });
}

function AudioPanel({ tracks, onClose }: { tracks: readonly AudioTrack[]; onClose: () => void }) {
  const { t } = useTranslation();
  const player = usePlayer();
  const names = useAudioNames(tracks);
  const enabled = Math.max(
    0,
    tracks.findIndex((track) => track.enabled),
  );
  return (
    <Panel title={t('player.audio')} onClose={onClose}>
      <div role="radiogroup" aria-label={t('player.audio')} data-focus-group="">
        {tracks.map((_, index) => (
          <Option
            // Two of them may have the same name.
            key={index}
            title={names[index] ?? ''}
            checked={index === enabled}
            autoFocus={index === enabled}
            onClick={() => player.chooseAudio(index)}
          />
        ))}
      </div>
    </Panel>
  );
}

interface ChannelPanelProps {
  title: string;
  count: number;
  current: number;
  /** Undefined when the channel that is playing left the list. */
  playing: string | undefined;
  itemAt: (index: number) => Channel | undefined;
  onShow: (first: number, last: number) => void;
  onChoose: (index: number) => void;
  onClose: () => void;
}

function ChannelPanel(props: ChannelPanelProps) {
  const { title, count, current, playing, itemAt, onShow, onChoose, onClose } = props;
  const { t } = useTranslation();
  const now = useNow();
  // It always opens on the channel that is playing.
  useScreenUpdate(() => ({ 'grid:player-channels': current }));
  return (
    <Panel title={title} onClose={onClose}>
      <VirtualGrid
        name="player-channels"
        label={t('live.channels')}
        count={count}
        rowHeight={96}
        visibleRows={8}
        restingRow={3}
        initial={current}
        autoFocus
        onShow={onShow}
        onSelect={onChoose}
        renderItem={(index) => {
          const channel = itemAt(index);
          const isPlaying = channel !== undefined && channel.id === playing;
          return <ChannelRow plain channel={channel} index={index} now={now} current={isPlaying} />;
        }}
      />
    </Panel>
  );
}

/** What can be done about each problem of live TV. The first action is the best one. */
const ACTIONS: Record<Problem, readonly ErrorAction[]> = {
  offline: ['retry', 'back'],
  timeout: ['retry', 'otherChannel'],
  unavailable: ['retry', 'otherChannel'],
  credentials: ['editList', 'back'],
  expired: ['back'],
  connections: ['retry', 'back'],
  format: ['changeFormat', 'otherChannel'],
  service: ['retry', 'back'],
};

interface WatchProps {
  catalog: Catalog;
  list: string;
  category: string | null;
  place: Place;
}

function Watching({ catalog, list, category: asked, place }: WatchProps) {
  const { t } = useTranslation();
  const { back, openLists } = useNavigation();
  const lists = useLists();
  const player = usePlayer();
  const playing = usePlayerState();
  const screen = useScreen();
  const format = useFormat();
  const now = useNow();
  const profile = useListsState(({ profiles }) => profiles.find(({ id }) => id === list));
  const { generation, categories } = catalog.manifest;
  const own = categories.channels.find(({ id }) => id === asked);
  const category = own ? own.id : null;
  const { count, itemAt, show } = useItems(catalog, 'channels', category);
  // The dial goes around, so the other end of the list is also near.
  const { itemAt: farAt, show: showFar } = useItems(catalog, 'channels', category);
  // Saved at each change, for when the TV ends the app.
  const [spot, setSpot] = useScreenState<Spot>('spot', {
    id: place.id,
    index: place.index,
    generation: place.generation,
  });
  const index = Math.max(0, Math.min(spot.index, count - 1));
  const channel = useChannel({
    catalog,
    category,
    spot: index === spot.index ? spot : { ...spot, index },
    itemAt,
    onMove: (next) => setSpot((before) => (before === spot ? next : before)),
    first: screen.getShown(list),
    keepsLost: true,
  });
  const [panel, setPanel] = useState<'audio' | 'channels' | null>(null);

  useEffect(() => {
    show(Math.max(0, index - AROUND), Math.min(count - 1, index + AROUND));
    if (count > 2 * AROUND) {
      if (index < AROUND) showFar(count + index - AROUND, count - 1);
      if (index + AROUND >= count) showFar(0, index + AROUND - count);
    }
    // The panel may have gone far, and taken the place of these.
  }, [show, showFar, index, count, panel]);

  // The other format counts for the whole list, so it is only saved if it works.
  const [trying, setTrying] = useState<{ channel: string; output: Profile['output'] } | null>(null);
  const output = trying !== null && trying.channel === channel?.id ? trying.output : undefined;
  const target = channel ? lists.targetOf(channel, output) : null;
  const targetId = target?.id;
  useListsState(({ allowed }) => allowed);
  const mayPlay = channel !== undefined && lists.mayPreview(channel);
  const needsOk = targetId !== undefined && !mayPlay;
  const latest = useRef({ channel, target });
  useEffect(() => {
    latest.current = { channel, target };
  });
  useEffect(() => {
    const next = latest.current;
    if (targetId === undefined || !mayPlay || !next.target) return undefined;
    player.play(next.target);
    if (next.channel) screen.setShown(list, next.channel);
    return () => player.leave();
  }, [list, player, screen, targetId, mayPlay]);

  const channelId = channel?.id;
  useEffect(() => {
    if (channelId === undefined) return;
    writeLastChannel({ list, category, id: channelId, index, generation, at: Date.now() });
  }, [list, category, channelId, index, generation]);

  const isMine = mayPlay && playing.target === targetId;
  const status = isMine && playing.status !== 'idle' ? playing.status : 'tuning';
  const problem = status === 'failed' ? playing.problem : null;
  const audio = isMine ? playing.audio : [];
  const hasPicture = status === 'playing' || status === 'buffering';
  // The stream opened again with only one, or is still on its way.
  if (panel === 'audio' && audio.length < 2) setPanel(null);
  const { stage, visible, wake } = useControls(panel !== null, hasPicture);
  const hasControls = visible && !problem && !needsOk;
  const content = problem ? `error:${problem}` : needsOk ? 'ask' : visible ? 'controls' : 'picture';
  useStageFocus(stage, content, panel !== null);
  const { current: programme } = nowAndNext(useProgrammes(channel, true), now);

  // Another channel took the place of the one that is playing and left the list.
  const isReplaced = spot.lost === true && itemAt(index)?.id !== channel?.id;
  const tune = (next: number) => {
    // After the last channel comes the first one.
    const chosen = (next + count) % count;
    setSpot({ index: chosen, id: (itemAt(chosen) ?? farAt(chosen))?.id ?? '', generation });
    wake();
  };
  const choose = (chosen: number) => {
    const isSame = chosen === index && !isReplaced;
    if (isSame) player.retryIfFailed();
    else tune(chosen);
  };
  const onWheel = ({ deltaY }: WheelEvent) => {
    if (deltaY !== 0) tune(index + (deltaY < 0 ? 1 : -1));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const { keyCode } = event;
    if (panel) return;
    if (keyCode === KEY.up || keyCode === KEY.channelUp) tune(isReplaced ? index : index + 1);
    else if (keyCode === KEY.down || keyCode === KEY.channelDown) tune(index - 1);
    else if ([KEY.play, KEY.pause, KEY.stop].some((key) => key === keyCode)) wake();
    else if ([KEY.ok, KEY.left, KEY.right].some((key) => key === keyCode)) {
      wake();
      if (visible || problem) return;
    } else return;
    event.preventDefault();
  };

  const isXtream = profile?.type === 'xtream';
  const changeFormat = () => {
    if (!profile || channelId === undefined) return;
    setTrying({ channel: channelId, output: profile.output === 'hls' ? 'ts' : 'hls' });
  };
  useEffect(() => {
    if (!profile || !hasPicture || output === undefined || output === profile.output) return;
    // Without room for it, this channel plays all the same.
    lists.save({ ...profile, output }).catch(() => undefined);
  }, [lists, profile, hasPicture, output]);
  const onError = (action: ErrorAction) => {
    if (action === 'retry') player.retry();
    else if (action === 'otherChannel') setPanel('channels');
    else if (action === 'changeFormat') changeFormat();
    else if (action === 'editList') openLists(list, { screen: 'profile', id: list });
    else back();
  };
  // An M3U list has only one format, and in the others there are only two.
  const isLastFormat = problem === 'format' && (!isXtream || output !== undefined);
  const name = channel?.name ?? '';

  return (
    <main className={panel ? 'player player--panel' : 'player'} onKeyDown={onKeyDown}>
      <VideoSlot whole className="stage__video" />
      <div className="stage" ref={stage} tabIndex={-1} onMouseMove={wake} onClick={wake}>
        {needsOk && (
          <div className="stage__message" data-stage-focus="">
            <Message icon="home" title={t('live.atHome', { name })} detail={t('live.atHomeDetail')}>
              <Button primary icon="play" onClick={() => channel && lists.allow(channel)}>
                {t('live.watchAnyway')}
              </Button>
              <Button onClick={() => setPanel('channels')}>{t('errors.otherChannel')}</Button>
            </Message>
          </div>
        )}
        {!needsOk && (status === 'tuning' || status === 'reconnecting') && (
          <TuningEye
            large
            label={t(status === 'tuning' ? 'live.tuning' : 'live.reconnectingTo', { name })}
          />
        )}
        {status === 'buffering' && (
          <div className="stage__wait">
            <TuningEye label={t('live.waiting')} />
          </div>
        )}
        {problem && (
          <div className="stage__message" data-stage-focus="">
            <ErrorMessage
              key={problem}
              code={problem}
              actions={isLastFormat ? ['otherChannel', 'back'] : ACTIONS[problem]}
              detail={isLastFormat ? t('live.otherFormat') : undefined}
              subject={name}
              onAction={onError}
            />
          </div>
        )}
        {(visible || problem || needsOk) && (
          <div className="controls stage__bottom">
            <Dial
              count={count}
              current={index}
              onChoose={choose}
              onWheel={onWheel}
              stationAt={(at) => (at === index ? channel : undefined) ?? itemAt(at) ?? farAt(at)}
            />
            {hasControls && (
              <>
                <div className="controls__program">
                  <h1 className="controls__title">{programme?.title ?? name}</h1>
                  {programme && (
                    <p className="controls__detail">
                      {t('live.channelUntil', { name, time: format.time(programme.stop) })}
                    </p>
                  )}
                </div>
                <div className="controls__bar" data-stage-focus="">
                  <div className="actions">
                    <Button icon="list" onClick={() => setPanel('channels')}>
                      {t('player.channelList')}
                    </Button>
                    {audio.length > 1 && (
                      <Button icon="audio" onClick={() => setPanel('audio')}>
                        {t('player.audio')}
                      </Button>
                    )}
                  </div>
                  <p className="controls__hint">
                    <Icon name="down" />
                    <Icon name="up" />
                    <span>{t('live.zap')}</span>
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      {panel === 'audio' && <AudioPanel tracks={audio} onClose={() => setPanel(null)} />}
      {panel === 'channels' && (
        <ChannelPanel
          title={own ? own.name || t('common.uncategorized') : t('player.channelList')}
          count={count}
          current={index}
          playing={channelId}
          itemAt={itemAt}
          onShow={show}
          onClose={() => setPanel(null)}
          onChoose={(chosen) => {
            setPanel(null);
            choose(chosen);
          }}
        />
      )}
    </main>
  );
}

/** Live TV on the whole screen. */
export function WatchLiveScreen({
  list,
  category,
  id,
  index,
  generation,
}: Omit<WatchProps, 'catalog' | 'place'> & Place) {
  const { replace } = useNavigation();
  const catalog = useListsState((state) => state.catalog);
  const current = useListsState((state) => state.current);
  const isHere = catalog !== null && current === list && catalog.count('channels') > 0;
  useEffect(() => {
    // The list is no longer the one in use, or lost its channels.
    if (!isHere) replace({ screen: 'live' });
  }, [isHere, replace]);
  if (!isHere) return null;
  return (
    <Watching catalog={catalog} list={list} category={category} place={{ id, index, generation }} />
  );
}
