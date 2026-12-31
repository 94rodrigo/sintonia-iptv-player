import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockServer } from '../../../mock/server.mjs';
import { createMockSubtitles, SUBDL_KEY, type MockSubtitles } from '../../../mock/subtitles.mjs';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { listen, localWorker, xtreamProfile } from '../data/testing';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import type { OpenPairing, PairingEvent } from '../platform/pairing';
import { stubMedia } from '../player/testing';
import { Lists } from '../state/lists';
import { Subtitles } from '../state/subtitles';
import { SubtitleStore } from '../subtitles/store';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything, type } from './testing';

const { subdl } = en.subtitles;
const SAVED = subdl.saved.replace('{{ending}}', SUBDL_KEY.slice(-4));

let lists: Awaited<ReturnType<typeof listen>>;
let provider: Awaited<ReturnType<typeof listen>>;
let mock: MockSubtitles;
let painel: Profile;
let library: Library | undefined;
let count = 0;
/** While it is there, SubDL takes this long to answer about a key. */
let gate: Promise<void> | null;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  lists = await listen(createMockServer({ mediaDir: '/nowhere' }));
  provider = await listen(
    createServer((request, response) => {
      void mock.handle(request, response, decodeURIComponent(request.url?.slice(2) ?? ''));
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
  gate = null;
  count += 1;
  stubMedia(() => ({ picture: 50, duration: 6000 }));
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    if (!/\/\/[\w-]+\.(opensubtitles|subdl)\.com\//.test(address)) return realFetch(address, init);
    if (address.includes('/api/v1/me?')) await gate;
    return realFetch(`${provider.base}/?${encodeURIComponent(address)}`, init);
  });
});
afterEach(() => {
  cleanup();
  library?.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Holds the answer about a key until the test lets it go. */
function hold() {
  let go: () => void = () => undefined;
  gate = new Promise((resolve) => {
    go = resolve;
  });
  return () => go();
}

const openLibrary = async () => {
  const opened = await Library.open({
    name: `subdl-lists-${count}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  await opened.saveProfile(painel);
  if (!(await opened.catalog('painel'))) await opened.importCatalog(painel);
  return opened;
};

async function openApp(start: Route, key = 'test', openPairing?: OpenPairing) {
  const ready = await openLibrary();
  library = ready;
  const subtitles = new Subtitles({
    key,
    version: '1.0.0',
    openStore: () => SubtitleStore.open(`subdl-${count}`),
  });
  await open(new Lists(() => Promise.resolve(ready)), start, openPairing, subtitles);
  return subtitles;
}

const keep = async (key: string, isRejected = false) =>
  (await SubtitleStore.open(`subdl-${count}`)).saveSubdl({ key, isRejected });

async function watch(key?: string) {
  const other = await openLibrary();
  const catalog = await other.catalog('painel');
  const [film] = (await catalog?.items('movies', null, 0, 1)) ?? [];
  catalog?.close();
  other.close();
  if (!film) throw new Error('empty list');
  const origin = { category: null, index: 0, generation: 1 };
  const route = { list: 'painel', kind: 'movies', id: film.id, origin, episode: null } as const;
  const subtitles = await openApp({ screen: 'watch', ...route }, key);
  await screen.findByRole('button', { name: en.player.pause }, { timeout: 3000 });
  return subtitles;
}

/** The service, as far as the screen sees it. */
class FakePairing {
  accept = vi.fn(() => Promise.resolve<string | null>(null));
  reject = vi.fn();
  renew = vi.fn();
  close = vi.fn();
  constructor(private readonly onEvent: (event: PairingEvent) => void) {}
  tell(...events: PairingEvent[]) {
    act(() => events.forEach(this.onEvent));
  }
  /** A phone that got the PIN right and sends this. */
  receive(key: string) {
    this.tell(
      { type: 'pin', pin: '482915' },
      { type: 'ready', port: 8765, addresses: ['192.168.0.2'] },
      { type: 'paired' },
      { type: 'key', key },
    );
  }
}
let opened: FakePairing[];
const service = () => opened[opened.length - 1] as FakePairing;

async function settings() {
  opened = [];
  const subtitles = await openApp({ screen: 'settings' }, 'test', (_, onEvent) => {
    const pairing = new FakePairing(onEvent);
    opened.push(pairing);
    return pairing;
  });
  choose(await screen.findByRole('button', { name: /^Subtitles/ }));
  await screen.findByRole('heading', { name: subdl.title });
  return subtitles;
}
/** The field only comes when the user asks for it. */
async function typing() {
  const subtitles = await settings();
  choose(button(subdl.type));
  return subtitles;
}
async function pairKey() {
  const subtitles = await settings();
  choose(button(subdl.pair));
  await screen.findByRole('heading', { name: subdl.pairTitle });
  return subtitles;
}
const setHidden = (isHidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(isHidden);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};
const question = () => screen.queryByRole('dialog', { name: subdl.received });
const checks = () => mock.calls.filter(({ path }) => path === '/api/v1/me').length;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));

describe('SubDL alone, with a key that is no longer accepted', () => {
  it('says so when the search finds it out', async () => {
    await keep('old-key-1234');
    await watch('');
    choose(button(en.player.subtitles));
    await screen.findByText(en.subtitles.problems.key);
  });

  it('says so when it was already known', async () => {
    await keep('old-key-1234', true);
    await watch('');
    choose(button(en.player.subtitles));
    await screen.findByText(en.subtitles.problems.key);
  });
});

it('says whose the subtitle in use is after the key is gone', async () => {
  await keep(SUBDL_KEY);
  await watch();
  choose(button(en.player.subtitles));
  const [first] = await screen.findAllByRole('radio', { name: /SubDL\.1080p/ });
  fireEvent.click(first as HTMLElement);
  await waitFor(() => expect(first?.getAttribute('aria-checked')).toBe('true'));
  await settle();
  cleanup();
  library?.close();
  const store = await SubtitleStore.open(`subdl-${count}`);
  await store.saveSubdl(null);

  await watch();
  await waitFor(() => expect(document.querySelector('.captions')?.textContent).toBe('SubDL'));
  choose(button(en.player.subtitles));
  const own = await screen.findByRole('radio', { name: /SubDL\.1080p/ });
  // The name of the version has it by chance, so only the remarks count.
  const credit = screen.queryByText(en.subtitles.creditBoth);
  const remarks = [...own.querySelectorAll('span')].map(({ textContent }) => textContent);
  expect(credit !== null || remarks.includes('SubDL')).toBe(true);
});

describe('a key typed on the TV', () => {
  it.each(['', '   ', 'short', 'two words here'])('is not sent when it is "%s"', async (key) => {
    await typing();
    type(subdl.field, key);
    choose(button(en.common.save));
    screen.getByText(subdl.missing);
    await settle();
    expect(checks()).toBe(0);
  });

  it('is checked once, however many times OK is pressed', async () => {
    await typing();
    const go = hold();
    type(subdl.field, SUBDL_KEY);
    choose(button(en.common.save));
    choose(button(subdl.checking));
    choose(button(subdl.checking));
    go();
    await screen.findByText(SAVED);
    expect(checks()).toBe(1);
  });

  it('does not take the focus from where the user went meanwhile', async () => {
    await typing();
    const go = hold();
    type(subdl.field, SUBDL_KEY);
    choose(button(en.common.save));
    const language = button(new RegExp(`^${en.subtitles.language}`));
    act(() => language.focus());
    go();
    await screen.findByText(SAVED);
    await settle();
    expect(focused()).toBe(language);
  });

  it('closes the question about leaving when the key is saved meanwhile', async () => {
    await typing();
    const go = hold();
    type(subdl.field, SUBDL_KEY);
    choose(button(en.common.save));
    press(KEY.back);
    screen.getByRole('dialog', { name: en.profile.leaveTitle });
    go();
    await screen.findByText(SAVED);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(focused()).toBe(button(subdl.remove));
  });

  it('may be tried again after SubDL does not answer', async () => {
    const works = mock.handle;
    mock.handle = (_, response) => {
      response.writeHead(400).end('<html>');
      return Promise.resolve();
    };
    await typing();
    type(subdl.field, SUBDL_KEY);
    choose(button(en.common.save));
    await screen.findByText(en.subtitles.problems.unavailable.replace('{{provider}}', 'SubDL'));
    mock.handle = works;
    choose(button(en.common.save));
    await screen.findByText(SAVED);
  });
});

describe('a key from the phone', () => {
  it('does not tell the phone that another key was saved', async () => {
    const subtitles = await pairKey();
    service().receive(SUBDL_KEY);
    const go = hold();
    choose(button(en.common.save));
    // The service falls during the check, and the user opens the page again.
    service().tell({ type: 'closed', reason: 'failed' });
    choose(button(en.common.retry));
    service().receive('another-key-5678');
    go();
    await waitFor(() => expect(subtitles.getState().subdl).not.toBeNull());
    await settle();
    // Only the first was saved, and the phone that sent the second hears "done".
    expect(service().accept).not.toHaveBeenCalled();
  });

  it('is saved when the service falls during the check, without leaving two screens', async () => {
    const subtitles = await pairKey();
    service().receive(SUBDL_KEY);
    const go = hold();
    choose(button(en.common.save));
    service().tell({ type: 'closed', reason: 'failed' });
    expect(question()).toBeNull();
    choose(button(en.common.cancel));
    await screen.findByRole('heading', { name: subdl.title });
    go();
    await waitFor(() => expect(subtitles.getState().subdl).not.toBeNull());
    await settle();
    screen.getByRole('heading', { name: subdl.title });
    screen.getByText(SAVED);
  });

  it('closes the page while the app is hidden, and the check goes on', async () => {
    const subtitles = await pairKey();
    service().receive(SUBDL_KEY);
    const go = hold();
    choose(button(en.common.save));
    const before = service();
    setHidden(true);
    expect(before.close).toHaveBeenCalled();
    go();
    await waitFor(() => expect(subtitles.getState().subdl).not.toBeNull());
    setHidden(false);
    await screen.findByText(SAVED);
    expect(document.body.contains(focused())).toBe(true);
    expect(focused()).not.toBe(document.body);
  });

  it('waits for the same key again after SubDL does not answer', async () => {
    const works = mock.handle;
    mock.handle = (_, response) => {
      response.writeHead(400).end();
      return Promise.resolve();
    };
    await pairKey();
    service().receive(SUBDL_KEY);
    choose(button(en.common.save));
    await screen.findByText(en.subtitles.problems.unavailable.replace('{{provider}}', 'SubDL'));
    expect(service().accept).not.toHaveBeenCalled();
    mock.handle = works;
    choose(within(question() as HTMLElement).getByRole('button', { name: en.common.save }));
    await screen.findByText(SAVED);
    expect(service().accept).toHaveBeenCalledOnce();
  });

  it('is asked about even with the question about another device open', async () => {
    await pairKey();
    service().tell(
      { type: 'pin', pin: '482915' },
      { type: 'ready', port: 8765, addresses: ['192.168.0.2'] },
      { type: 'paired' },
    );
    choose(button(en.pair.another));
    screen.getByRole('dialog', { name: en.pair.anotherTitle });
    service().tell({ type: 'key', key: SUBDL_KEY });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(focused()).toBe(button(en.common.save));
    press(KEY.back);
    expect(service().reject).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(focused()).not.toBe(document.body);
    expect(checks()).toBe(0);
  });
});
