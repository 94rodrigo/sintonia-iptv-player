import { useTranslation } from 'react-i18next';
import type { AudioTrack } from '../../player/media';
import { usePlayer } from '../PlayerContext';
import { Option } from './Option';
import { Panel } from './Overlay';
import { useTrackNames } from './trackNames';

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
  const names = useTrackNames(tracks, 'player.audioTrack');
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
