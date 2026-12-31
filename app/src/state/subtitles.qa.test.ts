import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { localWorker, m3uProfile, xtreamProfile } from '../data/testing';
import type { Items } from '../domain/catalog';
import type { Hit, Wanted } from '../subtitles/provider';
import { nextMidnight } from '../subtitles/quota';
import { SubtitleStore } from '../subtitles/store';
import { Lists } from './lists';
import { Subtitles } from './subtitles';
import type { Subject, Titles } from './titles';
import { wantedOf } from './wanted';

const LINK = 'https://www.opensubtitles.com/download/a.srt';
const wanted: Wanted = { title: 'Duna', year: null, tmdb: '', episode: null, hash: null };
const title = { list: 'a', key: 'a film' };
const { signal } = new AbortController();
const hit = (id: string): Hit => ({
  provider: 'opensubtitles',
  id,
  language: 'pt-BR',
  release: '',
  downloads: null,
  forDeaf: false,
  automatic: false,
  exact: false,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let count = 0;
let store: SubtitleStore;
let paths: string[];
let answers: Record<string, () => Response>;

beforeEach(async () => {
  localStorage.clear();
  count += 1;
  store = await SubtitleStore.open(`state-qa-${count}`);
  paths = [];
  answers = {
    '/download': () => json({ link: LINK, remaining: 3 }),
    '/login': () => json({}, 401),
    '/download/a.srt': () => new Response('1\n00:00:01,000 --> 00:00:02,000\nOlá\n'),
  };
  vi.stubGlobal('fetch', (address: string, { signal }: { signal: AbortSignal }) => {
    if (signal.aborted) return Promise.reject(new DOMException('', 'AbortError'));
    const path = new URL(address).pathname.replace('/api/v1', '');
    paths.push(path);
    return Promise.resolve(answers[path]?.() ?? json({}, 404));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const create = () =>
  new Subtitles({ key: 'k', version: '1', openStore: () => Promise.resolve(store) });
const times = (path: string) => paths.filter((other) => other === path).length;
/** Time for what nobody waits for to be saved. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('two decisions in a row', () => {
  it('stays off when the user gives up while a saved subtitle is read', async () => {
    const subtitles = create();
    const before = await subtitles.choose(title, hit('1'), wanted, signal);
    const controller = new AbortController();
    const late = subtitles.choose(title, hit('1'), wanted, controller.signal);
    // The same as the screen does with "No subtitles".
    controller.abort();
    subtitles.remember(title, before, true);
    await late.catch(() => undefined);
    await settle();
    expect((await subtitles.restore(title))?.isOff).toBe(true);
  });

  it('remembers the last choice when the one before was still being saved', async () => {
    const subtitles = create();
    await subtitles.choose(title, hit('2'), wanted, signal);
    const controller = new AbortController();
    const saveFile = store.saveFile.bind(store);
    let release: () => void = () => undefined;
    vi.spyOn(store, 'saveFile').mockImplementation(async (...file) => {
      await new Promise<void>((resolve) => (release = resolve));
      return saveFile(...file);
    });
    const late = subtitles.choose(title, hit('1'), wanted, controller.signal);
    await vi.waitFor(() => expect(store.saveFile).toHaveBeenCalled());
    controller.abort();
    await subtitles.choose(title, hit('2'), wanted, signal);
    release();
    await late.catch(() => undefined);
    await settle();
    expect((await subtitles.restore(title))?.track.hit.id).toBe('2');
  });
});

describe('storage', () => {
  it('shows the subtitle when there is no room for it', async () => {
    vi.spyOn(store, 'saveFile').mockRejectedValue(new DOMException('', 'QuotaExceededError'));
    vi.spyOn(store, 'saveChoice').mockRejectedValue(new DOMException('', 'QuotaExceededError'));
    const subtitles = create();
    const track = await subtitles.choose(title, hit('1'), wanted, signal);
    expect(track.cues).toHaveLength(1);
    expect(subtitles.getState().saved.size).toBe(0);
    expect(subtitles.adjust(title, track, 2).delay).toBe(2);
  });

  it('does not say that a subtitle is on the TV after it made room for another', async () => {
    const now = vi.spyOn(Date, 'now');
    for (let index = 0; index < 60; index += 1) {
      now.mockReturnValue(1000 + index);
      await store.saveFile(hit(`old-${index}`), 'a', 'a');
    }
    now.mockRestore();
    const subtitles = create();
    await subtitles.choose(title, hit('1'), wanted, signal);
    const saved = [...subtitles.getState().saved].sort();
    expect(saved).toEqual((await store.savedKeys()).sort());
  });

  it('downloads again what the TV damaged', async () => {
    const subtitles = create();
    await subtitles.choose(title, hit('1'), wanted, signal);
    vi.spyOn(store, 'file').mockRejectedValue(new Error('damaged'));
    expect(await subtitles.restore(title)).toBeNull();
    expect((await subtitles.choose(title, hit('1'), wanted, signal)).cues).toHaveLength(1);
    expect(times('/download')).toBe(2);
  });
});

describe('limits of the provider', () => {
  it('asks again only after midnight in Greenwich', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 29, 23, 59, 50) });
    answers['/download'] = () => json({ link: LINK, remaining: 0 });
    const subtitles = create();
    await subtitles.choose(title, hit('1'), wanted, signal);
    expect(subtitles.getState().quota).toEqual({ left: 0, resetsAt: nextMidnight(Date.now()) });
    const again = () => subtitles.choose(title, hit('2'), wanted, signal);
    await expect(again()).rejects.toMatchObject({ code: 'quota' });
    expect(times('/download')).toBe(1);
    // What is on the TV does not count.
    await subtitles.choose(title, hit('1'), wanted, signal);
    vi.setSystemTime(Date.UTC(2026, 11, 30, 0, 0, 1));
    answers['/download'] = () => json({ link: LINK, remaining: 4 });
    await again();
    expect(times('/download')).toBe(2);
    expect(subtitles.getState().quota?.left).toBe(4);
  });

  it('goes on without the account that was refused in the middle, even after a restart', async () => {
    await store.saveSession({
      username: 'demo',
      password: 'demo',
      token: 'old',
      tokenUntil: Date.now() + 60_000,
      host: 'api.opensubtitles.com',
      isRejected: false,
      quota: null,
    });
    const accepted = answers['/download'];
    answers['/download'] = () => json({ message: 'invalid token' }, 401);
    const subtitles = create();
    await expect(subtitles.choose(title, hit('1'), wanted, signal)).rejects.toMatchObject({
      code: 'credentials',
    });
    expect(subtitles.getState().account?.isRejected).toBe(true);
    if (accepted) answers['/download'] = accepted;
    await subtitles.choose(title, hit('1'), wanted, signal);
    await settle();
    await create().choose(title, hit('2'), wanted, signal);
    expect(times('/login')).toBe(1);
  });
});

describe('wantedOf', () => {
  const item: Items['movies'] = {
    id: '1',
    name: 'Duna (2021) [4K]',
    logo: '',
    rating: null,
    year: null,
    extension: 'mp4',
    url: '',
  };
  const origin = { category: null, index: 0, generation: 1 };
  const film: Subject = { list: 'a', kind: 'movies', item, origin, episode: null };
  const titles = (part: Partial<Record<keyof Titles, unknown>>) =>
    ({
      movieDetails: () => Promise.resolve(null),
      spareAddress: () => Promise.resolve(null),
      ...part,
    }) as unknown as Titles;

  it('searches with what it has when the panel fails or takes too long', async () => {
    const known = { title: 'Duna', year: 2021, tmdb: '', episode: null, hash: null };
    const failing = titles({
      movieDetails: () => Promise.reject(new Error()),
      spareAddress: () => Promise.reject(new Error()),
    });
    expect(await wantedOf(failing, film, signal)).toEqual(known);
    vi.useFakeTimers();
    const never = () => new Promise(() => undefined);
    const slow = wantedOf(titles({ movieDetails: never, spareAddress: never }), film, signal);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await slow).toEqual(known);
  });

  it('never sends an address that a list put in the place of the name', async () => {
    const name = 'http://tv.example.com/get?user=ana';
    const subject: Subject = { ...film, item: { ...item, name } };
    expect((await wantedOf(titles({}), subject, signal)).title).toBe('');
  });

  it('does not touch the film after the user left it', async () => {
    let answer: (address: string) => void = () => undefined;
    const slow = titles({
      spareAddress: () => new Promise((resolve) => (answer = resolve)),
    });
    const controller = new AbortController();
    const work = wantedOf(slow, film, controller.signal).catch(() => undefined);
    await settle();
    controller.abort();
    answer('https://tv.example.com/film.mp4');
    await work;
    // The account may only take one more connection, and the next film needs it.
    expect(paths).toEqual([]);
  });
});

describe('spareAddress', () => {
  const PANEL = 'https://panel.example.com';
  let library: Library | undefined;
  afterEach(() => library?.close());

  async function spareOf(user: object, type: 'xtream' | 'm3u' = 'xtream') {
    const profile =
      type === 'xtream'
        ? xtreamProfile(PANEL, { id: 'a' })
        : m3uProfile('https://tv.example.com/list.m3u', { id: 'a' });
    vi.stubGlobal('fetch', (address: string) => {
      const { pathname, searchParams } = new URL(address);
      if (pathname === '/list.m3u') {
        return Promise.resolve(
          new Response('#EXTM3U\n#EXTINF:-1,Filme\nhttps://tv.example.com/movie/a/b/1.mp4\n'),
        );
      }
      const action = searchParams.get('action');
      if (action === null) {
        return Promise.resolve(json({ user_info: { auth: 1, status: 'Active', ...user } }));
      }
      const films = [{ stream_id: 1, name: 'Filme', container_extension: 'mp4' }];
      return Promise.resolve(json(action === 'get_vod_streams' ? films : []));
    });
    library = await Library.open({
      name: `state-qa-lists-${count}`,
      createWorker: localWorker,
      openProxy: () => Promise.reject(new Error('no service')),
    });
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const opened = library;
    const lists = new Lists(() => Promise.resolve(opened));
    await lists.start();
    const [item] = (await lists.getState().catalog?.items('movies', null, 0, 1)) ?? [];
    if (!item) throw new Error('empty list');
    const origin = { category: null, index: 0, generation: 1 };
    const subject: Subject = { list: 'a', kind: 'movies', item, origin, episode: null };
    return lists.titles.spareAddress(subject, signal);
  }

  it.each([
    ['1', '0'],
    ['1', '1'],
    ['2', '1'],
    ['2', '2'],
    // Another device, and the film that the panel did not count yet.
    ['3', '2'],
    ['2', '3'],
  ])('leaves an account of %s alone, with %s in use', async (max, active) => {
    expect(await spareOf({ max_connections: max, active_cons: active })).toBeNull();
  });

  it('reads the file when the account has room to spare', async () => {
    const address = await spareOf({ max_connections: '3', active_cons: '1' });
    expect(address).toBe(`${PANEL}/movie/demo/demo/1.mp4`);
  });

  it('leaves the account alone when the panel does not say how many it takes', async () => {
    expect(await spareOf({ active_cons: '1' })).toBeNull();
  });

  it('never does it in M3U', async () => {
    expect(await spareOf({}, 'm3u')).toBeNull();
  });
});
