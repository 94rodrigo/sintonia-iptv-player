import { describe, expect, it, vi } from 'vitest';
import { JsonObjects } from './jsonObjects';
import * as xtream from './xtream';

const account = { address: 'http://tv.example.com/c/', username: 'a/b', password: 'p?1&' };

describe('JsonObjects', () => {
  const read = (text: string, size = text.length || 1) => {
    const found: unknown[] = [];
    const reader = new JsonObjects((value) => found.push(value));
    for (let from = 0; from < text.length; from += size) reader.push(text.slice(from, from + size));
    return { found, complete: reader.end(), ignored: reader.ignored };
  };
  const items = [{ a: 'x"]}\\', b: [1, { c: '{' }] }, { d: null }, { e: '\\"' }];

  it.each([1, 2, 3, 5, 1000])('reads one object at a time, in pieces of %i', (size) => {
    expect(read(` ${JSON.stringify(items, null, 1)} `, size)).toEqual({
      found: items,
      complete: true,
      ignored: 0,
    });
  });

  it('accepts an object of objects', () => {
    expect(read('{"1":{"a":1},"2":{"a":2}}').found).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it.each(['null', 'false', '""', '[]', '{}', '\uFEFF[]'])('takes %j as nothing', (text) => {
    expect(read(text)).toEqual({ found: [], complete: true, ignored: 0 });
  });

  it('notices an answer that was cut, and skips a broken item', () => {
    expect(read('').complete).toBe(false);
    expect(read('[{"a":1},{"a":').complete).toBe(false);
    expect(read('[{"a":1},{a:2},{"a":3}]')).toMatchObject({
      found: [{ a: 1 }, { a: 3 }],
      ignored: 1,
    });
  });

  it('refuses a web page', () => {
    expect(() => read('<html>')).toThrow();
  });
});

describe('addresses', () => {
  it('encodes the account', () => {
    const url = new URL(xtream.apiUrl(account, 'get_vod_info', { vod_id: '7' }));
    expect(url.pathname).toBe('/player_api.php');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      username: 'a/b',
      password: 'p?1&',
      action: 'get_vod_info',
      vod_id: '7',
    });
    const path = 'http://tv.example.com/live/a%2Fb/p%3F1%26/9';
    expect(xtream.liveUrl({ ...account, output: 'hls' }, '9')).toBe(`${path}.m3u8`);
    expect(xtream.liveUrl({ ...account, output: 'ts' }, '9')).toBe(`${path}.ts`);
    expect(xtream.movieUrl(account, '9', 'mkv')).toContain('/movie/a%2Fb/p%3F1%26/9.mkv');
    expect(xtream.episodeUrl(account, '9', 'mkv')).toContain('/series/a%2Fb/p%3F1%26/9.mkv');
    expect(xtream.panelGuide(account)).toContain('http://tv.example.com/xmltv.php?username=');
  });
});

describe('account', () => {
  const now = Date.UTC(2026, 0, 1);
  const seconds = now / 1000;
  it.each([
    [{ auth: 0 }, 'credentials'],
    [{ auth: 1, status: 'Banned' }, 'credentials'],
    [{ auth: 1, status: 'Expired' }, 'expired'],
    [{ auth: 1, status: 'Active', exp_date: String(seconds - 1) }, 'expired'],
  ])('%j is %s', (user, problem) => {
    expect(xtream.readAccount({ user_info: user }, now)).toBe(problem);
  });

  it('reads the limits, and trusts the clock of the server', () => {
    const answer = {
      user_info: {
        auth: '1',
        status: 'Active',
        exp_date: String(seconds + 60),
        active_cons: '1',
        max_connections: '2',
        allowed_output_formats: ['m3u8', 'ts'],
      },
      server_info: { timestamp_now: seconds },
    };
    const wrongClock = now + 10 * 365 * 24 * 3_600_000;
    expect(xtream.readAccount(answer, wrongClock)).toEqual({
      expiresAt: (seconds + 60) * 1000,
      connections: 1,
      maxConnections: 2,
      outputs: ['m3u8', 'ts'],
    });
  });

  it.each([null, [], 'x', {}, { user_info: [] }])('%j is not a panel', (answer) => {
    expect(xtream.readAccount(answer, now)).toBe('format');
  });

  it('accepts an account without an end', () => {
    expect(xtream.readAccount({ user_info: { auth: 1, exp_date: null } }, now)).toMatchObject({
      expiresAt: null,
      maxConnections: null,
    });
  });
});

describe('items', () => {
  it('reads numbers as text and drops what has no use', () => {
    expect(xtream.readChannel({ stream_id: 5, name: ' Um ', num: '3', stream_icon: 'x' })).toEqual({
      id: '5',
      name: 'Um',
      logo: '',
      number: 3,
      guide: '',
      url: '',
    });
    expect(xtream.readChannel({ name: 'Um' })).toBeNull();
    expect(xtream.readMovie({ stream_id: 1 })).toBeNull();
    expect(xtream.readSeries({ series_id: 1 })).toBeNull();
    expect(
      xtream.readMovie({
        stream_id: '1',
        name: 'Filme (1999)',
        rating: '0',
        container_extension: '../x',
      }),
    ).toMatchObject({ rating: null, year: 1999, extension: 'mp4' });
    expect(
      xtream.readSeries({ series_id: 1, name: 'S', releaseDate: '2020-05-01', rating: '7.5' }),
    ).toMatchObject({ year: 2020, rating: 7.5 });
    expect(xtream.categoryOf({ category_ids: [7, 8] })).toBe('7');
    expect(xtream.categoryOf({})).toBe('');
    expect(xtream.readCategory({ category_name: 'x' })).toBeNull();
  });

  it('reads details, with the seasons in both forms', () => {
    const episode = (id: number, season: number, number: number) => ({
      id,
      season,
      episode_num: number,
      title: `E${id}`,
      info: { duration_secs: 1800 },
    });
    const info = { plot: 'P', backdrop_path: ['http://a.example.com/x'], tmdb: 603 };
    const object = {
      info,
      episodes: { 2: [episode(3, 2, 1)], 1: [episode(2, 1, 2), episode(1, 1, 1)] },
    };
    const list = { info, episodes: [[episode(2, 1, 2), episode(1, 1, 1)], [episode(3, 2, 1)]] };
    const expected = xtream.readSeriesDetails(object);
    expect(expected.episodes.map(({ id }) => id)).toEqual(['1', '2', '3']);
    expect(expected).toMatchObject({ plot: 'P', tmdb: '603', backdrop: 'http://a.example.com/x' });
    expect(expected.episodes[0]).toMatchObject({ minutes: 30, extension: 'mp4', plot: '' });
    expect(xtream.readSeriesDetails(list)).toEqual(expected);
    expect(xtream.readSeriesDetails({ info: [], episodes: null }).episodes).toEqual([]);
    expect(xtream.readMovieDetails([]).plot).toBe('');
  });

  it('reads the short guide, in base64 or not', () => {
    const base64 = (text: string) => Buffer.from(text).toString('base64');
    vi.stubGlobal('atob', (text: string) => Buffer.from(text, 'base64').toString('latin1'));
    const listing = { start_timestamp: '3600', stop_timestamp: '7200' };
    expect(
      xtream.readShortGuide({
        epg_listings: [
          { ...listing, start_timestamp: '5000', title: 'Olá, mundo', description: '' },
          { ...listing, title: base64('Ação'), description: base64('x') },
          { ...listing, stop_timestamp: '1', title: 'invertido' },
        ],
      }),
    ).toEqual([
      { start: 3_600_000, stop: 7_200_000, title: 'Ação', description: 'x' },
      { start: 5_000_000, stop: 7_200_000, title: 'Olá, mundo', description: '' },
    ]);
    expect(xtream.readShortGuide(null)).toEqual([]);
    const many = Array.from({ length: 5000 }, () => ({ ...listing, title: 'Olá, mundo' }));
    expect(xtream.readShortGuide({ epg_listings: many })).toHaveLength(20);
    vi.unstubAllGlobals();
  });
});
