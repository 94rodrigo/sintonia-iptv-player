import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hit, Wanted } from './provider';
import { SubDl } from './subdl';

const KEY = 'user-key';
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nOlá\n';
const film: Wanted = { title: 'Duna', year: 2021, tmdb: '1', episode: null, hash: null };
const series: Wanted = { ...film, episode: { season: 1, episode: 2 } };
const { signal } = new AbortController();

let calls: URL[];
let reply: (url: URL, init: RequestInit) => Response | Promise<Response>;
let onRejected: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  calls = [];
  onRejected = vi.fn<() => void>();
  vi.stubGlobal('fetch', (address: string, init: RequestInit) => {
    const url = new URL(address);
    calls.push(url);
    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      Promise.resolve(reply(url, init)).then(resolve, reject);
    });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const found = (subtitles: unknown, results: unknown = [{ year: 2021 }]) =>
  json({ status: true, results, subtitles });
const raw = (part: object = {}) => ({
  release_name: 'Duna.1080p',
  name: 'duna.zip',
  url: '/subtitle/1-2.zip',
  ...part,
});
const file = (part: object = {}) => ({
  name: 'a.srt',
  format: 'srt',
  size: 10,
  url: '/subtitle/1/a',
  ...part,
});
const create = (pause = 1) =>
  new SubDl({ account: { key: KEY, isRejected: false }, onRejected, pause });
/** Only by the number, so that each answer is read once. */
const search = (wanted: Wanted, subtitles: unknown) => {
  reply = (url) => (url.searchParams.has('tmdb_id') ? found(subtitles) : found([]));
  return create().search(wanted, 'pt-BR', signal);
};
const ids = (hits: Hit[]) => hits.map(({ id }) => id);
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

describe('answers that make no sense', () => {
  it.each<[string, unknown]>([
    ['null', null],
    ['an object', {}],
    ['a text', 'none'],
    ['holes', [null, 1, 'a', [], {}]],
    ['other types', [{ url: 5, release_name: {}, name: [], language: 3, unpack_files: 'x' }]],
    ['files without an address', [raw({ unpack_files: [file({ url: null })] })]],
  ])('finds nothing in %s', async (_, subtitles) => {
    expect(await search(film, subtitles)).toEqual([]);
  });

  it.each<[string, () => Response]>([
    ['an empty body', () => new Response('')],
    ['the page of a hotel', () => new Response('<html>Wi-Fi</html>')],
    ['null', () => json(null)],
    ['a list', () => json([])],
    ['no status', () => json({ subtitles: [raw()] })],
    ['a status in words', () => json({ status: 'true', subtitles: [raw()] })],
  ])('does not say that there is nothing when the answer is %s', async (_, answer) => {
    reply = answer;
    await expect(create().search(film, 'en', signal)).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('reads the names whatever their type and size', async () => {
    const [one] = await search(film, [
      raw({ release_name: 7, name: ` ${'Duna\n\t '.repeat(5000)}`, hi: 'yes' }),
    ]);
    expect(one).toMatchObject({ forDeaf: false });
    expect(one?.release.length).toBeLessThanOrEqual(200);
    expect(one?.release).not.toMatch(/[\n\t]/);
  });

  it('goes through a list far longer than what was asked for', async () => {
    const many = Array.from({ length: 30_000 }, (_, index) =>
      raw({
        url: `/subtitle/${index}.zip`,
        unpack_files: [null, file({ url: `/subtitle/1/${index}` })],
      }),
    );
    expect(await search(film, many)).toHaveLength(30_000);
  });
});

describe('the key', () => {
  it.each([
    `/subtitle/1.zip?api_key=${KEY}`,
    `/subtitle/1.zip&api_key=${KEY}`,
    `/subtitle/1.zip;api_key=${KEY}`,
    `/subtitle/1.zip%3Fapi_key=${KEY}`,
    `/subtitle/1.zip#${KEY}`,
    `https://${KEY}@dl.subdl.com/subtitle/1.zip`,
    `https://dl.subdl.com.example.com/subtitle/1.zip?api_key=${KEY}`,
    `//example.com/subtitle/1.zip?api_key=${KEY}`,
  ])('is never kept with what was found: %s', async (url) => {
    expect(JSON.stringify(await search(film, [raw({ url })]))).not.toContain(KEY);
  });

  it('is not in the error of a request that failed', async () => {
    reply = (url) => Promise.reject(new TypeError(`Failed to fetch ${url.href}`));
    const error: unknown = await create()
      .search(film, 'en', signal)
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'unavailable' });
    expect(
      `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ''}`,
    ).not.toContain(KEY);
  });

  it('goes whole, even with letters that mean something in an address', async () => {
    reply = () => json({ status: true });
    const key = 'a&b=c#d+e%20';
    await new SubDl({ account: { key, isRejected: false }, onRejected }).check();
    expect(calls[0]?.searchParams.get('api_key')).toBe(key);
  });
});

describe('episodes', () => {
  it.each<[string, object]>([
    ['zero', { season: 0, episode: 0, episode_from: 0, episode_end: 0 }],
    ['null', { season: null, episode: null, episode_from: null, episode_end: null }],
    ['words', { season: '', episode: 'x', episode_from: 'a', episode_end: 'b' }],
  ])('takes %s for an unknown number', async (_, part) => {
    expect(await search(series, [raw(part)])).toHaveLength(1);
  });

  it('does not take the only file of a package when its number is of another episode', async () => {
    const unpack_files = [file({ name: 'Duna.S01E05.srt', season: 1, episode: 5 })];
    expect(ids(await search(series, [raw({ season: 1, episode: null, unpack_files })]))).toEqual(
      [],
    );
  });

  it('does not take a special for the episode with the same number', async () => {
    const unpack_files = [
      file({
        name: 'Duna.S00E02.srt',
        season: 0,
        episode: 2,
        size: 90,
        url: '/subtitle/1/special',
      }),
      file({ name: 'Duna.S01E02.srt', season: 1, episode: 2, size: 10, url: '/subtitle/1/right' }),
    ];
    expect(ids(await search(series, [raw({ full_season: true, unpack_files })]))).toEqual([
      '/subtitle/1/right',
    ]);
  });

  it('finds one in the middle of a whole season', async () => {
    const unpack_files = Array.from({ length: 40 }, (_, index) =>
      file({ season: 1, episode: index + 1, url: `/subtitle/1/${index + 1}` }),
    );
    expect(ids(await search(series, [raw({ full_season: true, unpack_files })]))).toEqual([
      '/subtitle/1/2',
    ]);
  });

  it('refuses a package without the episode, instead of showing another', async () => {
    reply = () =>
      new Response(
        zipSync({ 'a.S01E01.srt': strToU8(SRT), 'a.S01E03.srt': strToU8(SRT) }) as BodyInit,
      );
    await expect(create().download(hit, series)).rejects.toMatchObject({ code: 'format' });
  });
});

it('finds the subtitles of a film whose name has the word Forced', async () => {
  const named = { ...film, title: 'Forced Vengeance', year: 1982 };
  const release_name = 'Forced.Vengeance.1982.1080p.BluRay';
  expect(await search(named, [raw({ release_name })])).toHaveLength(1);
});

describe('a bad network', () => {
  it('gives up after a while, and says so', async () => {
    vi.useFakeTimers();
    reply = () => new Promise<Response>(() => undefined);
    const failed = expect(create().search(film, 'en', signal)).rejects.toMatchObject({
      code: 'timeout',
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await failed;
    expect(calls).toHaveLength(1);
  });

  it('gives up on a file that never ends', async () => {
    vi.useFakeTimers();
    // As the browser does it: giving up on a request also ends its body.
    reply = (_, init) =>
      new Response(
        new ReadableStream({
          start: (body) => {
            body.enqueue(strToU8('1\n'));
            init.signal?.addEventListener('abort', () =>
              body.error(new DOMException('', 'AbortError')),
            );
          },
        }),
      );
    const failed = expect(create().download(hit, film)).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(20_000);
    await failed;
  });

  it('stops asking when the user leaves between two tries', async () => {
    const controller = new AbortController();
    reply = () => json({ error: 'rate_limit' }, 429);
    const late = create(50).search(film, 'en', controller.signal);
    setTimeout(() => controller.abort(), 20);
    await expect(late).rejects.toMatchObject({ code: 'cancelled' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(calls).toHaveLength(1);
  });

  it('refuses a file that is too big', async () => {
    reply = () => new Response(new Uint8Array(9 * 1024 * 1024));
    await expect(create().download(hit, film)).rejects.toMatchObject({ code: 'format' });
  });

  it('tells a key that was refused only once, with both languages on their way', async () => {
    reply = () => json({ error: 'not_authorized' }, 401);
    const provider = create();
    await Promise.allSettled([
      provider.search(film, 'en', signal),
      provider.search(film, 'pt-BR', signal),
    ]);
    calls = [];
    await expect(provider.download(hit, film)).rejects.toMatchObject({ code: 'credentials' });
    expect(calls).toEqual([]);
  });
});

it.each<[string, object, number, string]>([
  ['a limit', { error: 'daily_limit' }, 403, 'quota'],
  ['a reason that is not known', { error: 'region_blocked' }, 403, 'unavailable'],
  ['a limit of the key', { error: 'x', message: 'API key limit' }, 403, 'unavailable'],
])('keeps the key after a refusal for %s', async (_, body, status, code) => {
  reply = () => json(body, status);
  await expect(create().search(film, 'en', signal)).rejects.toMatchObject({ code });
  expect(onRejected).not.toHaveBeenCalled();
});

it('says that a file is not for this key, without blaming the key', async () => {
  reply = () => json({ error: 'region_blocked' }, 403);
  await expect(create().download(hit, film)).rejects.toMatchObject({ code: 'denied' });
  expect(onRejected).not.toHaveBeenCalled();
});
