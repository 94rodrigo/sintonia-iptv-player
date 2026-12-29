import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { KEY } from '../../../platform/keys';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Option } from '../../components/Option';
import { Panel } from '../../components/Overlay';
import { Scale } from '../../components/Scale';
import { useControls, useStageFocus } from '../../components/stage';
import { SubtitleLook, SubtitleText } from '../../components/Subtitles';
import { Artwork } from '../Artwork';
import { episodeOf, SUBTITLE_LINES, SUBTITLE_RESULTS, titlesOf } from '../content';
import { useDemo } from '../DemoState';
import { clock, useFormat } from '../../format';
import type { TitleKind } from '../../navigation';

function AudioPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [track, setTrack] = useState<'portuguese' | 'original'>('portuguese');
  return (
    <Panel title={t('player.audio')} onClose={onClose}>
      <div role="radiogroup" aria-label={t('player.audio')} data-focus-group="">
        {(['portuguese', 'original'] as const).map((option) => (
          <Option
            key={option}
            title={t(`player.audioTracks.${option}`)}
            checked={option === track}
            autoFocus={option === track}
            onClick={() => setTrack(option)}
          />
        ))}
      </div>
    </Panel>
  );
}

const SECOND = 1 / 60;
const STEP = 10 * SECOND;
const FAST_STEP = 30 * SECOND;
const LINE_SECONDS = 4;

/** The line for a moment, with a pause after the last one. */
function lineAt(minutes: number): readonly string[] | undefined {
  const slot = Math.floor((minutes * 60) / LINE_SECONDS);
  return SUBTITLE_LINES[slot % (SUBTITLE_LINES.length + 1)];
}

interface SubtitleChoice {
  track: number | null;
  /** Seconds. Positive shows the text later. */
  delay: number;
}

function SubtitlePanel({
  choice,
  onChange,
  onClose,
}: {
  choice: SubtitleChoice;
  onChange: (choice: SubtitleChoice) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [downloaded, setDownloaded] = useState<ReadonlySet<number>>(new Set([1]));
  const [midnight] = useState(() => new Date().setUTCHours(24, 0, 0, 0));
  const left = 6 - downloaded.size;
  const { delay, track } = choice;
  const timing =
    delay === 0
      ? t('subtitles.inSync')
      : t(delay > 0 ? 'subtitles.delayed' : 'subtitles.advanced', {
          seconds: format.decimal(Math.abs(delay)),
        });
  return (
    <Panel title={t('player.subtitles')} onClose={onClose}>
      <section data-scroll-section="">
        <h3 className="panel__heading">{t('subtitles.sync')}</h3>
        <p className="panel__value">{track === null ? t('subtitles.noTrack') : timing}</p>
        <div className="actions">
          <Button
            disabled={track === null}
            onClick={() => onChange({ ...choice, delay: delay - 0.5 })}
          >
            {t('subtitles.earlier')}
          </Button>
          <Button
            disabled={track === null}
            onClick={() => onChange({ ...choice, delay: delay + 0.5 })}
          >
            {t('subtitles.later')}
          </Button>
        </div>
      </section>
      <div role="radiogroup" aria-label={t('subtitles.track')} data-focus-group="">
        {/* The heading comes into sight with the first item, not with the whole list. */}
        <section data-scroll-section="">
          <h3 className="panel__heading">{t('subtitles.track')}</h3>
          <Option
            title={t('subtitles.off')}
            checked={track === null}
            autoFocus={track === null}
            onClick={() => onChange({ ...choice, track: null })}
          />
        </section>
        {SUBTITLE_RESULTS.map(({ id, language, release, downloads }) => (
          <Option
            key={id}
            title={t(`language.${language}`)}
            detail={
              <>
                <span>{release}</span>
                <span>
                  {t('subtitles.downloads', {
                    count: downloads,
                    number: format.number(downloads),
                  })}
                </span>
              </>
            }
            checked={track === id}
            autoFocus={track === id}
            onClick={() => {
              setDownloaded(new Set([...downloaded, id]));
              onChange({ track: id, delay: 0 });
            }}
          />
        ))}
      </div>
      <p className="panel__note">
        {t('subtitles.quota', {
          count: left,
          number: format.number(left),
          time: format.time(midnight),
        })}
      </p>
      <p className="panel__note">{t('subtitles.credit')}</p>
      <section data-scroll-section="">
        <h3 className="panel__heading">{t('subtitles.look')}</h3>
        <SubtitleLook />
      </section>
    </Panel>
  );
}

interface WatchProps {
  kind: TitleKind;
  id: number;
  episode?: number;
  restart?: boolean;
}

export function WatchScreen({ kind, id, episode: episodeId, restart = false }: WatchProps) {
  const { t } = useTranslation();
  const { progress, setProgress } = useDemo();
  const title = titlesOf(kind)[id];
  const episode = title && episodeId !== undefined ? episodeOf(title, episodeId) : undefined;
  const total = episode?.minutes ?? title?.minutes ?? 0;
  const key = episode ? `${kind}:${id}:${episode.id}` : `${kind}:${id}`;
  const [position, setPosition] = useState(() => (restart ? 0 : (progress[key] ?? 0)));
  const [playing, setPlaying] = useState(true);
  const [subtitles, setSubtitles] = useState<SubtitleChoice>({ track: 1, delay: 0 });
  const [panel, setPanel] = useState<'audio' | 'subtitles' | null>(null);
  const { stage, visible, wake } = useControls(panel !== null || !playing, true);
  useStageFocus(stage, visible ? 'controls' : 'picture', panel !== null);

  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(
      () => setPosition((current) => Math.min(total, current + SECOND)),
      1000,
    );
    return () => clearInterval(timer);
  }, [playing, total]);

  const latest = useRef(position);
  useEffect(() => {
    latest.current = position;
  }, [position]);
  useEffect(
    () => () => {
      if (latest.current <= SECOND) return;
      // Seen to the end: next time it starts over.
      const finished = latest.current > total * 0.95;
      setProgress(key, finished ? 0 : latest.current);
    },
    [key, setProgress, total],
  );

  if (!title) return null;
  const seek = (step: number) => {
    setPosition(Math.max(0, Math.min(total, position + step)));
    wake();
  };
  const toggle = () => {
    setPlaying(!playing);
    wake();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const { keyCode, repeat } = event;
    const step = repeat ? FAST_STEP : STEP;
    const media = [KEY.play, KEY.pause, KEY.stop, KEY.rewind, KEY.forward];
    if (panel && !media.some((key) => key === keyCode)) return;
    const onTimeline =
      !visible || (event.target instanceof Element && event.target.matches('.timeline'));
    if (keyCode === KEY.play) setPlaying(true);
    else if (keyCode === KEY.pause || keyCode === KEY.stop) setPlaying(false);
    else if (keyCode === KEY.rewind) seek(-step);
    else if (keyCode === KEY.forward) seek(step);
    else if (onTimeline && keyCode === KEY.left) seek(-step);
    else if (onTimeline && keyCode === KEY.right) seek(step);
    else if (onTimeline && keyCode === KEY.ok) {
      if (!repeat) toggle();
    } else if (visible || ![KEY.up, KEY.down].some((arrow) => arrow === keyCode)) {
      wake();
      return;
    }
    wake();
    event.preventDefault();
  };
  const lines = subtitles.track === null ? undefined : lineAt(position - subtitles.delay * SECOND);

  return (
    <main className={panel ? 'player player--panel' : 'player'} onKeyDown={onKeyDown}>
      <div className="stage" ref={stage} tabIndex={-1} onMouseMove={wake}>
        <Artwork seed={title.art} />
        <div className="stage__bottom">
          {lines && (
            <div className="captions">
              <SubtitleText lines={lines} />
            </div>
          )}
          {visible && (
            <div className="controls" data-stage-focus="">
              <div className="controls__program">
                <h1 className="controls__title">{title.name}</h1>
                {episode && (
                  <p className="controls__detail">
                    <span>
                      {t('title.episode', { season: episode.season, number: episode.number })}
                    </span>
                    <span>{episode.name}</span>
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
                aria-valuetext={clock(position)}
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  setPosition(((event.clientX - box.left) / box.width) * total);
                }}
              >
                <Scale value={total > 0 ? position / total : 0} label={t('player.position')} />
              </div>
              <p className="controls__times">
                <span>{clock(position)}</span>
                <span className="controls__hint">
                  <Icon name="left" />
                  <Icon name="right" />
                  <span>{t('player.seekHint')}</span>
                </span>
                <span>{clock(total)}</span>
              </p>
              <div className="actions">
                <Button icon={playing ? 'pause' : 'play'} onClick={toggle}>
                  {t(playing ? 'player.pause' : 'player.play')}
                </Button>
                <Button icon="restart" onClick={() => setPosition(0)}>
                  {t('player.restart')}
                </Button>
                <Button icon="audio" onClick={() => setPanel('audio')}>
                  {t('player.audio')}
                </Button>
                <Button icon="subtitles" onClick={() => setPanel('subtitles')}>
                  {t('player.subtitles')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {panel === 'audio' && <AudioPanel onClose={() => setPanel(null)} />}
      {panel === 'subtitles' && (
        <SubtitlePanel choice={subtitles} onChange={setSubtitles} onClose={() => setPanel(null)} />
      )}
    </main>
  );
}
