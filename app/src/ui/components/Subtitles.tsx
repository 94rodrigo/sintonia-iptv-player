import { useTranslation } from 'react-i18next';
import { useDemo } from '../demo/DemoState';
import { Choice } from './Option';

/** Subtitles drawn by the app, over the picture. */
export function SubtitleText({ lines }: { lines: readonly string[] }) {
  const { size, color, background } = useDemo().subtitleStyle;
  return (
    <div className={`subtitle subtitle--${size} subtitle--${color} subtitle--${background}`}>
      {lines.map((line) => (
        <span className="subtitle__line" key={line}>
          {line}
        </span>
      ))}
    </div>
  );
}

/** The result shows at once, over the picture or the sample. */
export function SubtitleLook() {
  const { t } = useTranslation();
  const { subtitleStyle: style, setSubtitleStyle } = useDemo();
  return (
    <>
      <Choice
        title={t('subtitles.size')}
        options={['small', 'medium', 'large'] as const}
        value={style.size}
        labelOf={(size) => t(`subtitles.sizes.${size}`)}
        onChange={(size) => setSubtitleStyle({ ...style, size })}
      />
      <Choice
        title={t('subtitles.color')}
        options={['white', 'yellow'] as const}
        value={style.color}
        labelOf={(color) => t(`subtitles.colors.${color}`)}
        onChange={(color) => setSubtitleStyle({ ...style, color })}
      />
      <Choice
        title={t('subtitles.background')}
        options={['none', 'shade', 'solid'] as const}
        value={style.background}
        labelOf={(background) => t(`subtitles.backgrounds.${background}`)}
        onChange={(background) => setSubtitleStyle({ ...style, background })}
      />
    </>
  );
}
