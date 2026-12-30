import { expect, it } from 'vitest';
import { episodeAfter, episodeToWatch, isFinished, partOf, resumeOf, type Watched } from './marks';
import type { SeriesEpisode } from './xtream';

const episode = (season: number, number: number): SeriesEpisode => ({
  id: `${season}-${number}`,
  season,
  episode: number,
  name: '',
  plot: '',
  logo: '',
  minutes: null,
  extension: 'mkv',
  url: '',
});
const all = [episode(0, 1), episode(1, 1), episode(1, 2), episode(2, 1)];

const watched = (last: Watched['last'], next: SeriesEpisode | null = null): Watched => ({
  profile: 'a',
  type: 'watched',
  kind: 'series',
  id: 's',
  item: { id: 's', name: 'S', logo: '', rating: null, year: null },
  origin: { category: null, index: 0, generation: 1 },
  at: 1,
  last,
  next,
  seen: new Map(),
});

it('counts the credits as the end, and not a video of unknown length', () => {
  expect(isFinished({ position: 95, duration: 100 })).toBe(true);
  expect(isFinished({ position: 94, duration: 100 })).toBe(false);
  expect(isFinished({ position: 9000, duration: null })).toBe(false);
  expect(isFinished({ position: 0, duration: 0 })).toBe(false);
  expect(partOf({ position: 50, duration: 100 })).toBe(0.5);
  expect(partOf({ position: 50, duration: null })).toBe(0);
  expect(partOf({ position: 200, duration: 100 })).toBe(1);
});

it('goes on with the episode, or with the next one', () => {
  const half = { episode: episode(1, 1), position: 50, duration: 100 };
  const whole = { ...half, position: 99 };
  expect(resumeOf(watched(half))).toBe(half);
  expect(resumeOf(watched(whole))).toBeNull();
  expect(resumeOf(watched(whole, episode(1, 2)))).toMatchObject({
    episode: { id: '1-2' },
    position: 0,
  });
  expect(episodeAfter(all, '1-2')?.id).toBe('2-1');
  expect(episodeAfter(all, '2-1')).toBeNull();
  expect(episodeAfter(all, 'other')).toBeNull();
});

it('offers the first episode that is not a special, or the one in progress', () => {
  expect(episodeToWatch(all, undefined)?.id).toBe('1-1');
  expect(episodeToWatch([episode(0, 1)], undefined)?.id).toBe('0-1');
  expect(episodeToWatch([], undefined)).toBeNull();
  const at = (position: number, id: SeriesEpisode) =>
    watched({ episode: id, position, duration: 100 });
  expect(episodeToWatch(all, at(50, episode(1, 2)))?.id).toBe('1-2');
  expect(episodeToWatch(all, at(99, episode(1, 2)))?.id).toBe('2-1');
  // After the last one, it starts over.
  expect(episodeToWatch(all, at(99, episode(2, 1)))?.id).toBe('1-1');
  // Not in the list any more, but it can still play.
  expect(episodeToWatch(all, at(50, episode(9, 9)))?.id).toBe('9-9');
});
