import type { WheelEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';

const STATION_WIDTH = 300;
const NEIGHBOURS = 5;
/** A long list would be wider than what a browser can draw. */
const STRETCH = 1000;

interface Props {
  count: number;
  current: number;
  /** Undefined while the channel is not read. */
  stationAt: (index: number) => { number: number | null; name: string } | undefined;
  /** With the pointer of the remote. */
  onChoose?: (index: number) => void;
  onWheel?: (event: WheelEvent) => void;
}

/**
 * The channels as stations on a tuner. They slide under a fixed needle, and
 * after the last one comes the first.
 */
export function Dial({ count, current, stationAt, onChoose, onWheel }: Props) {
  const { t } = useTranslation();
  const goesAround = count > 2 * NEIGHBOURS;
  const start = goesAround ? current - NEIGHBOURS : Math.max(0, current - NEIGHBOURS);
  const end = goesAround ? current + NEIGHBOURS + 1 : Math.min(count, current + NEIGHBOURS + 1);
  const origin = Math.round(current / STRETCH) * STRETCH;
  return (
    <div className="dial" role="group" aria-label={t('player.dial')} onWheel={onWheel}>
      <div
        // Another stretch begins in place, without sliding all the way.
        key={origin}
        className="dial__band"
        style={{ transform: `translateX(${-(current - origin + 0.5) * STATION_WIDTH}px)` }}
      >
        {Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
          const place = start + offset;
          const index = (place + count) % count;
          const isCurrent = place === current;
          const station = stationAt(index);
          return (
            <div
              key={place}
              className={isCurrent ? 'station station--current' : 'station'}
              aria-current={isCurrent ? 'true' : undefined}
              onClick={() => onChoose?.(index)}
              style={{ left: (place - origin) * STATION_WIDTH, width: STATION_WIDTH }}
            >
              <span className="station__number">
                {/* The dial goes sideways, but the keys are up and down. */}
                {isCurrent && <Icon name="down" />}
                {station?.number ?? index + 1}
                {isCurrent && <Icon name="up" />}
              </span>
              <span className="station__name">{station?.name}</span>
            </div>
          );
        })}
      </div>
      <div className="dial__needle" />
    </div>
  );
}
