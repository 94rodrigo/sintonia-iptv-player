import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Hit, SubtitleProblem, Wanted } from './provider';
import { SubDl } from './subdl';

type Reply = { status?: number; body?: unknown };

const KEY = 'user-key';
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nOlá\n';
const film: Wanted = { title: 'Duna', year: 2021, tmdb: '0438631', episode: null, hash: null };
const series: Wanted = { ...film, episode: { season: 1, episode: 2 } };
const signal = new AbortController().signal;

let calls: { url: URL; init: RequestInit }[];
let reply: (url: URL, times: number) => Reply;
let onRejected: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  calls = [];
  onRejected = vi.fn<() => void>();
  reply = () => found([raw()]);
  vi.stubGlobal('fetch', (address: string, init: RequestInit) => {
    const url = new URL(address);
    calls.push({ url, init });
    const { status = 200, body = {} } = reply(url, calls.length);
    const content = typeof body === 'string' || body instanceof Uint8Array;
    return Promise.resolve(
      new Response((content ? body : JSON.stringify(body)) as BodyInit, { status }),
    );
  });
});
afterEach(() => vi.unstubAllGlobals());

const raw = (part: object = {}) => ({
  release_name: 'Duna.2021.1080p',
  name: 'duna.zip',
  url: '/subtitle/1-2.zip',
  hi: false,
  ...part,
});
const inside = (part: object = {}) => ({
  name: 'Duna.srt',
  format: 'srt',
  size: 10,
  url: '/subtitle/1/a',
  ...part,
});
const found = (subtitles: unknown, year: number | null = 2021): Reply => ({
  body: { status: true, results: [{ year }], subtitles },
});
const create = (isRejected = false) =>
  new SubDl({ account: { key: KEY, isRejected }, onRejected, pause: 1 });
const search = (wanted = film, language: 'pt-BR' | 'en' = 'pt-BR') =>
  create().search(wanted, language, signal);
const asked = (index: number) => Object.fromEntries(calls[index]?.url.searchParams ?? []);
const hit: Hit = {
  provider: 'subdl',
  id: '/subtitle/1-2.zip',
  language: 'pt-BR',
  release: '',
  downloads: null,
  forDeaf: false,
  automatic: false,
  exact: false,
};

it('looks for a film by its number, as the documentation says', async () => {
  expect(await search()).toEqual([{ ...hit, release: 'Duna.2021.1080p' }]);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url.origin + (calls[0]?.url.pathname ?? '')).toBe(
    'https://api.subdl.com/api/v1/subtitles',
  );
  expect(asked(0)).toEqual({
    api_key: KEY,
    tmdb_id: '438631',
    type: 'movie',
    languages: 'BR_PT',
    subs_per_page: '30',
    unpack: '1',
    client: 'custom_integration',
  });
  // The key goes to nobody else.
  expect(calls[0]?.init.redirect).toBe('error');
});

it('looks for an episode, and goes on by the name when the number finds nothing', async () => {
  reply = (url) => (url.searchParams.has('tmdb_id') ? found([]) : found([raw()]));
  expect(await search(series, 'en')).toHaveLength(1);
  expect(asked(1)).toMatchObject({
    film_name: 'Duna',
    type: 'tv',
    season_number: '1',
    episode_number: '2',
    languages: 'EN',
  });
  expect(asked(1)).not.toHaveProperty('year');
});

it.each([
  [2022, 1],
  [2010, 0],
  [null, 0],
])('takes a film of %s in the place of 2021: %i', async (year, count) => {
  reply = (url) => (url.searchParams.has('year') ? found([]) : found([raw()], year));
  expect(await search({ ...film, tmdb: '' })).toHaveLength(count);
  expect(calls).toHaveLength(2);
});

it('has nothing to look for without a number or a name', async () => {
  expect(await search({ ...film, tmdb: '', title: '' })).toEqual([]);
  expect(calls).toEqual([]);
});

it('never keeps the key that comes in the addresses', async () => {
  reply = () =>
    found([
      raw({ url: `/subtitle/1-2.zip?api_key=${KEY}` }),
      raw({ url: `https://dl.subdl.com/subtitle/3-4.zip?api_key=${KEY}#x` }),
      raw({ url: '/subtitle/5', unpack_files: [inside({ url: `/subtitle/5/b?api_key=${KEY}` })] }),
    ]);
  const hits = await search();
  expect(hits.map(({ id }) => id)).toEqual([
    '/subtitle/1-2.zip',
    '/subtitle/3-4.zip',
    '/subtitle/5/b',
  ]);
  expect(JSON.stringify(hits)).not.toContain(KEY);
});

it.each([
  ['another server', raw({ url: 'https://example.com/subtitle/1.zip' })],
  ['a way out of the folder', raw({ url: '/subtitle/../me' })],
  ['no address', raw({ url: null })],
  ['another language', raw({ language: 'PT' })],
  ['only the foreign parts', raw({ release_name: 'Duna.FORCED.srt' })],
  ['a kind of file that the app does not read', raw({ unpack_files: [inside({ format: 'ass' })] })],
  ['something else', 'text'],
])('leaves out what is of no use: %s', async (_, subtitle) => {
  reply = () =>
    found([subtitle, raw({ url: '/subtitle/ok.zip' }), raw({ url: '/subtitle/ok.zip' })]);
  expect((await search()).map(({ id }) => id)).toEqual(['/subtitle/ok.zip']);
});

it.each<[string, object, string | null]>([
  ['alone', { season: 1, episode: 2 }, '/subtitle/1-2.zip'],
  ['alone, without numbers', { season: 0, episode: null }, '/subtitle/1-2.zip'],
  ['another episode', { season: 1, episode: 3 }, null],
  ['another season', { season: 2, full_season: true }, null],
  ['in a part of the season', { season: 1, episode_from: 1, episode_end: 5 }, '/subtitle/1-2.zip'],
  ['out of a part of the season', { season: 1, episode_from: 3, episode_end: 5 }, null],
  [
    'in a season, by its number',
    {
      full_season: true,
      unpack_files: [
        inside({ season: 1, episode: 1 }),
        inside({ season: 1, episode: 2, url: '/subtitle/1/b' }),
      ],
    },
    '/subtitle/1/b',
  ],
  [
    'in a season, by its name',
    {
      full_season: true,
      unpack_files: [
        inside({ episode: 0, name: 'Duna.S01E01.srt' }),
        inside({ episode: 0, name: 'Duna.S01E02.srt', url: '/subtitle/1/b' }),
      ],
    },
    '/subtitle/1/b',
  ],
  ['in a season without it', { full_season: true, unpack_files: [inside(), inside()] }, null],
])('finds the episode: %s', async (_, part, id) => {
  reply = (url) => (url.searchParams.has('tmdb_id') ? found([raw(part)]) : found([]));
  // A package may have others too, so it says which one was asked for.
  const own = id?.endsWith('.zip') ? `${id}#1x2` : id;
  expect((await search(series)).map((one) => one.id)).toEqual(own === null ? [] : [own]);
});

it('says which one describes the sounds, and leaves the translations of a machine for last', async () => {
  reply = () => found([raw({ ai_translated: true }), raw({ url: '/subtitle/b.zip', hi: true })]);
  expect(await search()).toMatchObject([
    { forDeaf: true, automatic: false },
    { forDeaf: false, automatic: true },
  ]);
});

it('tells nothing found from something wrong', async () => {
  reply = () => ({ body: { status: false, error: "can't find movie or tv" } });
  expect(await search()).toEqual([]);
  reply = () => ({ body: { status: false, error: 'internal' } });
  await expect(search()).rejects.toMatchObject({ code: 'unavailable' });
});

it.each<[string, Reply, SubtitleProblem, number]>([
  ['the page of a proxy', { status: 403, body: '<html>' }, 'unavailable', 1],
  ['the limit of the day', { status: 429, body: { error: 'daily_limit' } }, 'quota', 1],
  ['too many at once', { status: 429, body: { error: 'rate_limit' } }, 'busy', 2],
  ['a failure of its own', { status: 502, body: 'x' }, 'unavailable', 2],
  ['an address that is gone', { status: 404, body: { error: 'not found' } }, 'unavailable', 1],
  ['a plan that is paid', { status: 402, body: { error: 'paid' } }, 'denied', 1],
])('fails with a reason: %s', async (_, answer, code, count) => {
  reply = () => answer;
  await expect(search()).rejects.toMatchObject({ code });
  expect(calls).toHaveLength(count);
  expect(onRejected).not.toHaveBeenCalled();
});

it('does not ask again with a key that was refused', async () => {
  reply = () => ({ status: 403, body: { status: false, error: 'not_authorized' } });
  const provider = create();
  await expect(provider.search(film, 'en', signal)).rejects.toMatchObject({ code: 'credentials' });
  await expect(provider.check()).rejects.toMatchObject({ code: 'credentials' });
  await expect(create(true).check()).rejects.toMatchObject({ code: 'credentials' });
  expect(calls).toHaveLength(1);
  expect(onRejected).toHaveBeenCalledOnce();
});

it('checks a key', async () => {
  reply = () => ({ body: { status: true } });
  await create().check();
  expect(calls[0]?.url.pathname).toBe('/api/v1/me');
  reply = () => ({ body: 'x' });
  await expect(create().check()).rejects.toMatchObject({ code: 'unavailable' });
});

it('downloads a file, alone or out of a package', async () => {
  reply = () => ({ body: SRT });
  expect(await create().download({ ...hit, id: '/subtitle/1/a' }, film)).toBe(SRT);
  expect(calls[0]?.url.href).toBe(`https://dl.subdl.com/subtitle/1/a?api_key=${KEY}`);
  reply = () => ({
    body: zipSync({ 'S01E01.srt': strToU8('no'), 'S01E02.srt': strToU8(SRT) }),
  });
  expect(await create().download(hit, series)).toBe(SRT);
});

it('says when the provider does not give a file to this key, which is still good', async () => {
  reply = () => ({ status: 403, body: { error: 'download_token_required' } });
  await expect(create().download(hit, film)).rejects.toMatchObject({ code: 'denied' });
  expect(onRejected).not.toHaveBeenCalled();
  await expect(create().download({ ...hit, id: '/me' }, film)).rejects.toMatchObject({
    code: 'format',
  });
  expect(calls).toHaveLength(1);
});
