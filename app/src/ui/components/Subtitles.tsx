import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BACKGROUNDS, COLORS, SIZES, type Track } from '../../state/subtitles';
import { useSubtitles, useSubtitlesState } from '../../state/SubtitlesContext';
import { linesAt } from '../../subtitles/srt';
import { usePlayer } from '../PlayerContext';
import { Choice } from './Option';

/** Subtitles drawn by the app, over the picture. */
export function SubtitleText({ lines }: { lines: readonly string[] }) {
  const { size, color, background } = useSubtitlesState().look;
  return (
    <div className={`subtitle subtitle--${size} subtitle--${color} subtitle--${background}`}>
      {lines.map((line, index) => (
        // The same words may come twice.
        <span className="subtitle__line" key={index}>
          {line}
        </span>
      ))}
    </div>
  );
}

/** Nobody notices a tenth of a second. */
const TICK_MS = 100;

const isSame = (a: readonly string[], b: readonly string[]): boolean =>
  a === b || (a.length === b.length && a.every((line, index) => line === b[index]));

/** What is said at this moment of the film. */
export function Captions({ cues, delay }: Pick<Track, 'cues' | 'delay'>) {
  const player = usePlayer();
  const [lines, setLines] = useState<readonly string[]>([]);
  useEffect(() => {
    const update = () => {
      const next = linesAt(cues, player.getMoment() - delay);
      setLines((before) => (isSame(before, next) ? before : next));
    };
    update();
    const timer = setInterval(update, TICK_MS);
    return () => clearInterval(timer);
  }, [player, cues, delay]);
  if (lines.length === 0) return null;
  return (
    <div className="captions">
      <SubtitleText lines={lines} />
    </div>
  );
}

/** The result shows at once, over the picture or the sample. */
export function SubtitleLook() {
  const { t } = useTranslation();
  const subtitles = useSubtitles();
  const { look } = useSubtitlesState();
  return (
    <>
      <Choice
        title={t('subtitles.size')}
        options={SIZES}
        value={look.size}
        labelOf={(size) => t(`subtitles.sizes.${size}`)}
        focusId="size"
        onChange={(size) => subtitles.setLook({ ...look, size })}
      />
      <Choice
        title={t('subtitles.color')}
        options={COLORS}
        value={look.color}
        labelOf={(color) => t(`subtitles.colors.${color}`)}
        focusId="color"
        onChange={(color) => subtitles.setLook({ ...look, color })}
      />
      <Choice
        title={t('subtitles.background')}
        options={BACKGROUNDS}
        value={look.background}
        labelOf={(background) => t(`subtitles.backgrounds.${background}`)}
        focusId="background"
        onChange={(background) => subtitles.setLook({ ...look, background })}
      />
    </>
  );
}
