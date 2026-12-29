import { useTranslation } from 'react-i18next';
import type { Channel } from '../../domain/catalog';
import { nowAndNext } from '../../domain/guide';
import { useProgrammes } from '../../state/useProgrammes';
import { Icon } from './Icon';
import { ChannelMark } from './ChannelMark';
import { Scale } from './Scale';

/** From 0 to 1, how far a programme is. */
export const progressOf = ({ start, stop }: { start: number; stop: number }, now: number): number =>
  (now - start) / (stop - start);

interface Props {
  /** Undefined while it is not read. */
  channel: Channel | undefined;
  index: number;
  now: number;
  /** Only the number, the name and the programme, for narrow lists. */
  plain?: boolean;
  /** The one that is playing. */
  current?: boolean;
}

/** A channel in a list, with what is on now. */
export function ChannelRow({
  channel,
  index,
  now,
  plain = false,
  current: isPlaying = false,
}: Props) {
  const { t } = useTranslation();
  const { current } = nowAndNext(useProgrammes(channel), now);
  if (!channel) return <div className="skeleton__row skeleton__row--channel" />;
  return (
    <div className="channel">
      <span className="channel__number">{channel.number ?? index + 1}</span>
      {!plain && <ChannelMark name={channel.name} logo={channel.logo} />}
      <span className="channel__text">
        <span className="channel__name">
          <span className="channel__label">{channel.name}</span>
          {isPlaying && <Icon name="check" />}
        </span>
        {current && (
          <>
            <span className="channel__program">{current.title}</span>
            {!plain && <Scale small value={progressOf(current, now)} label={t('live.progress')} />}
          </>
        )}
      </span>
    </div>
  );
}
