import { useTranslation } from 'react-i18next';
import type { Channel } from '../demo/content';
import { Icon } from './Icon';

const STATION_WIDTH = 300;
const NEIGHBOURS = 5;

/** The channels as stations on a tuner. They slide under a fixed needle. */
export function Dial({ stations, current }: { stations: readonly Channel[]; current: number }) {
  const { t } = useTranslation();
  const start = Math.max(0, current - NEIGHBOURS);
  return (
    <div className="dial" role="group" aria-label={t('player.dial')}>
      <div
        className="dial__band"
        style={{ transform: `translateX(${-(current + 0.5) * STATION_WIDTH}px)` }}
      >
        {stations.slice(start, current + NEIGHBOURS + 1).map(({ id, number, name }, offset) => {
          const index = start + offset;
          const isCurrent = index === current;
          return (
            <div
              key={id}
              className={isCurrent ? 'station station--current' : 'station'}
              aria-current={isCurrent ? 'true' : undefined}
              style={{ left: index * STATION_WIDTH, width: STATION_WIDTH }}
            >
              <span className="station__number">
                {/* The dial goes sideways, but the keys are up and down. */}
                {isCurrent && <Icon name="down" />}
                {number}
                {isCurrent && <Icon name="up" />}
              </span>
              <span className="station__name">{name}</span>
            </div>
          );
        })}
      </div>
      <div className="dial__needle" />
    </div>
  );
}
