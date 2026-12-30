import { useTranslation } from 'react-i18next';
import type { AudioTrack } from '../../player/media';
import { usePlayer } from '../PlayerContext';
import { languageKey } from './languages';
import { Option } from './Option';
import { Panel } from './Overlay';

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

/** The sounds that the video brings. */
export function AudioPanel({
  tracks,
  onClose,
}: {
  tracks: readonly AudioTrack[];
  onClose: () => void;
}) {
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
