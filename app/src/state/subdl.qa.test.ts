import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hit, Wanted } from '../subtitles/provider';
import { SubtitleStore } from '../subtitles/store';
import { Subtitles } from './subtitles';

const srt = (words: string) => `1\n00:00:01,000 --> 00:00:02,000\n${words}\n`;
const FIRST_KEY = 'first-key';
const SECOND_KEY = 'second-key';
const wanted: Wanted = { title: 'Duna', year: null, tmdb: '', episode: null, hash: null };
const title = { list: 'a', key: 'a film' };
const { signal } = new AbortController();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = () => json({ status: false, error: 'not_authorized' }, 403);

/** Something that ends when the test says so. */
function later<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type Answer = (key: string, url: URL) => Response | Promise<Response>;
let subdl: { me: Answer; subtitles: Answer; file: Answer };
let openSubtitles: () => Response | Promise<Response>;
let asked: URL[];
let count = 0;
let store: SubtitleStore;

beforeEach(async () => {
  localStorage.clear();
  count += 1;
  store = await SubtitleStore.open(`state-subdl-${count}`);
  asked = [];
  subdl = {
    me: () => json({ status: true }),
    subtitles: (key) =>
      json({ status: true, subtitles: [{ url: `/subtitle/1.zip?api_key=${key}` }] }),
    file: () => new Response(srt('Olá')),
  };
  openSubtitles = () =>
    json({ data: [{ attributes: { language: 'en', files: [{ file_id: 1 }] } }] });
  vi.stubGlobal('fetch', async (address: string) => {
    const url = new URL(address);
    asked.push(url);
    if (!url.hostname.endsWith('.subdl.com')) return openSubtitles();
    const key = url.searchParams.get('api_key') ?? '';
    if (url.hostname.startsWith('dl.')) return subdl.file(key, url);
    return url.pathname.endsWith('/me') ? subdl.me(key, url) : subdl.subtitles(key, url);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const create = (key = 'k') =>
  new Subtitles({ key, version: '1', openStore: () => Promise.resolve(store) });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const toSubdl = () => asked.filter(({ hostname }) => hostname.endsWith('.subdl.com'));
const hitOf = (id: string): Hit => ({
  provider: 'subdl',
  id,
  language: 'pt-BR',
  release: '',
  downloads: null,
  forDeaf: false,
  automatic: false,
  exact: false,
});

describe('packages with a whole season', () => {
  const season = () =>
    new Response(
      zipSync({
        'Show.S01E01.srt': strToU8(srt('primeiro')),
        'Show.S01E02.srt': strToU8(srt('segundo')),
      }) as BodyInit,
    );
  const episode = (number: number) => ({ episode: { season: 1, episode: number } });

  it('shows the words of each episode, and not those of the first that was downloaded', async () => {
    // Without the list of files, the provider only has the package to give.
    subdl.subtitles = () =>
      json({
        status: true,
        subtitles: [{ url: '/subtitle/9.zip', season: 1, full_season: true }],
      });
    subdl.file = season;
    const subtitles = create('');
    await subtitles.saveSubdlKey(FIRST_KEY);
    const watch = async (number: number) => {
      const [hit] = await subtitles.search({ ...wanted, ...episode(number) }, signal);
      const of = { list: 'a', key: `episode ${number}` };
      return subtitles.choose(of, hit as Hit, episode(number), signal);
    };
    expect((await watch(1)).cues[0]?.lines).toEqual(['primeiro']);
    expect((await watch(2)).cues[0]?.lines).toEqual(['segundo']);
  });
});

describe('two decisions about the key', () => {
  it('keeps the last key when the check of the one before ends later', async () => {
    const slow = later<Response>();
    subdl.me = (key) => (key === FIRST_KEY ? slow.promise : json({ status: true }));
    const subtitles = create();
    const first = subtitles.saveSubdlKey(FIRST_KEY).catch(() => undefined);
    await subtitles.saveSubdlKey(SECOND_KEY);
    slow.resolve(json({ status: true }));
    await first;
    expect((await store.subdl())?.key).toBe(SECOND_KEY);
    expect(subtitles.getState().subdl?.ending).toBe(SECOND_KEY.slice(-4));
  });

  it('stays without a key when it is removed during a check', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    const slow = later<Response>();
    subdl.me = () => slow.promise;
    const late = subtitles.saveSubdlKey(SECOND_KEY).catch(() => undefined);
    await settle();
    await subtitles.removeSubdlKey();
    slow.resolve(json({ status: true }));
    await late;
    expect(await store.subdl()).toBeNull();
    expect(subtitles.getState().subdl).toBeNull();
  });

  it('does not bring back a removed key when it is refused at that moment', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    const slow = later<Response>();
    subdl.subtitles = () => slow.promise;
    const searching = subtitles.search(wanted, signal);
    await settle();
    // The TV takes a while to erase, and the answer comes in between.
    const erase = store.saveSubdl.bind(store);
    vi.spyOn(store, 'saveSubdl').mockImplementationOnce(async (account) => {
      await erase(account);
      slow.resolve(refusal());
      await settle();
    });
    await subtitles.removeSubdlKey();
    await searching;
    await settle();
    expect(subtitles.getState().subdl).toBeNull();
    expect(await store.subdl()).toBeNull();
  });

  it('keeps the new key when the old one is refused while the TV saves it', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    const slow = later<Response>();
    subdl.subtitles = () => slow.promise;
    const searching = subtitles.search(wanted, signal);
    await settle();
    const save = store.saveSubdl.bind(store);
    vi.spyOn(store, 'saveSubdl').mockImplementationOnce(async (account) => {
      await save(account);
      slow.resolve(refusal());
      await settle();
    });
    await subtitles.saveSubdlKey(SECOND_KEY);
    await searching;
    await settle();
    // What the app finds when the TV opens it again.
    expect(await store.subdl()).toEqual({ key: SECOND_KEY, isRejected: false });
  });
});

describe('the key changes with something on its way', () => {
  it('does not blame the new key for the refusal of the old one', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    const slow = later<Response>();
    subdl.subtitles = (key) => (key === FIRST_KEY ? slow.promise.then(refusal) : json({}));
    const searching = subtitles.search(wanted, signal);
    await settle();
    await subtitles.saveSubdlKey(SECOND_KEY);
    slow.resolve(refusal());
    expect(await searching).toHaveLength(1);
    await settle();
    expect(subtitles.getState().subdl).toEqual({ ending: '-key', isRejected: false });
    expect(await store.subdl()).toEqual({ key: SECOND_KEY, isRejected: false });
  });

  it('finishes a download after the key is gone, and shows it again without one', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    const slow = later<Response>();
    subdl.file = () => slow.promise;
    const track = subtitles.choose(title, hitOf('/subtitle/1.zip'), wanted, signal);
    await settle();
    await subtitles.removeSubdlKey();
    slow.resolve(new Response(srt('Olá')));
    expect((await track).cues).toHaveLength(1);
    await settle();
    const again = create();
    expect((await again.restore(title))?.track.hit.id).toBe('/subtitle/1.zip');
  });

  it('asks nothing of SubDL without a key, or with one that was refused', async () => {
    await create().search(wanted, signal);
    await store.saveSubdl({ key: FIRST_KEY, isRejected: true });
    const subtitles = create();
    await subtitles.search(wanted, signal);
    await expect(
      subtitles.choose(title, hitOf('/subtitle/1.zip'), wanted, signal),
    ).rejects.toMatchObject({ code: 'credentials', provider: 'subdl' });
    expect(toSubdl()).toEqual([]);
  });

  it('takes the place of a key that was refused', async () => {
    await store.saveSubdl({ key: FIRST_KEY, isRejected: true });
    const subtitles = create();
    await subtitles.saveSubdlKey(SECOND_KEY);
    await subtitles.search(wanted, signal);
    expect(toSubdl().every((url) => url.searchParams.get('api_key') === SECOND_KEY)).toBe(true);
    expect(await store.subdl()).toEqual({ key: SECOND_KEY, isRejected: false });
  });
});

describe('two providers', () => {
  it('shows what one has while the other does not answer', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    subdl.subtitles = () => json({ error: 'x' }, 400);
    expect((await subtitles.search(wanted, signal)).map(({ provider }) => provider)).toEqual([
      'opensubtitles',
    ]);
    subdl.subtitles = () => json({ status: true, subtitles: [{ url: '/subtitle/1.zip' }] });
    openSubtitles = () => json({}, 400);
    expect((await subtitles.search(wanted, signal)).map(({ provider }) => provider)).toEqual([
      'subdl',
      'subdl',
    ]);
  });

  it('does not wait for the slow one longer than its limit', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    vi.stubGlobal('fetch', (address: string, { signal: stop }: { signal: AbortSignal }) =>
      address.includes('subdl.com')
        ? new Promise((_, reject) => {
            stop.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
          })
        : Promise.resolve(openSubtitles()),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const searching = subtitles.search(wanted, signal);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await searching).toHaveLength(1);
  });

  it('downloads the same one only once', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    const choose = () => subtitles.choose(title, hitOf('/subtitle/1.zip'), wanted, signal);
    await Promise.all([choose(), choose()]);
    await choose();
    expect(toSubdl().filter(({ hostname }) => hostname.startsWith('dl.'))).toHaveLength(1);
  });

  it('keeps the key out of the state, of the choice and of the preferences', async () => {
    const subtitles = create();
    await subtitles.saveSubdlKey(FIRST_KEY);
    const hits = await subtitles.search(wanted, signal);
    const hit = hits.find(({ provider }) => provider === 'subdl') as Hit;
    await subtitles.choose(title, hit, wanted, signal);
    await settle();
    const { saved, ...state } = subtitles.getState();
    const seen = [state, [...saved], await store.choice(title.key), { ...localStorage }, hits];
    expect(JSON.stringify(seen)).not.toContain(FIRST_KEY);
  });
});

it('gives the slow one only a while more, once the other has something to show', async () => {
  const subtitles = create();
  await subtitles.saveSubdlKey(FIRST_KEY);
  vi.stubGlobal('fetch', (address: string, { signal: stop }: { signal: AbortSignal }) =>
    address.includes('subdl.com')
      ? new Promise((_, reject) => {
          stop.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        })
      : Promise.resolve(openSubtitles()),
  );
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const onMissing = vi.fn();
  const searching = subtitles.search(wanted, signal, onMissing);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await searching).toHaveLength(1);
  expect(onMissing).toHaveBeenCalledWith([
    expect.objectContaining({ code: 'timeout', provider: 'subdl' }),
  ]);
});

it('puts SubDL first when there is nothing left to download from the other', async () => {
  const subtitles = create();
  await subtitles.saveSubdlKey(FIRST_KEY);
  openSubtitles = () =>
    json({ message: 'over', remaining: 0, reset_time_utc: '2999-01-01T00:00:00.000Z' }, 406);
  await subtitles
    .choose(title, { ...hitOf('1'), provider: 'opensubtitles' }, wanted, signal)
    .catch(() => undefined);
  expect(subtitles.getState().quota?.left).toBe(0);
  openSubtitles = () =>
    json({ data: [{ attributes: { language: 'pt-BR', files: [{ file_id: 1 }] } }] });
  const [first] = await subtitles.search(wanted, signal);
  expect(first?.provider).toBe('subdl');
});

it('lets go of a key when the user gives up during the check', async () => {
  const slow = later<Response>();
  subdl.me = () => slow.promise;
  const subtitles = create();
  const controller = new AbortController();
  const saving = subtitles.saveSubdlKey(FIRST_KEY, controller.signal);
  await settle();
  controller.abort();
  slow.resolve(json({ status: true }));
  await expect(saving).rejects.toMatchObject({ code: 'cancelled' });
  expect(await store.subdl()).toBeNull();
});

it('does not trust the key when the answer is the page of something on the way', async () => {
  const subtitles = create();
  for (const answer of [
    () => new Response('<html>', { status: 200 }),
    () => new Response('<html>', { status: 403 }),
    () => new Response('', { status: 200 }),
    () => json(null),
  ]) {
    subdl.me = answer;
    await expect(subtitles.saveSubdlKey(FIRST_KEY)).rejects.toMatchObject({ code: 'unavailable' });
  }
  expect(await store.subdl()).toBeNull();
});
