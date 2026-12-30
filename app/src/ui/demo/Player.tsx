import { useEffect, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { KEY, wakesControls } from '../../platform/keys';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Option } from '../components/Option';
import { Panel } from '../components/Overlay';
import { Scale } from '../components/Scale';
import { useControls, useStageFocus } from '../components/stage';
import { SubtitleLook, SubtitleText } from '../components/Subtitles';
import { Artwork } from './Artwork';
import { FILM, SUBTITLE_LINES, SUBTITLE_RESULTS } from './content';
import { clock, useFormat } from '../format';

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

/** A film that does not exist, to judge the subtitles from the sofa. */
export function SubtitleDemo() {
  const { t } = useTranslation();
  const { name, minutes: total, art } = FILM;
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [subtitles, setSubtitles] = useState<SubtitleChoice>({ track: 1, delay: 0 });
  const [panel, setPanel] = useState(false);
  const { stage, visible, wake, onPointer } = useControls(panel, true, !playing);
  useStageFocus(stage, visible ? 'controls' : 'picture', panel);

  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(
      () => setPosition((current) => Math.min(total, current + SECOND)),
      1000,
    );
    return () => clearInterval(timer);
  }, [playing, total]);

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
      if (wakesControls(keyCode)) wake();
      return;
    }
    wake();
    event.preventDefault();
  };
  const lines = subtitles.track === null ? undefined : lineAt(position - subtitles.delay * SECOND);

  return (
    <main className={panel ? 'player player--panel' : 'player'} onKeyDown={onKeyDown}>
      <div className="stage" ref={stage} tabIndex={-1} onMouseMove={onPointer} onClick={wake}>
        <Artwork seed={art} />
        <div className="stage__bottom">
          {lines && (
            <div className="captions">
              <SubtitleText lines={lines} />
            </div>
          )}
          {visible && (
            <div className="controls" data-stage-focus="">
              <div className="controls__program">
                <h1 className="controls__title">{name}</h1>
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
                <Button icon="subtitles" onClick={() => setPanel(true)}>
                  {t('player.subtitles')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {panel && (
        <SubtitlePanel choice={subtitles} onChange={setSubtitles} onClose={() => setPanel(false)} />
      )}
    </main>
  );
}
