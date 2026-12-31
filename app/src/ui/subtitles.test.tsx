import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createMockServer } from '../../../mock/server.mjs';
import { createMockSubtitles, SUBDL_KEY, type MockSubtitles } from '../../../mock/subtitles.mjs';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { listen, localWorker, xtreamProfile } from '../data/testing';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import type { OpenPairing, PairingEvent, PairingOptions } from '../platform/pairing';
import { stubMedia } from '../player/testing';
import { Lists } from '../state/lists';
import { Subtitles } from '../state/subtitles';
import { NO_SESSION } from '../subtitles/opensubtitles';
import { SubtitleStore } from '../subtitles/store';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything, type } from './testing';

const FIRST = 'Você trouxe a lanterna?';
const unavailable = en.subtitles.problems.unavailable.replace('{{provider}}', 'OpenSubtitles.com');
const SECOND = 'Não. Achei que já estivesse lá.';

let lists: Awaited<ReturnType<typeof listen>>;
let provider: Awaited<ReturnType<typeof listen>>;
let mock: MockSubtitles;
let painel: Profile;
let library: Library;
let count = 0;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  lists = await listen(createMockServer({ mediaDir: '/nowhere' }));
  provider = await listen(
    createServer((request, response) => {
      const address = decodeURIComponent(request.url?.slice(2) ?? '');
      void mock.handle(request, response, address);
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
      /\/\/[\w-]+\.(opensubtitles|subdl)\.com\//.test(address)
        ? `${provider.base}/?${encodeURIComponent(address)}`
        : address,
      init,
    ),
  );
});
afterEach(() => {
  cleanup();
  library.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const origin = { category: null, index: 0, generation: 1 };

/** Opens the app, or opens it again with what it saved. */
async function openApp(start: Route, key = 'test', openPairing?: OpenPairing) {
  library = await Library.open({
    name: `subtitles-lists-${count}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  await library.saveProfile(painel);
  if (!(await library.catalog('painel'))) await library.importCatalog(painel);
  const subtitles = new Subtitles({
    key,
    version: '1.0.0',
    openStore: () => SubtitleStore.open(`subtitles-${count}`),
  });
  await open(new Lists(() => Promise.resolve(library)), start, openPairing, subtitles);
  return subtitles;
}

async function watch(key?: string) {
  const other = await Library.open({
    name: `subtitles-lists-${count}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  await other.saveProfile(painel);
  if (!(await other.catalog('painel'))) await other.importCatalog(painel);
  const catalog = await other.catalog('painel');
  const [film] = (await catalog?.items('movies', null, 0, 1)) ?? [];
  catalog?.close();
  other.close();
  if (!film) throw new Error('empty list');
  const route = { list: 'painel', kind: 'movies', id: film.id, origin, episode: null } as const;
  const subtitles = await openApp({ screen: 'watch', ...route }, key);
  await screen.findByRole('button', { name: en.player.pause }, { timeout: 3000 });
  return { subtitles, film };
}

const paths = () => mock.calls.map(({ path }) => path.replace('/api/v1', ''));
const find = (name: string | RegExp) => screen.findByRole('radio', { name });
const caption = () => document.querySelector('.captions')?.textContent ?? null;
const openPanel = () => choose(button(en.player.subtitles));

it('searches when the panel opens, and downloads only what is chosen', async () => {
  const { film } = await watch();
  expect(mock.calls).toEqual([]);
  openPanel();
  await waitFor(() =>
    expect(screen.getAllByRole('radio', { name: /WEB-DL 1080p.*5,400/ })).toHaveLength(2),
  );
  screen.getByText(en.subtitles.credit);
  screen.getByText(en.subtitles.noAccount);
  // The preferred language comes first.
  const headings = screen.getAllByRole('heading', { level: 4 });
  expect(headings.map(({ textContent }) => textContent)).toEqual([
    en.subtitles.languages['pt-BR'],
    en.subtitles.languages.en,
  ]);
  expect(paths()).toEqual(['/subtitles', '/subtitles']);
  expect(mock.calls[0]?.query).toContain('tmdb_id=603');

  fireEvent.click(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(FIRST));
  screen.getByText(/still download 4 subtitles/);
  expect((await find(/HDTV/)).getAttribute('aria-checked')).toBe('true');
  expect((await find(/HDTV/)).textContent).toContain(en.subtitles.saved);
  expect(film.name).toBeTruthy();
});

it('comes back with the subtitle and its timing after the TV ends the app', async () => {
  await watch();
  openPanel();
  fireEvent.click(await find(/BluRay 1080p/));
  await waitFor(() => expect(caption()).toBe(FIRST));
  fireEvent.click(button(en.subtitles.earlier));
  fireEvent.click(button(en.subtitles.earlier));
  screen.getByText('Subtitle 1.0 s earlier');
  // Time for the last change to be saved.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  cleanup();
  library.close();
  const before = mock.calls.length;
  await watch();
  await waitFor(() => expect(caption()).toBe(FIRST));
  openPanel();
  screen.getByText('Subtitle 1.0 s earlier');
  await find(/BluRay 720p/);
  // It stays in the first place, whatever the search brings.
  expect(screen.getAllByRole('radio')[1]?.textContent).toMatch(/^BluRay 1080p.*Portuguese/);
  // Choosing another one and then this again takes nothing from the limit.
  fireEvent.click(await find(/BluRay 720p/));
  await waitFor(() => expect(caption()).toBe('Did you bring the flashlight?'));
  screen.getByText(en.subtitles.inSync);
  fireEvent.click(await find(/BluRay 1080p/));
  await waitFor(() => expect(caption()).toBe(FIRST));
  expect(
    paths()
      .slice(before)
      .filter((path) => path === '/download'),
  ).toHaveLength(1);
});

it('moves the text in time, and turns it off for good', async () => {
  await watch();
  openPanel();
  expect((button(en.subtitles.later) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(FIRST));
  press(KEY.back);
  press(KEY.forward);
  await waitFor(() => expect(caption()).toBe('- Coração, atenção!- Já vou, avô.'), {
    timeout: 3000,
  });
  openPanel();
  for (let step = 0; step < 8; step += 1) fireEvent.click(button(en.subtitles.later));
  await waitFor(() => expect(caption()).toBe(SECOND));
  fireEvent.click(button(en.subtitles.reset));
  screen.getByText(en.subtitles.inSync);
  fireEvent.click(button(en.subtitles.later));
  fireEvent.click(await find(en.subtitles.off));
  expect(caption()).toBeNull();
  screen.getByText(en.subtitles.noTrack);
  // Turned off by mistake: it comes back as it was, and without the network.
  mock.handle = () => Promise.reject(new Error());
  fireEvent.click(await find(/HDTV/));
  screen.getByText('Subtitle 0.5 s later');
});

it('says when there are no more for today, and keeps the ones it has', async () => {
  mock = createMockSubtitles({ free: 1 });
  await watch();
  openPanel();
  fireEvent.click(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(FIRST));
  screen.getByText(/today’s limit of OpenSubtitles.com. It resets at/);
  fireEvent.click(await find(/BluRay 1080p/));
  // Said where the user is looking, with what can be done about it.
  await waitFor(async () =>
    expect((await find(/BluRay 1080p/)).textContent).toMatch(/resets at.*see Settings, Subtitles/),
  );
  expect(caption()).toBe(FIRST);
  expect((await find(/HDTV/)).getAttribute('aria-checked')).toBe('true');
});

it('explains itself without a provider, and the film goes on', async () => {
  await watch('');
  openPanel();
  await screen.findByText(en.subtitles.noProvider);
  expect(screen.queryByText(en.subtitles.credit)).toBeNull();
  expect(mock.calls).toEqual([]);
  press(KEY.back);
  expect(focused()).toBe(button(en.player.subtitles));
});

it('says that the provider refused the app, without asking again', async () => {
  mock.handle = (_, response) => {
    mock.calls.push({ method: '', path: '', query: '' });
    response.writeHead(403).end('{}');
    return Promise.resolve();
  };
  await watch();
  openPanel();
  await screen.findByText(en.subtitles.problems.refused);
  expect(screen.queryByRole('button', { name: en.subtitles.again })).toBeNull();
  const asked = mock.calls.length;
  press(KEY.back);
  openPanel();
  await screen.findByText(en.subtitles.problems.refused);
  expect(mock.calls).toHaveLength(asked);
});

it('lets the user try the search again', async () => {
  const works = mock.handle;
  mock.handle = (_, response) => {
    response.writeHead(400).end('{}');
    return Promise.resolve();
  };
  await watch();
  openPanel();
  await screen.findByText(unavailable);
  mock.handle = works;
  const again = button(en.subtitles.again);
  again.focus();
  fireEvent.click(again);
  // It keeps the focus while it searches.
  expect(focused()).toBe(button(en.subtitles.searchingAgain));
  await find(/HDTV/);
  expect(focused().textContent).toContain('WEB-DL 1080p');
});

it('uses the subtitles that the video brings', async () => {
  const tracks = [
    { kind: 'subtitles', mode: 'disabled', language: 'por', label: '' },
    { kind: 'metadata', mode: 'disabled', language: '', label: '' },
    { kind: 'captions', mode: 'disabled', language: '', label: '' },
  ];
  vi.spyOn(HTMLMediaElement.prototype, 'textTracks', 'get').mockReturnValue(
    tracks as unknown as TextTrackList,
  );
  await watch();
  openPanel();
  fireEvent.click(await find(/Portuguese.*Comes with the video/));
  expect(tracks.map(({ mode }) => mode)).toEqual(['showing', 'disabled', 'disabled']);
  await screen.findByText(en.subtitles.ownSync);
  screen.getByText(en.subtitles.ownLook);
  expect((await find(/Portuguese.*Comes/)).getAttribute('aria-checked')).toBe('true');
  await find(/Subtitle 2/);
  fireEvent.click(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(FIRST));
  expect(tracks[0]?.mode).toBe('disabled');
});

it('changes how subtitles look and shows it at once', async () => {
  await watch();
  openPanel();
  fireEvent.click(await find(/HDTV/));
  await waitFor(() => expect(caption()).toBe(FIRST));
  for (const name of [en.subtitles.size, en.subtitles.color, en.subtitles.background]) {
    fireEvent.click(button(new RegExp(`^${name}`)));
  }
  expect(document.querySelector('.subtitle')?.className).toBe(
    'subtitle subtitle--large subtitle--yellow subtitle--solid',
  );
  expect(localStorage.getItem('sintonia:subtitles')).toBe(
    '{"language":"pt-BR","size":"large","color":"yellow","background":"solid"}',
  );
  const size = button(new RegExp(`^${en.subtitles.size}`));
  size.focus();
  press(KEY.left);
  press(KEY.left);
  press(KEY.left);
  expect(size.textContent).toContain(en.subtitles.sizes.small);
});

it('chooses the language and enters with an account in the settings', async () => {
  const subtitles = await openApp({ screen: 'settings' });
  choose(await screen.findByRole('button', { name: /^Subtitles/ }));
  screen.getByText(en.subtitles.preview);
  fireEvent.click(button(new RegExp(`^${en.subtitles.language}`)));
  expect(subtitles.getState().language).toBe('en');

  const enter = await screen.findByRole('button', { name: en.subtitles.signIn });
  fireEvent.click(enter);
  screen.getByText(en.subtitles.missingUsername);
  screen.getByText(en.subtitles.missingPassword);
  expect(focused().dataset['focusId']).toBe('username');
  type(en.profile.username, 'demo');
  type(en.profile.password, 'errada');
  fireEvent.click(enter);
  await screen.findByText(en.subtitles.wrongAccount);
  type(en.profile.password, 'demo');
  fireEvent.click(enter);
  // The provider takes one a second.
  await screen.findByText('Signed in as demo', undefined, { timeout: 3000 });
  expect(focused()).toBe(button(en.subtitles.signOut));
  screen.getByText(/still download 20 subtitles/);
  expect(document.body.textContent).not.toContain('mock-session');

  choose(button(en.subtitles.signOut));
  expect(focused()).toBe(button(en.common.cancel));
  press(KEY.back);
  expect(subtitles.getState().account).not.toBeNull();
  choose(button(en.subtitles.signOut));
  const dialog = screen.getByRole('dialog', { name: en.subtitles.signOutTitle });
  fireEvent.click(within(dialog).getByRole('button', { name: en.subtitles.signOut }));
  await screen.findByRole('button', { name: en.subtitles.signIn });
  expect(subtitles.getState().account).toBeNull();
  await waitFor(() => expect(paths()).toContain('/logout'));
});

it('shows the best ones of each language, and the others on request', async () => {
  await watch();
  openPanel();
  await find(/HDTV/);
  expect(screen.queryByRole('radio', { name: /HDCAM/ })).toBeNull();
  const more = button('Show 3 more');
  more.focus();
  fireEvent.click(more);
  await find(/HDCAM/);
  // Goes on from where the user was.
  expect(focused().textContent).toContain('WEBRip');
  expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
});

it('searches again by itself after a failure, when the panel opens again', async () => {
  const works = mock.handle;
  mock.handle = (_, response) => {
    response.writeHead(400).end('{}');
    return Promise.resolve();
  };
  await watch();
  openPanel();
  await screen.findByText(unavailable);
  mock.handle = works;
  press(KEY.back);
  openPanel();
  await find(/HDTV/);
});

it('goes both ways with the pointer on the arrows of a choice', async () => {
  const subtitles = await openApp({ screen: 'settings' });
  choose(await screen.findByRole('button', { name: /^Subtitles/ }));
  const arrows = button(new RegExp(`^${en.subtitles.size}`)).querySelectorAll('[data-step]');
  fireEvent.click(arrows[0] as Element);
  expect(subtitles.getState().look.size).toBe('small');
  // There is nothing more on that side.
  fireEvent.click(arrows[0] as Element);
  expect(subtitles.getState().look.size).toBe('small');
  fireEvent.click(arrows[1] as Element);
  expect(subtitles.getState().look.size).toBe('medium');
});

it('shows the password on request, and lets go of an account that was refused', async () => {
  const store = await SubtitleStore.open(`subtitles-${count}`);
  await store.saveSession({ ...NO_SESSION, username: 'demo', isRejected: true });
  const subtitles = await openApp({ screen: 'settings' });
  choose(await screen.findByRole('button', { name: /^Subtitles/ }));
  await screen.findByText(en.subtitles.wrongAccount);
  const field = screen.getByLabelText(new RegExp(`^${en.profile.password}`));
  expect(field.getAttribute('type')).toBe('password');
  fireEvent.click(button(en.profile.show.password));
  expect(field.getAttribute('type')).toBe('text');
  choose(button(en.subtitles.signOut));
  const dialog = screen.getByRole('dialog', { name: en.subtitles.signOutTitle });
  vi.spyOn(SubtitleStore.prototype, 'saveSession').mockRejectedValueOnce(new Error());
  fireEvent.click(within(dialog).getByRole('button', { name: en.subtitles.signOut }));
  await screen.findByText(en.subtitles.problems.storage);
  expect(subtitles.getState().account).not.toBeNull();
  choose(button(en.subtitles.signOut));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: en.subtitles.signOut }),
  );
  await waitFor(() => expect(subtitles.getState().account).toBeNull());
});

const settings = async (key?: string, openPairing?: OpenPairing) => {
  const subtitles = await openApp({ screen: 'settings' }, key, openPairing);
  choose(await screen.findByRole('button', { name: /^Subtitles/ }));
  await screen.findByRole('heading', { name: en.subtitles.subdl.title });
  return subtitles;
};

it('takes a key of SubDL with the remote, and lets go of it', async () => {
  const subtitles = await settings();
  const { subdl } = en.subtitles;
  const field = () => screen.getByLabelText(new RegExp(`^${subdl.field}`));
  choose(button(subdl.type));
  expect(focused().contains(field()) || focused() === field()).toBe(true);
  choose(button(en.common.save));
  screen.getByText(subdl.missing);
  type(subdl.field, 'not-the-key');
  expect(screen.queryByText(subdl.missing)).toBeNull();
  choose(button(en.common.save));
  await screen.findByText(subdl.wrong);
  expect(subtitles.getState().subdl).toBeNull();
  // What was typed stays, to be corrected.
  expect((field() as HTMLInputElement).value).toBe('not-the-key');
  press(KEY.back);
  screen.getByRole('dialog', { name: en.profile.leaveTitle });
  choose(button(en.profile.keepEditing));
  expect((field() as HTMLInputElement).value).toBe('not-the-key');
  type(subdl.field, SUBDL_KEY);
  choose(button(en.common.save));
  await screen.findByText(subdl.saved.replace('{{ending}}', SUBDL_KEY.slice(-4)));
  expect(document.body.textContent).not.toContain(SUBDL_KEY);
  await waitFor(() => expect(focused()).toBe(button(subdl.remove)));

  choose(button(subdl.remove));
  expect(focused()).toBe(button(en.common.cancel));
  const accept = () =>
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: subdl.remove }));
  vi.spyOn(SubtitleStore.prototype, 'saveSubdl').mockRejectedValueOnce(new Error());
  accept();
  await screen.findByText(en.subtitles.problems.storage);
  expect(subtitles.getState().subdl).not.toBeNull();
  choose(button(subdl.remove));
  accept();
  await waitFor(() => expect(subtitles.getState().subdl).toBeNull());
  await waitFor(() => expect(focused()).toBe(button(subdl.pair)));
});

it('takes a key of SubDL from the phone, and keeps it only after the user agrees', async () => {
  const { subdl } = en.subtitles;
  let tell: (...events: PairingEvent[]) => void = () => undefined;
  const asked: PairingOptions[] = [];
  const pairing = {
    accept: vi.fn(() => Promise.resolve(null)),
    reject: vi.fn(),
    renew: vi.fn(),
    close: vi.fn(),
  };
  const subtitles = await settings('test', (options, onEvent) => {
    asked.push(options);
    tell = (...events) => act(() => events.forEach(onEvent));
    return pairing;
  });
  choose(button(subdl.pair));
  await screen.findByRole('heading', { name: subdl.pairTitle });
  expect(asked[0]).toEqual({ language: 'en', asks: 'key' });
  tell(
    { type: 'pin', pin: '482915' },
    { type: 'ready', port: 8765, addresses: ['192.168.0.2'] },
    { type: 'paired' },
  );
  screen.getByText(subdl.connected);
  tell({ type: 'key', key: 'not-the-key' });
  expect(document.body.textContent).not.toContain('not-the-key');
  expect(subtitles.getState().subdl).toBeNull();
  choose(button(en.common.save));
  await screen.findByRole('dialog', { name: subdl.rejected });
  // The same one again would be refused again.
  expect(focused()).toBe(button(subdl.sendAnother));
  expect(screen.queryByRole('button', { name: en.common.save })).toBeNull();
  expect(pairing.accept).not.toHaveBeenCalled();
  press(KEY.back);
  expect(pairing.reject).toHaveBeenCalledOnce();
  screen.getByText(subdl.discarded);

  // Giving up in the middle of the check lets go of it at once.
  tell({ type: 'key', key: SUBDL_KEY });
  screen.getByRole('dialog', { name: subdl.received });
  choose(button(en.common.save));
  press(KEY.back);
  expect(pairing.reject).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(subtitles.getState().subdl).toBeNull();

  tell({ type: 'key', key: SUBDL_KEY });
  choose(button(en.common.save));
  // Pressed twice, it is still the same.
  choose(button(subdl.checking));
  await screen.findByText(subdl.saved.replace('{{ending}}', SUBDL_KEY.slice(-4)));
  expect(pairing.accept).toHaveBeenCalledOnce();
  expect(pairing.reject).toHaveBeenCalledTimes(2);
  expect(focused()).toBe(button(subdl.remove));
});

it('shows the subtitles of both providers, and whose they are', async () => {
  const store = await SubtitleStore.open(`subtitles-${count}`);
  await store.saveSubdl({ key: SUBDL_KEY, isRejected: false });
  await watch();
  openPanel();
  const [first] = await screen.findAllByRole('radio', { name: /SubDL\.1080p/ });
  screen.getByText(en.subtitles.creditBoth);
  expect(first?.textContent).toMatch(/SubDL$/);
  expect((await find(/HDTV/)).textContent).toMatch(/OpenSubtitles$/);
  fireEvent.click(first as HTMLElement);
  await waitFor(() => expect(caption()).toBe('SubDL'));
  // In a package.
  const [packed] = screen.getAllByRole('radio', { name: /SubDL em um pacote/ });
  fireEvent.click(packed as HTMLElement);
  await waitFor(() => expect(packed?.getAttribute('aria-checked')).toBe('true'));
  // It takes nothing from the limit of the other one.
  expect(paths().filter((path) => path === '/download')).toEqual([]);
});

it('works with SubDL alone', async () => {
  const store = await SubtitleStore.open(`subtitles-${count}`);
  await store.saveSubdl({ key: SUBDL_KEY, isRejected: false });
  await watch('');
  openPanel();
  await screen.findAllByRole('radio', { name: /SubDL\.1080p/ });
  screen.getByText(en.subtitles.creditSubdl);
  expect(screen.queryByText(en.subtitles.noAccount)).toBeNull();
});

it('goes on with the other provider when the key of SubDL is refused', async () => {
  const store = await SubtitleStore.open(`subtitles-${count}`);
  await store.saveSubdl({ key: 'old-key-1234', isRejected: false });
  await watch();
  openPanel();
  await find(/HDTV/);
  screen.getByText(en.subtitles.problems.key);
  screen.getByText(en.subtitles.credit);
});

it('says that there may be more when only one of the providers answers', async () => {
  const store = await SubtitleStore.open(`subtitles-${count}`);
  await store.saveSubdl({ key: SUBDL_KEY, isRejected: false });
  const works = mock.handle;
  mock.handle = (request, response, address) => {
    if (!address.includes('subdl.com')) return works(request, response, address);
    response.writeHead(400).end();
    return Promise.resolve();
  };
  await watch();
  openPanel();
  await find(/HDTV/);
  screen.getByText(en.subtitles.partial.replace('{{provider}}', 'SubDL'));
  // Even when nobody answers any more, what was here stays.
  mock.handle = (_, response) => {
    response.writeHead(400).end();
    return Promise.resolve();
  };
  choose(button(en.subtitles.again));
  screen.getByText(en.subtitles.searchingAgain);
  screen.getByRole('radio', { name: /HDTV/ });
  await screen.findByText(en.subtitles.again);
  screen.getByRole('radio', { name: /HDTV/ });
  mock.handle = works;
  choose(button(en.subtitles.again));
  await screen.findAllByRole('radio', { name: /SubDL\.1080p/ });
  expect(screen.queryByText(en.subtitles.partial.replace('{{provider}}', 'SubDL'))).toBeNull();
});

it('says when the TV could not save the key of SubDL', async () => {
  const { subdl } = en.subtitles;
  await settings();
  choose(button(subdl.type));
  type(subdl.field, SUBDL_KEY);
  vi.spyOn(SubtitleStore.prototype, 'saveSubdl').mockRejectedValueOnce(new Error());
  choose(button(en.common.save));
  await screen.findByText(subdl.unsaved.replace('{{ending}}', SUBDL_KEY.slice(-4)));
});

it('says which key of SubDL stopped working', async () => {
  const { subdl } = en.subtitles;
  const store = await SubtitleStore.open(`subtitles-${count}`);
  await store.saveSubdl({ key: 'old-key-1234', isRejected: true });
  await settings();
  screen.getByText(subdl.expired.replace('{{ending}}', '1234'));
  button(subdl.remove);
});
