import { describe, expect, it } from 'vitest';
import { episodeAfter } from './marks';
import { NameIndex, simplify, wordsOf } from './search';
import { readMovieDetails, readSeriesDetails } from './xtream';

const page = (episodes: unknown, info: unknown = {}) => readSeriesDetails({ info, episodes });

describe('what a panel tells of a title', () => {
  it.each([
    [null],
    [7],
    ['<html>'],
    [[]],
    [{}],
    [{ info: [], episodes: [] }],
    [{ info: 'x', episodes: 'none' }],
    [{ info: null, episodes: { 1: null, 2: 7, 3: 'x', 4: {} } }],
    [{ episodes: [[null, [], { id: null }, { id: {} }, { id: '' }]] }],
  ])('reads %j as nothing', (answer) => {
    expect(readSeriesDetails(answer).episodes).toEqual([]);
    expect(readMovieDetails(answer)).toMatchObject({ plot: '', minutes: null, year: null });
  });

  it('does not take texts from what is not a text', () => {
    const info = { plot: { a: 1 }, cast: ['a'], rating: 'NaN', duration_secs: '1e999', year: [] };
    expect(readMovieDetails({ info })).toMatchObject({
      plot: '',
      cast: '',
      rating: null,
      minutes: null,
    });
  });

  // minutesOf takes any number, and the page shows "-100 min".
  it('does not believe in a length below zero', () => {
    expect(readMovieDetails({ info: { duration_secs: -6000 } }).minutes).toBeNull();
  });

  it('puts two thousand episodes in order, with the specials first', () => {
    const all = Array.from({ length: 2000 }, (_, index) => ({
      id: String(index),
      season: String(index % 20),
      episode_num: String(100 - Math.floor(index / 20)),
    })).reverse();
    const { episodes } = page({ 1: all });
    expect(episodes).toHaveLength(2000);
    expect(episodes[0]).toMatchObject({ season: 0, episode: 1 });
    expect(
      episodes.every(({ season, episode }, index) => {
        const before = episodes[index - 1];
        return !before || season > before.season || episode > before.episode;
      }),
    ).toBe(true);
  });

  it('goes through episodes with the same number', () => {
    const { episodes } = page({
      1: [
        { id: 'dub', episode_num: 1 },
        { id: 'sub', episode_num: 1 },
        { id: 'two', episode_num: 2 },
      ],
    });
    expect(episodeAfter(episodes, 'dub')?.id).toBe('sub');
    expect(episodeAfter(episodes, 'sub')?.id).toBe('two');
  });

  // The next one of `a` is `a` again: the series never goes on.
  it('does not offer the same episode after it, when the panel repeats it', () => {
    const { episodes } = page({
      1: [
        { id: 'a', episode_num: 1 },
        { id: 'a', episode_num: 1 },
        { id: 'b', episode_num: 2 },
      ],
    });
    expect(episodeAfter(episodes, 'a')?.id).toBe('b');
  });
});

describe('search', () => {
  it('finds the same as looking at each name, one by one', () => {
    let state = 7;
    const random = (limit: number) => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return Math.floor((state / 4294967296) * limit);
    };
    const parts = [
      'a',
      'b',
      'ab',
      'Á',
      'ç',
      ' ',
      '  ',
      '|',
      '-',
      'ﬁ',
      'ᴴᴰ',
      '…',
      '½',
      'İ',
      'ß',
      '🎬',
    ];
    const text = (size: number) =>
      Array.from({ length: size }, () => parts[random(parts.length)]).join('');
    const names = Array.from({ length: 600 }, () => text(1 + random(8)));
    const index = new NameIndex();
    for (let from = 0; from < names.length; from += 70) index.add(names.slice(from, from + 70));
    for (let round = 0; round < 300; round += 1) {
      const words = wordsOf(text(2 + random(4)));
      if (words.length === 0) continue;
      const expected = names.flatMap((name, place) =>
        words.every((word) => simplify(name).includes(word)) ? [place] : [],
      );
      const { total, best } = index.find(words, 1000);
      expect([words, total, [...best].sort((a, b) => a - b)]).toEqual([
        words,
        expected.length,
        expected,
      ]);
    }
  });
});
