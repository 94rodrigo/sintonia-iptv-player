import { useCallback, useEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Items } from '../../domain/catalog';
import type { FailureCode } from '../../domain/failure';
import {
  isFinished,
  type Origin,
  type Progress,
  type TitleKind,
  type Watched,
} from '../../domain/marks';
import type { SeriesEpisode } from '../../domain/xtream';
import { KEY, wakesControls } from '../../platform/keys';
import { onVisibility } from '../../platform/lifecycle';
import type { Problem } from '../../player/target';
import { useLists, useListsState } from '../../state/ListsContext';
import type { Subject } from '../../state/titles';
import { useTrack } from '../../state/useTrack';
import { useFound, useSeriesPage } from '../../state/useTitle';
import { AudioPanel } from '../components/AudioPanel';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { ErrorMessage, Message, type ErrorAction, type ErrorCode } from '../components/Message';
import { Scale } from '../components/Scale';
import { useControls, useStageFocus } from '../components/stage';
import { SubtitlePanel } from '../components/SubtitlePanel';
import { Captions } from '../components/Subtitles';
import { TuningEye } from '../components/TuningEye';
import { clock } from '../format';
import { useFocusOnArrival, useNavigation, useScreenState } from '../navigation';
import { usePlayer, usePlayerState, VideoSlot } from '../PlayerContext';
import { GoneTitle, LoadingTitle, useEpisodeCode, useOwnList } from './Title';

const STEP = 10;
const FAST_STEP = 30;
/** The TV may end the app at any time. */
const SAVE_MS = 30_000;
/** This close to the end, it is the end. */
const END_SECONDS = 30;
const DRAW_MS = 500;

/** What is said of each problem of a film. The first action is the best one. */
const ERRORS: Record<Problem, readonly [ErrorCode, ...ErrorAction[]]> = {
  offline: ['offline', 'retry', 'back'],
  timeout: ['timeout', 'retry', 'back'],
  unavailable: ['movieUnavailable', 'retry', 'back'],
  credentials: ['credentials', 'editList', 'back'],
  expired: ['expired', 'back'],
  connections: ['connections', 'retry', 'back'],
  format: ['movieFormat', 'back'],
  service: ['service', 'retry', 'back'],
};

/** What was seen of it before. */
const seenOf = (
  watched: Watched | undefined,
  episode: SeriesEpisode | null,
): Progress | undefined => (episode ? watched?.seen.get(episode.id) : watched?.last);

/** Not every reason has a message of its own here. */
const problemOf = (code: FailureCode): Problem =>
  code === 'offline' || code === 'timeout' || code === 'credentials' || code === 'expired'
    ? code
    : 'unavailable';

/** Where the film is, drawn again from time to time while it shows. */
function useTime(isShown: boolean) {
  const player = usePlayer();
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!isShown) return undefined;
    const timer = setInterval(redraw, DRAW_MS);
    return () => clearInterval(timer);
  }, [isShown]);
  return { ...player.getTime(), redraw };
}

function Watching({ subject, restart }: { subject: Subject; restart: boolean }) {
  const { t } = useTranslation();
  const { back, openLists } = useNavigation();
  const lists = useLists();
  const { titles } = lists;
  const codeOf = useEpisodeCode();
  const player = usePlayer();
  const playing = usePlayerState();
  const { list, kind, item, episode } = subject;
  // After a restart, the TV may end the app: from then on, it goes on from there.
  const [hasBegun, setBegun] = useScreenState('begun', false);
  const [seen] = useState(() => seenOf(titles.watchedOf(kind, item.id), episode));
  const [from] = useState(() =>
    !seen || isFinished(seen) || (restart && !hasBegun) ? 0 : seen.position,
  );
  const [open, setOpen] = useState<'audio' | 'subtitles' | null>(null);
  const panel = open !== null;
  const subtitles = useTrack(subject);
  const { track } = subtitles;
  const hasTrack = track !== null;
  // Two at the same time would be on top of each other. The TV may start with one.
  useEffect(() => {
    if (hasTrack) player.chooseWords(null);
  }, [hasTrack, player]);

  // In an M3U list, the address may be of the home of the user.
  const latestSource = episode ?? (kind === 'movies' ? item : null);
  const [source, setSource] = useState(latestSource);
  // What leaves the list while it plays goes on with the address it had.
  if (latestSource && latestSource.url !== source?.url && latestSource.url !== '') {
    setSource(latestSource);
  }
  const target = !source
    ? null
    : 'season' in source
      ? titles.episodeTarget(source)
      : titles.movieTarget(source);
  const targetId = target?.id;
  useListsState(({ allowed }) => allowed);
  const mayPlay = source !== null && lists.mayPreview(source);

  const isMine = mayPlay && targetId !== undefined && playing.target === targetId;
  const status = isMine && playing.status !== 'idle' ? playing.status : 'tuning';
  const problem = status === 'failed' ? playing.problem : null;
  const audio = isMine ? playing.audio : [];
  const words = isMine ? playing.words : [];
  const hasPicture = ['playing', 'buffering', 'paused'].includes(status);
  const isPaused = status === 'paused';
  if (open === 'audio' && audio.length < 2) setOpen(null);

  // The video takes a while to say how long it is, and some never do.
  const minutes = episode ? episode.minutes : titles.knownDetails(item.id)?.minutes;
  const expected = seen?.duration ?? (minutes ? minutes * 60 : null);

  const latest = useRef({ target, subject, expected });
  useEffect(() => {
    latest.current = { target, subject, expected };
  });
  const hasPlayed = useRef(false);
  const isOver = useRef(false);
  const note = useCallback(() => {
    if (!hasPlayed.current || isOver.current) return;
    const { position, duration, lostAt } = player.getTime();
    // The TV did not get to where the user was: that place is still worth more.
    if (lostAt !== null && position < lostAt) return;
    titles.noteProgress(latest.current.subject, { position, duration });
    setBegun((before) => before || true);
  }, [player, titles, setBegun]);

  useEffect(() => {
    const next = latest.current.target;
    if (targetId === undefined || !mayPlay || !next) return undefined;
    // The same film may get another address from an update of the list.
    player.play(next, from, hasPlayed.current);
    return () => {
      note();
      player.leave();
    };
  }, [player, targetId, mayPlay, from, note]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (player.getState().status === 'playing') note();
    }, SAVE_MS);
    const stop = onVisibility((visible) => {
      if (!visible) note();
    });
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [player, note]);

  const leave = useRef(back);
  useEffect(() => {
    leave.current = back;
  });
  useEffect(() => {
    if (status === 'playing') hasPlayed.current = true;
    if (status === 'paused') note();
    if (status !== 'ended' || isOver.current) return;
    const { position, duration } = player.getTime();
    const end = duration ?? latest.current.expected ?? position;
    // A server that always stops at the same point also looks like the end.
    if (end - position > END_SECONDS) note();
    isOver.current = true;
    if (end - position <= END_SECONDS) {
      titles.noteProgress(latest.current.subject, { position: end, duration: end });
    }
    leave.current();
  }, [status, note, player, titles]);

  const needsOk = targetId !== undefined && !mayPlay;
  const { stage, visible, wake, onPointer } = useControls(panel, hasPicture, isPaused);
  const isOpening = !needsOk && (status === 'tuning' || status === 'reconnecting');
  const hasControls = visible && !problem && !needsOk;
  const content = problem ? `error:${problem}` : needsOk ? 'ask' : visible ? 'controls' : 'picture';
  useStageFocus(stage, content, panel);
  const { position, duration, startedOver, redraw } = useTime(hasControls);
  const total = duration ?? expected ?? 0;

  const seek = (to: number) => {
    player.seek(to);
    redraw();
    wake();
  };
  const move = (step: number) => seek(player.getTime().position + step);
  const toggle = () => {
    if (isPaused) player.unpause();
    else player.pause();
    wake();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const { keyCode, repeat } = event;
    if (problem || needsOk) return;
    const step = repeat ? FAST_STEP : STEP;
    const isMedia = [KEY.play, KEY.pause, KEY.stop, KEY.rewind, KEY.forward].some(
      (key) => key === keyCode,
    );
    if (panel && !isMedia) return;
    const onTimeline =
      !visible || (event.target instanceof Element && event.target.matches('.timeline'));
    if (keyCode === KEY.play) player.unpause();
    else if (keyCode === KEY.pause || keyCode === KEY.stop) player.pause();
    else if (keyCode === KEY.rewind) move(-step);
    else if (keyCode === KEY.forward) move(step);
    else if (onTimeline && keyCode === KEY.left) move(-step);
    else if (onTimeline && keyCode === KEY.right) move(step);
    else if (onTimeline && keyCode === KEY.ok) {
      if (!repeat) toggle();
    } else if (visible || ![KEY.up, KEY.down].some((arrow) => arrow === keyCode)) {
      if (wakesControls(keyCode)) wake();
      return;
    }
    wake();
    event.preventDefault();
  };

  const onError = (action: ErrorAction) => {
    if (action === 'retry') player.retry();
    else if (action === 'editList') openLists(list, { screen: 'profile', id: list });
    else back();
  };
  const close = () => setOpen(null);
  const { name } = item;
  const [code, ...actions] = problem ? ERRORS[problem] : [];

  return (
    <main
      className={panel ? 'player player--panel' : 'player'}
      data-watching="title"
      onKeyDown={onKeyDown}
    >
      <VideoSlot whole className="stage__video" />
      <div
        className={isOpening ? 'stage stage--opening' : 'stage'}
        ref={stage}
        tabIndex={-1}
        onMouseMove={onPointer}
        onClick={wake}
      >
        {needsOk && (
          <div className="stage__message stage__message--whole" data-stage-focus="">
            <Message icon="home" title={t('live.atHome', { name })} detail={t('live.atHomeDetail')}>
              <Button primary icon="play" onClick={() => source && lists.allow(source)}>
                {t('live.watchAnyway')}
              </Button>
              <Button onClick={back}>{t('common.back')}</Button>
            </Message>
          </div>
        )}
        {isOpening && (
          <TuningEye
            large
            label={t(status === 'tuning' ? 'player.opening' : 'live.reconnectingTo', { name })}
          />
        )}
        {status === 'buffering' && (
          <div className="stage__wait">
            <TuningEye label={t('live.waiting')} />
          </div>
        )}
        {code && (
          <div className="stage__message stage__message--whole" data-stage-focus="">
            <ErrorMessage
              key={code}
              code={code}
              actions={actions}
              subject={name}
              onAction={onError}
            />
          </div>
        )}
        <div className="stage__bottom">
          {track && hasPicture && <Captions cues={track.cues} delay={track.delay} />}
          {hasControls && (
            <div className="controls" data-stage-focus="">
              <div className="controls__program">
                <h1 className="controls__title">{name}</h1>
                {episode && (
                  <p className="controls__detail">
                    <span>{codeOf(episode)}</span>
                    <span>{episode.name}</span>
                  </p>
                )}
                {startedOver && (
                  <p className="controls__notice" role="status">
                    <Icon name="warning" />
                    <span>{t('player.startedOver')}</span>
                  </p>
                )}
              </div>
              <div
                className="timeline"
                role="slider"
                tabIndex={0}
                aria-label={t('player.position')}
                aria-valuemin={0}
                aria-valuemax={Math.round(total)}
                aria-valuenow={Math.round(position)}
                aria-valuetext={clock(position / 60)}
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  if (total > 0) seek(((event.clientX - box.left) / box.width) * total);
                }}
              >
                <Scale value={total > 0 ? position / total : 0} label={t('player.position')} />
              </div>
              <p className="controls__times">
                <span>{clock(position / 60)}</span>
                <span className="controls__hint">
                  <Icon name="left" />
                  <Icon name="right" />
                  <span>{t('player.seekHint')}</span>
                </span>
                <span>{total > 0 && clock(total / 60)}</span>
              </p>
              <div className="actions">
                <Button icon={isPaused ? 'play' : 'pause'} onClick={toggle}>
                  {t(isPaused ? 'player.play' : 'player.pause')}
                </Button>
                <Button icon="restart" onClick={() => seek(0)}>
                  {t('player.restart')}
                </Button>
                {audio.length > 1 && (
                  <Button icon="audio" onClick={() => setOpen('audio')}>
                    {t('player.audio')}
                  </Button>
                )}
                <Button icon="subtitles" onClick={() => setOpen('subtitles')}>
                  {t('player.subtitles')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {open === 'audio' && <AudioPanel tracks={audio} onClose={close} />}
      {open === 'subtitles' && (
        <SubtitlePanel subtitles={subtitles} words={words} onClose={close} />
      )}
    </main>
  );
}

interface NoEpisodeProps {
  name: string;
  code: FailureCode;
  onAction: (action: ErrorAction) => void;
}

function NoEpisode({ name, code, onAction }: NoEpisodeProps) {
  useFocusOnArrival();
  const [error, ...actions] = ERRORS[problemOf(code)];
  return (
    <main className="player">
      <div className="stage__message stage__message--whole">
        <ErrorMessage code={error} actions={actions} subject={name} onAction={onAction} />
      </div>
    </main>
  );
}

interface EpisodeProps {
  list: string;
  item: Items['series'];
  origin: Origin;
  episode: string;
  restart: boolean;
}

/** Finds the episode, which the TV may have kept from another day. */
function WatchingEpisode({ list, item, origin, episode: id, restart }: EpisodeProps) {
  const { back, openLists } = useNavigation();
  const { t } = useTranslation();
  const { titles } = useLists();
  const watched = titles.watchedOf('series', item.id);
  const known = [watched?.last.episode, watched?.next].find((episode) => episode?.id === id);
  const { page, failure, retry } = useSeriesPage(known ? undefined : item);
  const [held, setHeld] = useState<SeriesEpisode | null>(null);
  const episode = known ?? page?.episodes.find((other) => other.id === id) ?? held;
  if (episode && episode !== held) setHeld(episode);
  if (episode) {
    const subject: Subject = { list, kind: 'series', item, origin, episode };
    return <Watching subject={subject} restart={restart} />;
  }
  if (page) return <GoneTitle />;
  if (!failure) return <LoadingTitle label={t('player.opening', { name: item.name })} />;
  const onAction = (action: ErrorAction) => {
    if (action === 'retry') retry();
    else if (action === 'editList') openLists(list, { screen: 'profile', id: list });
    else back();
  };
  return <NoEpisode name={item.name} code={failure} onAction={onAction} />;
}

interface Props {
  list: string;
  kind: TitleKind;
  id: string;
  origin: Origin;
  episode: string | null;
  restart?: boolean;
}

/** A film or an episode on the whole screen. */
export function WatchTitleScreen({ list, kind, id, origin, episode, restart = false }: Props) {
  const isHere = useOwnList(list, kind);
  const movie = useFound('movies', isHere && kind === 'movies' ? id : undefined, origin);
  const series = useFound('series', isHere && kind === 'series' ? id : undefined, origin);
  if (movie === null || series === null) return <GoneTitle />;
  if (movie) {
    const subject: Subject = { list, kind: 'movies', item: movie, origin, episode: null };
    return <Watching subject={subject} restart={restart} />;
  }
  if (series && episode !== null) {
    return (
      <WatchingEpisode
        list={list}
        item={series}
        origin={origin}
        episode={episode}
        restart={restart}
      />
    );
  }
  return <LoadingTitle />;
}
