import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Hit, Wanted } from '../subtitles/provider';
import { SubtitleStore } from '../subtitles/store';
import { SubDl } from '../subtitles/subdl';
import { Subtitles } from './subtitles';

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nOlá\n';
const LINK = 'https://www.opensubtitles.com/download/a.srt';
const wanted: Wanted = { title: 'Duna', year: null, tmdb: '', episode: null, hash: null };
const title = { list: 'a', key: 'a film' };
const signal = new AbortController().signal;
const hit: Hit = {
  provider: 'opensubtitles',
  id: '7',
  language: 'pt-BR',
  release: '',
  downloads: null,
  forDeaf: false,
  automatic: false,
  exact: false,
};

let asked: string[];
let file: string;
let refused: string | null;
beforeEach(() => {
  localStorage.clear();
  asked = [];
  file = SRT;
  refused = null;
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    if (address === LINK) return Promise.resolve(new Response(file));
    if (refused && address.includes(refused)) {
      return Promise.resolve(new Response('{}', { status: 400 }));
    }
    const data = [
      {
        attributes: {
          language: address.includes('pt-br') ? 'pt-BR' : 'en',
          files: [{ file_id: 1 }],
        },
      },
    ];
    return Promise.resolve(new Response(JSON.stringify({ data, link: LINK, remaining: 3 })));
  });
});
afterEach(() => vi.unstubAllGlobals());

let count = 0;
const create = (openStore = () => SubtitleStore.open(`state-${count}`)) =>
  new Subtitles({ key: 'k', version: '1', openStore });
beforeEach(() => {
  count += 1;
});

it('looks in both languages, the preferred one first', async () => {
  const subtitles = create();
  const languages = async () =>
    (await subtitles.search(wanted, signal)).map(({ language }) => language);
  expect(await languages()).toEqual(['pt-BR', 'en']);
  subtitles.setLanguage('en');
  expect(await languages()).toEqual(['en', 'pt-BR']);
  // One of them alone is still worth showing.
  refused = 'languages=en';
  expect(await languages()).toEqual(['pt-BR']);
  refused = 'languages';
  await expect(languages()).rejects.toMatchObject({ code: 'unavailable' });
});

it('works without a storage, until the app ends', async () => {
  const subtitles = create(() => Promise.reject(new Error()));
  const track = await subtitles.choose(title, hit, wanted, signal);
  expect(track.cues).toHaveLength(1);
  expect(subtitles.getState().saved.size).toBe(0);
  expect(await subtitles.restore(title)).toBeNull();
  subtitles.remember(title, track, true);
  await subtitles.keepLists([]);
});

it('does not keep a file without subtitles', async () => {
  file = '<html>';
  const subtitles = create();
  await expect(subtitles.choose(title, hit, wanted, signal)).rejects.toMatchObject({
    code: 'format',
  });
  expect(subtitles.getState().saved.size).toBe(0);
  expect(await subtitles.restore(title)).toBeNull();
});

it('forgets the choices of the lists that are gone', async () => {
  const subtitles = create();
  const track = await subtitles.choose(title, hit, wanted, signal);
  expect(subtitles.adjust(title, track, 0.1 + 0.2).delay).toBe(0.3);
  expect((await subtitles.restore(title))?.track.delay).toBe(0.3);
  await subtitles.keepLists(['a']);
  expect(await subtitles.restore(title)).not.toBeNull();
  await subtitles.keepLists(['b']);
  expect(await subtitles.restore(title)).toBeNull();
});

it('ignores preferences that make no sense', () => {
  localStorage.setItem('sintonia:subtitles', '{"language":"xx","size":"huge","color":"yellow"}');
  expect(create().getState()).toMatchObject({
    language: 'pt-BR',
    look: { size: 'medium', color: 'yellow', background: 'shade' },
  });
  localStorage.setItem('sintonia:subtitles', '[broken');
  expect(create().getState().language).toBe('pt-BR');
});

it('keeps a file that already counted, even when the user gives up', async () => {
  const subtitles = create();
  const controller = new AbortController();
  const late = subtitles.choose(title, hit, wanted, controller.signal);
  controller.abort();
  await expect(late).rejects.toMatchObject({ code: 'cancelled' });
  expect(subtitles.getState().saved.size).toBe(1);
  expect(await subtitles.restore(title)).toBeNull();
});

it('asks for a file only once, however many times it is chosen', async () => {
  const subtitles = create();
  const choose = () => subtitles.choose(title, hit, wanted, signal);
  await Promise.all([choose(), choose()]);
  await choose();
  expect(asked.filter((address) => address === LINK)).toHaveLength(1);
});

it('shows what is on the TV without a provider', async () => {
  await create().choose(title, hit, wanted, signal);
  const openStore = () => SubtitleStore.open(`state-${count}`);
  const subtitles = new Subtitles({ key: '', version: '1', openStore });
  expect((await subtitles.choose(title, hit, wanted, signal)).cues).toHaveLength(1);
  await expect(subtitles.choose(title, { ...hit, id: '8' }, wanted, signal)).rejects.toMatchObject({
    code: 'refused',
  });
});

it('says so when the account is still on the TV', async () => {
  const store = await SubtitleStore.open(`state-${count}`);
  const subtitles = create(() => Promise.resolve(store));
  await subtitles.start();
  vi.spyOn(store, 'saveSession').mockRejectedValue(new Error());
  await expect(subtitles.signOut()).rejects.toMatchObject({ code: 'storage' });
});

/** What SubDL answers, on top of the other provider. */
function withSubdl(isAccepted: () => boolean) {
  const others = globalThis.fetch;
  vi.stubGlobal('fetch', (address: string) => {
    if (!address.includes('subdl.com')) return others(address);
    asked.push(address);
    const refusal = { status: false, error: 'not_authorized' };
    if (!isAccepted())
      return Promise.resolve(new Response(JSON.stringify(refusal), { status: 403 }));
    if (address.startsWith('https://dl.')) return Promise.resolve(new Response(SRT));
    const subtitles = [{ url: '/subtitle/1.zip?api_key=user-key' }, { url: '/subtitle/2.zip' }];
    return Promise.resolve(new Response(JSON.stringify({ status: true, subtitles })));
  });
}

it('looks in both providers with a key of the user, and they take turns', async () => {
  let isAccepted = true;
  withSubdl(() => isAccepted);
  const subtitles = create();
  await subtitles.saveSubdlKey(' user-key ');
  expect(subtitles.getState().subdl).toEqual({ ending: '-key', isRejected: false });
  const hits = await subtitles.search(wanted, signal);
  expect(hits.map(({ provider, language }) => `${provider} ${language}`)).toEqual([
    'opensubtitles pt-BR',
    'subdl pt-BR',
    'subdl pt-BR',
    'opensubtitles en',
    'subdl en',
    'subdl en',
  ]);
  const chosen = hits[1] as Hit;
  await subtitles.choose(title, chosen, wanted, signal);
  expect([...subtitles.getState().saved]).toEqual(['subdl /subtitle/1.zip']);

  // The key is still there after the TV ends the app, and stops when it is refused.
  const later = create();
  await later.start();
  expect(later.getState().subdl?.ending).toBe('-key');
  isAccepted = false;
  expect(await later.search(wanted, signal)).toHaveLength(2);
  expect(later.getState().subdl?.isRejected).toBe(true);
  asked = [];
  await later.search(wanted, signal);
  expect(asked.filter((address) => address.includes('subdl'))).toEqual([]);
  const again = create();
  await again.start();
  expect(again.getState()).toMatchObject({ subdl: { isRejected: true }, provider: 'ready' });

  await again.removeSubdlKey();
  expect(again.getState().subdl).toBeNull();
  // What is on the TV needs no key.
  await again.choose(title, chosen, wanted, signal);
  await expect(again.choose(title, hits[2] as Hit, wanted, signal)).rejects.toMatchObject({
    code: 'credentials',
    provider: 'subdl',
  });
  const last = create();
  await last.start();
  expect(last.getState().subdl).toBeNull();
});

it('keeps the key from before when the new one is not accepted', async () => {
  let isAccepted = true;
  withSubdl(() => isAccepted);
  const subtitles = create();
  await subtitles.saveSubdlKey('user-key');
  isAccepted = false;
  await expect(subtitles.saveSubdlKey('other')).rejects.toMatchObject({
    code: 'credentials',
    provider: 'subdl',
  });
  expect(subtitles.getState().subdl).toEqual({ ending: '-key', isRejected: false });
});

it('works with SubDL alone, and says whose the problem is', async () => {
  withSubdl(() => true);
  const subtitles = new Subtitles({
    key: '',
    version: '1',
    openStore: () => SubtitleStore.open(`state-${count}`),
  });
  await subtitles.start();
  expect(subtitles.getState().provider).toBeNull();
  await expect(subtitles.search(wanted, signal)).rejects.toMatchObject({ code: 'refused' });
  await subtitles.saveSubdlKey('user-key');
  expect(subtitles.getState()).toMatchObject({ provider: 'ready', openSubtitles: null });
  vi.spyOn(SubDl.prototype, 'search').mockRejectedValue(new TypeError());
  await expect(subtitles.search(wanted, signal)).rejects.toMatchObject({
    code: 'unavailable',
    provider: 'subdl',
  });
  vi.restoreAllMocks();
});

it('says that the key is still on the TV when it cannot be erased', async () => {
  withSubdl(() => true);
  const subtitles = create();
  await subtitles.saveSubdlKey('user-key');
  vi.spyOn(SubtitleStore.prototype, 'saveSubdl').mockRejectedValue(new Error());
  await expect(subtitles.removeSubdlKey()).rejects.toMatchObject({ code: 'storage' });
  expect(subtitles.getState().subdl).not.toBeNull();
  vi.restoreAllMocks();
});
