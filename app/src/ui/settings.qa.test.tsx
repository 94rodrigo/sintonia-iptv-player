import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { version } from '../../package.json';
import { createMockSubtitles, type MockSubtitles } from '../../../mock/subtitles.mjs';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { listen, localWorker, m3uProfile } from '../data/testing';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import { Lists } from '../state/lists';
import { Subtitles } from '../state/subtitles';
import { SubtitleStore } from '../subtitles/store';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything, type } from './testing';

const sala = m3uProfile('https://tv.example.com/list.m3u', { id: 'sala', name: 'Sala' });
const REVIEW = 'sintonia:review';

let provider: Awaited<ReturnType<typeof listen>>;
let mock: MockSubtitles;
/** The provider answers the account only after this. */
let gate: Promise<void>;
let library: Library;
let count = 0;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  provider = await listen(
    createServer((request, response) => {
      const address = decodeURIComponent(request.url?.slice(2) ?? '');
      void (address.endsWith('/login') ? gate : Promise.resolve())
        .then(() => mock.handle(request, response, address))
        .catch(() => response.destroy());
    }),
  );
});
afterAll(() => provider.close());

beforeEach(() => {
  showEverything();
  localStorage.clear();
  writeSetting('language', 'en');
  mock = createMockSubtitles();
  gate = Promise.resolve();
  count += 1;
  vi.stubGlobal('fetch', (address: string, init?: RequestInit) =>
    address.includes('opensubtitles.com')
      ? realFetch(`${provider.base}/?${encodeURIComponent(address)}`, init)
      : Promise.reject(new TypeError('Failed to fetch')),
  );
});
afterEach(() => {
  cleanup();
  library.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openApp(start?: Route) {
  library = await Library.open({
    name: `settings-qa-${count}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  await library.saveProfile(sala);
  const subtitles = new Subtitles({
    key: 'test',
    version: '1.0.0',
    openStore: () => SubtitleStore.open(`settings-qa-subtitles-${count}`),
  });
  const lists = new Lists(() => Promise.resolve(library));
  await open(lists, start, undefined, subtitles);
  await waitFor(() => expect(lists.getState().status).toBe('ready'));
}

const gallery = () => screen.queryByRole('button', { name: new RegExp(en.settings.gallery) });

it('tells `npm run tv:measure` when the first screen can be used', async () => {
  performance.clearMarks();
  await openApp();
  expect(performance.getEntriesByName('sintonia:ready').length).toBeGreaterThan(0);
});

describe('the gallery of messages', () => {
  it.each(['0', '', 'true', '11', ' 1', 'null'])('stays out with "%s" saved', async (value) => {
    localStorage.setItem(REVIEW, value);
    await openApp({ screen: 'settings' });
    screen.getByText(en.settings.aboutDetail.replace('{{version}}', version));
    expect(gallery()).toBeNull();
    expect(screen.queryByText(en.settings.review)).toBeNull();
  });

  it('stays out, and Settings opens, when the storage of the TV refuses to be read', async () => {
    localStorage.setItem(REVIEW, '1');
    const read = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, name) {
      if (name === REVIEW) throw new DOMException('denied', 'SecurityError');
      return read.call(this, name);
    });
    await openApp({ screen: 'settings' });
    screen.getByText(en.settings.aboutDetail.replace('{{version}}', version));
    expect(gallery()).toBeNull();
  });

  it('comes back to its own item with Back, for who tests the app', async () => {
    localStorage.setItem(REVIEW, '1');
    await openApp({ screen: 'settings' });
    const item = gallery();
    expect(item).not.toBeNull();
    if (item) choose(item);
    expect(gallery()).toBeNull();
    press(KEY.back);
    await waitFor(() => expect(focused()).toBe(gallery()));
  });

  it('leaves the focus in a visible item when it is gone at the next visit', async () => {
    localStorage.setItem(REVIEW, '1');
    await openApp({ screen: 'settings' });
    const item = gallery();
    if (item) choose(item);
    localStorage.removeItem(REVIEW);
    press(KEY.back);
    await waitFor(() => expect(gallery()).toBeNull());
    await waitFor(() => expect(focused()).not.toBe(document.body));
  });
});

/** jsdom has no layout. Where each part of the subtitle settings begins, without scrolling. */
const AREA = 150;
const PLACES = { account: 900, subdl: 1700 };

function layOut() {
  const area = () => document.querySelector<HTMLElement>('.sheet__list--form');
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const list = area();
    if (!list || !list.contains(this) || this === list) return new DOMRect(0, AREA, 1000, 800);
    const [account, subdl] = list.querySelectorAll('.account');
    const start = account?.contains(this)
      ? PLACES.account
      : subdl?.contains(this)
        ? PLACES.subdl
        : 0;
    // What is inside a section is further down than its heading.
    const inside = this === account || this === subdl ? 0 : 300;
    return new DOMRect(0, AREA + start + inside - list.scrollTop, 400, 60);
  });
  return () => area()?.scrollTop;
}

describe('entering with an account', () => {
  const start = async () => {
    await openApp({ screen: 'subtitles' });
    await screen.findByRole('button', { name: en.subtitles.signIn });
    const scroll = layOut();
    type(en.profile.username, 'demo');
    type(en.profile.password, 'demo');
    return scroll;
  };
  const isIn = () => screen.findByText('Signed in as demo', undefined, { timeout: 4000 });

  it('shows the section from its heading, and keeps the focus in it', async () => {
    const scroll = await start();
    choose(button(en.subtitles.signIn));
    await isIn();
    expect(focused()).toBe(button(en.subtitles.signOut));
    expect(scroll()).toBe(PLACES.account);
  });

  it('does the same after signing out', async () => {
    const scroll = await start();
    choose(button(en.subtitles.signIn));
    await isIn();
    choose(button(en.subtitles.signOut));
    const [, confirm] = screen.getAllByRole('button', { name: en.subtitles.signOut });
    if (confirm) fireEvent.click(confirm);
    await screen.findByRole('button', { name: en.subtitles.signIn });
    await waitFor(() => expect(focused()).toBe(button(en.subtitles.signIn)));
    expect(scroll()).toBe(PLACES.account);
  });

  it('does not move the screen of who went on to another section meanwhile', async () => {
    let answer: () => void = () => undefined;
    gate = new Promise((resolve) => (answer = resolve));
    const scroll = await start();
    choose(button(en.subtitles.signIn));
    choose(button(en.subtitles.subdl.type));
    const field = screen.getByLabelText(new RegExp(`^${en.subtitles.subdl.field}`));
    await waitFor(() => expect(focused().dataset['focusId']).toBe('subdl-key'));
    // OK on the field opens the keyboard, and the field goes to the top.
    field.focus();
    const before = scroll();
    answer();
    await isIn();
    expect(screen.getByLabelText(new RegExp(`^${en.subtitles.subdl.field}`))).toBe(field);
    expect(focused()).toBe(field);
    expect(scroll()).toBe(before);
  });
});
