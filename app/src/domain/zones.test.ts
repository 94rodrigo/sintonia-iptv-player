import { describe, expect, it } from 'vitest';
import { CHANGED_ZONES, steadyZone } from './zones';

/** The rules of Node are recent, unlike the ones of the TV. */
const at = (timeZone: string, month: number) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(Date.UTC(2027, month, 15, 12));

describe('places that no longer move the clock', () => {
  it.each(CHANGED_ZONES)('%s has the time of the place used for it, all year', (zone) => {
    const steady = steadyZone(zone) ?? '';
    for (let month = 0; month < 12; month += 1) expect(at(steady, month)).toBe(at(zone, month));
  });

  it.each(['America/New_York', 'Europe/Paris', 'UTC', '', 'toString'])(
    'leaves %s alone',
    (zone) => {
      expect(steadyZone(zone)).toBeUndefined();
    },
  );
});
