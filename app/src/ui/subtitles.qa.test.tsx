import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createMockServer } from '../../../mock/server.mjs';
import { createMockSubtitles, type MockSubtitles } from '../../../mock/subtitles.mjs';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { listen, localWorker, xtreamProfile } from '../data/testing';
import type { TitleKind } from '../domain/marks';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import { stubMedia } from '../player/testing';
import { Lists } from '../state/lists';
import { Subtitles } from '../state/subtitles';
import { SubtitleStore } from '../subtitles/store';
import { button, choose, focused, open, press, showEverything } from './testing';

const PORTUGUESE = 'Você trouxe a lanterna?';
const ENGLISH = 'Did you bring the flashlight?';

let lists: Awaited<ReturnType<typeof listen>>;
let provider: Awaited<ReturnType<typeof listen>>;
let mock: MockSubtitles;
let painel: Profile;
let library: Library | undefined;
let count = 0;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  lists = await listen(createMockServer({ mediaDir: '/nowhere' }));
  provider = await listen(
    createServer((request, response) => {
      const address = decodeURIComponent(request.url?.slice(2) ?? '');
      // The app may give up in the middle.
      mock.handle(request, response, address).catch(() => response.destroy());
    }),
  );
  painel = xtreamProfile(`${lists.base}/panel/40-300-60`, { id: 'painel', name: 'Painel' });
});
afterAll(() => {
  lists.close();
  provider.close();
});

beforeEach(() => {
  showEverything();
  localStorage.clear();
  writeSetting('language', 'en');
  mock = createMockSubtitles();
  count += 1;
  stubMedia(() => ({ picture: 50, duration: 6000 }));
  vi.stubGlobal('fetch', (address: string, init?: RequestInit) =>
    realFetch(
      address.includes('opensubtitles.com')
        ? `${provider.base}/?${encodeURIComponent(address)}`
        : address,
      init,
    ),
  );
});
afterEach(() => {
  cleanup();
  library?.close();
  library = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const createSubtitles = () =>
  new Subtitles({
    key: 'test',
    version: '1.0.0',
    openStore: () => SubtitleStore.open(`subtitles-qa-${count}`),
  });

interface What {
  kind?: TitleKind;
  /** The place of the film, or of the episode in the first series. */
  index?: number;
  subtitles?: Subtitles;
}

/** Opens the app in a film or episode, or opens it again with what it saved. */
async function watch({ kind = 'movies', index = 0, subtitles = createSubtitles() }: What = {}) {
  library = await Library.open({
    name: `subtitles-qa-lists-${count}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  const opened = library;
  await opened.saveProfile(painel);
  if (!(await opened.catalog('painel'))) await opened.importCatalog(painel);
  const catalog = await opened.catalog('painel');
  const place = kind === 'movies' ? index : 0;
  const [item] = (await catalog?.items(kind, null, place, 1)) ?? [];
  catalog?.close();
  if (!item) throw new Error('empty list');
  const episode =
    kind === 'series'
      ? ((await opened.seriesDetails(painel, item.id)).episodes[index]?.id ?? null)
      : null;
  const origin = { category: null, index: place, generation: 1 };
  await open(
    new Lists(() => Promise.resolve(opened)),
    { screen: 'watch', list: 'painel', kind, id: item.id, origin, episode },
    undefined,
    subtitles,
  );
  await screen.findByRole('button', { name: en.player.pause }, { timeout: 3000 });
}

/** The TV ends the app. */
async function end() {
  await pause(50);
  cleanup();
  library?.close();
}

const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const find = (name: string | RegExp) => screen.findByRole('radio', { name });
const isChecked = async (name: string | RegExp) =>
  (await find(name)).getAttribute('aria-checked') === 'true';
const caption = () => document.querySelector('.captions')?.textContent ?? null;
const openPanel = () => choose(button(en.player.subtitles));
const downloads = () => mock.calls.filter(({ path }) => path.endsWith('/v1/download')).length;

/** Holds the files until the returned function is called. */
function holdDownloads(): () => void {
  const works = mock.handle;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  mock.handle = async (request, response, address) => {
    if (new URL(address).pathname.startsWith('/download/')) await gate;
    return works(request, response, address);
  };
  return release;
}

function bringTracks(mode: 'showing' | 'disabled') {
  const tracks = [{ kind: 'subtitles', mode, language: 'por', label: '' }];
  vi.spyOn(HTMLMediaElement.prototype, 'textTracks', 'get').mockReturnValue(
    tracks as unknown as TextTrackList,
  );
  return tracks;
}

it('takes only one from the limit when OK is pressed twice', async () => {
  await watch();
  const release = holdDownloads();
  openPanel();
  choose(await find(/HDTV/));
  await screen.findByText(en.subtitles.downloading);
  await waitFor(() => expect(downloads()).toBe(1));
  choose(await find(/HDTV/));
  await pause(100);
  release();
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
  expect(downloads()).toBe(1);
});

it('shows the last one of two that were chosen in a row', async () => {
  await watch();
  const release = holdDownloads();
  openPanel();
  choose(await find(/HDTV/));
  await waitFor(() => expect(downloads()).toBe(1));
  choose(await find(/BluRay 720p/));
  release();
  await waitFor(() => expect(caption()).toBe(ENGLISH));
  await pause(200);
  expect(caption()).toBe(ENGLISH);
  expect(await isChecked(/BluRay 720p/)).toBe(true);
  expect(await isChecked(/HDTV/)).toBe(false);
});

it('says that the provider refused the app in the next film too', async () => {
  mock.handle = (_, response) => {
    response.writeHead(403).end('{}');
    return Promise.resolve();
  };
  const subtitles = createSubtitles();
  await watch({ subtitles });
  openPanel();
  await screen.findByText(en.subtitles.problems.refused);
  await end();
  // The same copy of the app, in another film.
  await watch({ index: 1, subtitles });
  openPanel();
  await screen.findByText(en.subtitles.problems.refused);
  expect(screen.queryByText(en.subtitles.searching)).toBeNull();
});

it('applies the subtitle even with the panel closed', async () => {
  await watch();
  const release = holdDownloads();
  openPanel();
  choose(await find(/HDTV/));
  await waitFor(() => expect(downloads()).toBe(1));
  press(KEY.back);
  expect(focused()).toBe(button(en.player.subtitles));
  release();
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
});

it('leaves the film in the middle of a download without a trace', async () => {
  await watch();
  const release = holdDownloads();
  openPanel();
  choose(await find(/HDTV/));
  await waitFor(() => expect(downloads()).toBe(1));
  await end();
  release();
  await pause(100);
  await watch();
  await pause(300);
  expect(caption()).toBeNull();
});

it('keeps the subtitle of the video when the one that was chosen does not come', async () => {
  mock = createMockSubtitles({ free: 0 });
  const [track] = bringTracks('showing');
  await watch();
  openPanel();
  expect(await isChecked(/Portuguese.*Comes with the video/)).toBe(true);
  choose(await find(/HDTV/));
  await waitFor(async () => expect((await find(/HDTV/)).textContent).toMatch(/today’s limit/));
  expect(caption()).toBeNull();
  // Without it, the user is left with none.
  expect(track?.mode).toBe('showing');
});

it('does not show two subtitles when the one of another day comes back', async () => {
  await watch();
  openPanel();
  choose(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
  await end();
  // The TV starts with the subtitle that the file marks as the usual one.
  const [track] = bringTracks('showing');
  await watch();
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
  await pause(500);
  expect(track?.mode).toBe('disabled');
});

it('shows the same words when the app comes back to a paused film', async () => {
  const hide = (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
  };
  await watch();
  openPanel();
  choose(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
  press(KEY.back);
  press(KEY.forward);
  await waitFor(() => expect(caption()).toContain('Coração'), { timeout: 3000 });
  await pause(700);
  press(KEY.pause);
  await pause(300);
  expect(caption()).toContain('Coração');
  try {
    hide(true);
    await pause(100);
  } finally {
    hide(false);
  }
  await pause(500);
  expect(caption()).toContain('Coração');
});

it('keeps every step of a fast adjustment', async () => {
  await watch();
  openPanel();
  choose(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
  const later = button(en.subtitles.later);
  for (let step = 0; step < 41; step += 1) fireEvent.click(later);
  fireEvent.click(button(en.subtitles.earlier));
  screen.getByText('Subtitle 20.0 s later');
  await end();
  await watch();
  openPanel();
  await screen.findByText('Subtitle 20.0 s later');
});

it('does not take the subtitle of one episode to the next', async () => {
  await watch({ kind: 'series', index: 0 });
  openPanel();
  choose(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
  await end();
  await watch({ kind: 'series', index: 1 });
  await pause(300);
  expect(caption()).toBeNull();
  await end();
  await watch({ kind: 'series', index: 0 });
  await waitFor(() => expect(caption()).toBe(PORTUGUESE));
});

it('keeps the focus in the panel while it tries the search again', async () => {
  const works = mock.handle;
  mock.handle = (_, response) => {
    response.writeHead(400).end('{}');
    return Promise.resolve();
  };
  await watch();
  openPanel();
  await screen.findByText(
    en.subtitles.problems.unavailable.replace('{{provider}}', 'OpenSubtitles.com'),
  );
  mock.handle = works;
  choose(button(en.subtitles.again));
  await find(/HDTV/);
  const panel = screen.getByRole('dialog', { name: en.player.subtitles });
  expect(panel.contains(focused())).toBe(true);
});
