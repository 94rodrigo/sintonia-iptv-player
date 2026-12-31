import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { readSetting, writeSetting } from '../data/settings';
import { localWorker, m3uProfile, xtreamProfile } from '../data/testing';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import ptBR from '../i18n/pt-BR.json';
import { KEY } from '../platform/keys';
import { Lists } from '../state/lists';
import type { Route } from './navigation';
import { button, choose, field, focused, open, press, showEverything, type } from './testing';

const LIST = 'https://tv.example.com/list.m3u';
const SERVER = 'https://tv.example.com';

/** What the network answers, by the start of the address. */
let answers: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let databases = 0;
let library: Library;

const entry = (name: string, group: string, path: string) =>
  `#EXTINF:-1 tvg-logo="https://img.example.com/${path}.png" group-title="${group}",${name}\nhttp://tv.example.com/${path}\n`;
const m3u = (channels: number, films = 2) =>
  '#EXTM3U\n' +
  Array.from({ length: channels }, (_, index) =>
    entry(`Canal ${index + 1}`, index < 3 ? 'Notícias' : 'Esportes', `live/${index}.ts`),
  ).join('') +
  Array.from({ length: films }, (_, index) =>
    entry(`Filme ${index + 1}`, 'Drama', `movie/${index}.mp4`),
  ).join('');

const json = (value: unknown) => new Response(JSON.stringify(value));
const never = () => new Promise<Response>(() => undefined);

beforeEach(() => {
  showEverything();
  localStorage.clear();
  writeSetting('language', 'en');
  answers = { [LIST]: () => new Response(m3u(10)) };
  asked = [];
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    const match = Object.keys(answers).find((start) => address.startsWith(start));
    const answer = match === undefined ? undefined : answers[match];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('Failed to fetch'));
  });
});

afterEach(() => {
  cleanup();
  library?.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete window.webOSSystem;
});

interface Setup {
  profiles?: Profile[];
  /** Lists that were already downloaded. */
  downloaded?: Profile[];
  start?: Route;
  /** Storage of a previous opening, to see what the app finds in it. */
  storage?: string;
}

async function openApp({ profiles = [], downloaded = [], start, storage }: Setup = {}) {
  databases += 1;
  const name = storage ?? `app-${databases}`;
  library = await Library.open({
    name,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  for (const profile of [...downloaded, ...profiles]) await library.saveProfile(profile);
  for (const profile of downloaded) await library.importCatalog(profile);
  asked = [];
  const lists = new Lists(() => Promise.resolve(library));
  await open(lists, start);
  await waitFor(() => expect(lists.getState().status).toBe('ready'));
  return { lists, name };
}

/** As if the TV ended the app: nothing in the screen gets to say goodbye. */
function closeByTv() {
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  cleanup();
  library.close();
}

const sala = m3uProfile(LIST, { id: 'sala', name: 'Sala' });
const viagem = xtreamProfile(SERVER, { id: 'viagem', name: 'Viagem' });

it('asks for the language first, on the one of the TV', async () => {
  localStorage.clear();
  await openApp();
  expect(focused()).toBe(screen.getByRole('radio', { name: en.language.en }));
  fireEvent.click(screen.getByRole('radio', { name: ptBR.language['pt-BR'] }));
  await screen.findByText(ptBR.method.title);
  expect(focused().textContent).toContain(ptBR.method.pair);
  expect(document.documentElement.lang).toBe('pt-BR');
  expect(readSetting('language')).toBe('pt-BR');
});

it('hands Back over to the system once at the first screen', async () => {
  const platformBack = vi.fn();
  window.webOSSystem = { platformBack };
  await openApp({ downloaded: [sala] });
  press(KEY.back);
  press(KEY.back, { repeat: true });
  expect(platformBack).toHaveBeenCalledOnce();
});

it('goes from the first list typed to its channels', async () => {
  const { lists } = await openApp();
  choose(button(new RegExp(en.method.tv)));
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.name, ' Praia ');
  type(en.profile.listAddress, LIST);
  choose(button(en.common.save));
  await screen.findByText(en.importing.done);
  screen.getByText('10 channels');
  screen.getByText('2 movies');
  expect(focused()).toBe(button(en.importing.start));
  const [saved] = lists.getState().profiles;
  expect(saved).toMatchObject({ name: 'Praia', type: 'm3u', address: LIST });
  expect(saved?.id).not.toContain('example');
  fireEvent.click(focused());
  await screen.findByText(en.home.firstTitle);
  // The series are not offered: there are none.
  expect(screen.queryByRole('button', { name: en.home.openSeries })).toBeNull();
  choose(button(en.home.openGuide));
  await screen.findAllByText('Canal 1');
  expect(focused()).toBe(screen.getByRole('listbox', { name: en.live.channels }));
});

it('chooses a category and comes back to the same channel', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.down);
  press(KEY.down);
  await screen.findAllByText('Canal 4');
  expect(screen.queryByText('Canal 1')).toBeNull();
  screen.getByRole('listbox', { name: en.live.channels }).focus();
  press(KEY.down);
  await screen.findByRole('heading', { name: 'Canal 5' });
  press(KEY.ok);
  screen.getByRole('group', { name: en.player.dial });
  press(KEY.back);
  await screen.findByRole('heading', { name: 'Canal 5' });
  expect(focused()).toBe(screen.getByRole('listbox', { name: en.live.channels }));
});

it('keeps an arrow that comes at the moment when the channels appear', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  // Right after the screen is drawn, and before its effects.
  const watcher = new MutationObserver(() => {
    if (screen.queryByText('Canal 1') || !screen.queryAllByText('Canal 4').length) return;
    watcher.disconnect();
    const channels = screen.getByRole('listbox', { name: en.live.channels });
    channels.dispatchEvent(new KeyboardEvent('keydown', { keyCode: KEY.down, bubbles: true }));
  });
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
  press(KEY.down);
  press(KEY.down);
  await screen.findByRole('heading', { name: 'Canal 5' });
  watcher.disconnect();
});

it('shows films, and says when there are no series', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'movies' } });
  await screen.findByText('Filme 2');
  press(KEY.ok);
  screen.getByRole('heading', { name: 'Filme 1' });
  press(KEY.back);
  fireEvent.click(button(en.menu.series));
  screen.getByText(en.lists.empty.series);
  // There is no other list to look for them in.
  expect(focused()).toBe(button(en.profiles.add));
});

it('loads the stretch of a long list that is in sight', async () => {
  answers[LIST] = () => new Response(m3u(700));
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  for (let step = 0; step < 640; step += 1) press(KEY.down);
  await screen.findByRole('heading', { name: 'Canal 641' });
  for (let step = 0; step < 640; step += 1) press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 1' });
  // So many keys take a while in a busy computer.
}, 20_000);

it('says why the list failed, and tries again', async () => {
  answers = {};
  await openApp({ profiles: [sala], start: { screen: 'importing', list: 'sala' } });
  await screen.findByText(en.listErrors.unavailable.title);
  expect(focused()).toBe(button(en.common.retry));
  answers[LIST] = () => new Response(m3u(1));
  fireEvent.click(focused());
  await screen.findByText('1 channel');
});

it('offers to fix the account when it is refused', async () => {
  answers[SERVER] = () => json({ user_info: { auth: 0 } });
  await openApp({ profiles: [viagem], start: { screen: 'importing', list: 'viagem' } });
  await screen.findByText(en.listErrors.credentials.title);
  choose(button(en.errors.editList));
  screen.getByDisplayValue('Viagem');
});

it('leads out of the first setup after a wrong password is fixed', async () => {
  answers[SERVER] = () => json({ user_info: { auth: 0 } });
  await openApp();
  choose(button(new RegExp(en.method.tv)));
  type(en.profile.name, 'Viagem');
  type(en.profile.server, SERVER);
  type(en.profile.username, 'demo');
  type(en.profile.password, 'errada');
  choose(button(en.common.save));
  await screen.findByText(en.listErrors.credentials.title);
  // The same password again would fail again.
  expect(focused()).toBe(button(en.errors.editList));
  choose(focused());
  // Straight to what has to be typed again.
  expect(focused().contains(field(en.profile.password))).toBe(true);
  // Saved as it is, it still has to be downloaded.
  choose(button(en.common.save));
  await screen.findByText(en.listErrors.credentials.title);
  press(KEY.back);
  screen.getByRole('heading', { name: en.profiles.title });
  press(KEY.back);
  press(KEY.back);
  screen.getByRole('heading', { name: en.menu.home });
});

it('goes on downloading the first list when Back leaves the progress', async () => {
  answers[LIST] = never;
  const { lists } = await openApp();
  choose(button(new RegExp(en.method.tv)));
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.name, 'Praia');
  type(en.profile.listAddress, LIST);
  choose(button(en.common.save));
  await screen.findByText(en.importing.title);
  press(KEY.back);
  await waitFor(() => expect(focused()).toBe(button(en.lists.follow)));
  screen.getByRole('heading', { name: en.menu.home });
  expect(lists.getState().importing).not.toBeNull();
});

it('does not leave Back to the form that is gone', async () => {
  answers[LIST] = never;
  await openApp();
  choose(button(new RegExp(en.method.tv)));
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.name, 'Praia');
  type(en.profile.listAddress, LIST);
  // Told right after the change of the page, before anything else runs.
  const watcher = new MutationObserver(() => {
    if (!screen.queryByText(en.importing.title)) return;
    watcher.disconnect();
    focused().dispatchEvent(
      new KeyboardEvent('keydown', { keyCode: KEY.back, bubbles: true, cancelable: true }),
    );
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  choose(button(en.common.save));
  await screen.findByRole('button', { name: en.lists.follow });
});

it('goes to the saved list when the import is cancelled, not to the form again', async () => {
  answers[LIST] = never;
  await openApp();
  choose(button(new RegExp(en.method.tv)));
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.name, 'Praia');
  type(en.profile.listAddress, LIST);
  choose(button(en.common.save));
  choose(await screen.findByRole('button', { name: en.common.cancel }));
  await waitFor(() => expect(focused()).toBe(button(/^Praia/)));
  await waitFor(() => expect(focused().textContent).toContain(en.lists.notDownloaded));
  expect(focused().textContent).toContain(en.profiles.default);
  press(KEY.back);
  screen.getByRole('heading', { name: en.menu.settings });
});

it('keeps the list in use when another one is added', async () => {
  await openApp({
    downloaded: [m3uProfile(`${LIST}?a`, { id: 'casa', name: 'Casa' })],
    profiles: [sala],
    start: { screen: 'importing', list: 'sala' },
  });
  await screen.findByText(en.importing.done);
  choose(button('Keep using “Casa”'));
  expect(button(/^Casa/).textContent).toContain(en.profiles.default);
  choose(button(/^Sala/));
  choose(button(new RegExp(en.profiles.use)));
  expect(focused()).toBe(button(/^Sala/));
  await waitFor(() => expect(button(/^Sala/).textContent).toContain(en.profiles.default));
});

it('asks before dropping what was typed', async () => {
  await openApp({ start: { screen: 'method' } });
  choose(button(new RegExp(en.method.tv)));
  type(en.profile.name, 'Den');
  press(KEY.back);
  const question = screen.getByRole('dialog', { name: en.profile.leaveTitle });
  press(KEY.back);
  expect(question.isConnected).toBe(false);
  screen.getByText(en.profile.new);
});

it('shows what is missing instead of saving', async () => {
  const { lists } = await openApp({ start: { screen: 'profile', id: null } });
  fireEvent.click(button(en.common.save));
  expect(screen.getAllByText(en.profile.required)).toHaveLength(4);
  expect(lists.getState().profiles).toEqual([]);
});

it('fills in an Xtream account from a get.php address', async () => {
  await openApp({ profiles: [sala], start: { screen: 'profile', id: 'sala' } });
  type(en.profile.listAddress, 'http://tv.example.com:8080/get.php?username=ana&password=mar');
  screen.getByText(en.profile.insecure);
  choose(button(en.profile.useXtream));
  screen.getByDisplayValue('http://tv.example.com:8080');
  screen.getByDisplayValue('ana');
  expect(screen.getByDisplayValue('mar').getAttribute('type')).toBe('password');
  expect(focused().dataset['focusId']).toBe('field:address');
});

it('reads an account with escaped characters, in spite of spaces around the address', async () => {
  await openApp({ profiles: [sala], start: { screen: 'profile', id: 'sala' } });
  type(
    en.profile.listAddress,
    '  HTTPS://tv.example.com/x/get.php?type=m3u&password=a%26b%20c&username=jo%C3%A3o  ',
  );
  fireEvent.click(button(en.profile.useXtream));
  screen.getByDisplayValue('https://tv.example.com/x');
  screen.getByDisplayValue('joão');
  screen.getByDisplayValue('a&b c');
});

it.each([
  'http://tv.example.com/get.php',
  'http://tv.example.com/get.php?username=&password=',
  'http://tv.example.com:99999/get.php?username=ana&password=mar',
  'ftp://tv.example.com/get.php?username=ana&password=mar',
])('does not offer an Xtream account for %s', async (address) => {
  await openApp({ profiles: [sala], start: { screen: 'profile', id: 'sala' } });
  type(en.profile.listAddress, address);
  expect(screen.queryByRole('button', { name: en.profile.useXtream })).toBeNull();
});

it.each(['http://a b c', 'http://?', 'http://tv.example.com:99999', 'file:///etc/passwd'])(
  'refuses the address %s',
  async (address) => {
    await openApp({ profiles: [sala], start: { screen: 'profile', id: 'sala' } });
    type(en.profile.listAddress, address);
    fireEvent.click(button(en.common.save));
    screen.getByText(en.profile.badAddress);
  },
);

it('refuses a guide that is not http and a blank username, and goes to the first', async () => {
  await openApp({ profiles: [viagem], start: { screen: 'profile', id: 'viagem' } });
  type(en.profile.username, '   ');
  type(en.profile.guide, 'javascript:alert(1)');
  fireEvent.click(button(en.common.save));
  screen.getByText(en.profile.required);
  screen.getByText(en.profile.badAddress);
  expect(focused().dataset['focusId']).toBe('field:username');
});

it('completes the address and says so', async () => {
  await openApp({ start: { screen: 'profile', id: null } });
  type(en.profile.server, 'tv.example.com');
  fireEvent.blur(field(en.profile.server));
  screen.getByText(en.profile.adjusted.http);
  screen.getByDisplayValue('http://tv.example.com');
});

it('tests the connection, and forgets the result when something changes', async () => {
  answers[SERVER] = () =>
    json({ user_info: { auth: 1, status: 'Active', exp_date: '4102444800' } });
  await openApp({ profiles: [viagem], start: { screen: 'profile', id: 'viagem' } });
  fireEvent.click(button(en.profile.test));
  screen.getByText(en.profile.testing);
  await screen.findByText(en.profile.works);
  screen.getByText(/^Valid until/);
  type(en.profile.password, 'outra');
  expect(screen.queryByText(en.profile.works)).toBeNull();
  answers[SERVER] = () => new Response('', { status: 403 });
  fireEvent.click(button(en.profile.test));
  await screen.findByText(en.listErrors.credentials.title);
});

it('warns when a protected address leads to one that is not', async () => {
  answers[SERVER] = () => {
    const answer = json({ user_info: { auth: 1, status: 'Active' } });
    Object.defineProperty(answer, 'url', { value: 'http://tv.example.com/player_api.php' });
    return answer;
  };
  await openApp({ profiles: [viagem], start: { screen: 'profile', id: 'viagem' } });
  expect(screen.queryByText(en.profile.insecure)).toBeNull();
  fireEvent.click(button(en.profile.test));
  await screen.findByText(en.profile.downgraded);
});

it('saves a new name without downloading, and downloads after a new address', async () => {
  await openApp({ downloaded: [sala] });
  choose(button(en.menu.settings));
  choose(button(new RegExp(en.settings.lists)));
  choose(button(/^Sala/));
  choose(button(new RegExp(en.profile.edit)));
  type(en.profile.name, 'Quarto');
  choose(button(en.common.save));
  await waitFor(() => expect(focused()).toBe(button(/^Quarto/)));
  expect(asked).toEqual([]);
  choose(button(/^Quarto/));
  choose(button(new RegExp(en.profile.edit)));
  answers['https://other.example.com'] = () => new Response(m3u(4));
  type(en.profile.listAddress, 'https://other.example.com/list.m3u');
  choose(button(en.common.save));
  await screen.findByText('4 channels');
});

it('goes back one level only while Back is held', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'settings' } });
  choose(button(new RegExp(en.settings.lists)));
  choose(button(/^Sala/));
  choose(button(new RegExp(en.profile.edit)));
  press(KEY.back);
  for (let step = 0; step < 10; step += 1) press(KEY.back, { repeat: true });
  screen.getByRole('heading', { name: en.profiles.title });
  expect(focused()).toBe(button(/^Sala/));
});

it('deletes a list only after the confirmation, down to none', async () => {
  const { lists } = await openApp({ downloaded: [sala], profiles: [viagem] });
  choose(button(en.menu.settings));
  choose(button(new RegExp(en.settings.lists)));
  for (const name of ['Sala', 'Viagem']) {
    choose(button(new RegExp(`^${name}`)));
    choose(button(new RegExp(en.profile.edit)));
    choose(button(en.profile.remove));
    expect(focused().textContent).toBe(en.common.cancel);
    if (name === 'Sala') screen.getByText('“Viagem” will be used from now on.');
    choose(within(screen.getByRole('dialog')).getByText(en.profile.removeConfirm));
    await screen.findByText(en.profiles.title);
    expect(screen.queryByText(name)).toBeNull();
  }
  screen.getByText(en.profiles.empty);
  expect(focused()).toBe(button(en.profiles.add));
  expect(lists.getState()).toMatchObject({ current: null, catalog: null, summaries: {} });
  press(KEY.back);
  press(KEY.back);
  await screen.findByText(en.lists.none);
});

it('changes the language in Settings without losing the place', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'settings' } });
  choose(button(new RegExp(`^${en.settings.language}`)));
  fireEvent.click(within(screen.getByRole('dialog')).getByText(en.language['pt-BR']));
  await screen.findByRole('heading', { name: ptBR.menu.settings });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(focused()).toBe(button(new RegExp(`^${ptBR.settings.language}`)));
});

it('follows the language of the TV until the user chooses one', async () => {
  localStorage.clear();
  await openApp();
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('pt-BR');
  document.dispatchEvent(new Event('webOSLocaleChange'));
  await screen.findByText(ptBR.language.title);
  fireEvent.click(screen.getByRole('radio', { name: ptBR.language.en }));
  await screen.findByText(en.method.title);
  await act(async () => void document.dispatchEvent(new Event('webOSLocaleChange')));
  screen.getByText(en.method.title);
});

it('returns to the same place after the TV ended the app', async () => {
  const { name } = await openApp({ downloaded: [sala] });
  choose(button(en.menu.live));
  await screen.findAllByText('Canal 1');
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.down);
  press(KEY.down);
  await screen.findAllByText('Canal 4');
  screen.getByRole('listbox', { name: en.live.channels }).focus();
  press(KEY.down);
  press(KEY.down);
  closeByTv();
  await openApp({ storage: name });
  await screen.findByRole('heading', { name: 'Canal 6' });
  expect(focused()).toBe(screen.getByRole('listbox', { name: en.live.channels }));
  press(KEY.back);
  screen.getByRole('heading', { name: en.menu.home });
});

it('opens at Home again after a long time away', async () => {
  const { name } = await openApp({ downloaded: [sala] });
  choose(button(en.menu.movies));
  closeByTv();
  const later = Date.now() + 2 * 60 * 60 * 1000;
  vi.spyOn(Date, 'now').mockReturnValue(later);
  await openApp({ storage: name });
  await screen.findByText(en.home.firstTitle);
});

it('keeps what was typed when the TV ends the app, but not the account', async () => {
  localStorage.clear();
  const { name } = await openApp();
  fireEvent.click(screen.getByRole('radio', { name: en.language.en }));
  choose(await screen.findByRole('button', { name: new RegExp(en.method.tv) }));
  type(en.profile.name, 'Praia');
  type(en.profile.server, SERVER);
  type(en.profile.username, 'ana');
  type(en.profile.password, 'segredo-1');
  type(en.profile.guide, 'http://tv.example.com/x.php?password=segredo-2');
  closeByTv();
  expect(JSON.stringify(localStorage)).not.toContain('segredo');
  await openApp({ storage: name });
  screen.getByDisplayValue('Praia');
  screen.getByDisplayValue(SERVER);
  screen.getByText(en.profile.restored);
  expect((field(en.profile.password) as HTMLInputElement).value).toBe('');
  press(KEY.back);
  screen.getByRole('dialog', { name: en.profile.leaveTitle });
});

it('fills in the saved password again in a form that the TV closed', async () => {
  const { name } = await openApp({ profiles: [viagem], start: { screen: 'home' } });
  choose(button(en.menu.settings));
  choose(button(new RegExp(en.settings.lists)));
  choose(button(/^Viagem/));
  choose(button(new RegExp(en.profile.edit)));
  type(en.profile.name, 'Praia');
  closeByTv();
  await openApp({ storage: name });
  screen.getByDisplayValue('Praia');
  expect((field(en.profile.password) as HTMLInputElement).value).toBe('demo');
  type(en.profile.name, 'Serra');
  expect((field(en.profile.password) as HTMLInputElement).value).toBe('demo');
});

it('does not repeat by itself an import that the TV interrupted', async () => {
  answers[LIST] = never;
  const { name } = await openApp({
    profiles: [sala],
    start: { screen: 'importing', list: 'sala' },
  });
  await waitFor(() => expect(asked).toHaveLength(1));
  // The app is gone, so it cannot say that the import ended.
  const unfinished = readSetting('unfinished');
  closeByTv();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  writeSetting('unfinished', unfinished);
  writeSetting('session', null);
  const { lists } = await openApp({ storage: name });
  await screen.findByText(en.lists.notDownloaded);
  act(() => lists.refresh());
  expect(asked).toEqual([]);
  answers[LIST] = () => new Response(m3u(2));
  choose(button(en.lists.download));
  await screen.findByText(en.importing.done);
  screen.getByText('2 channels');
  expect(readSetting('unfinished')).toBeNull();
});

it('updates an old list in the background and shows the new one in place', async () => {
  const { lists } = await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  answers[LIST] = () => new Response(m3u(12).replace('Canal 1\n', 'Canal Um\n'));
  const tomorrow = Date.now() + 25 * 60 * 60 * 1000;
  act(() => lists.refresh({ now: tomorrow }));
  screen.getByText(en.lists.updating);
  await screen.findAllByText('Canal Um');
  expect(screen.queryByText(en.lists.updating)).toBeNull();
  expect(focused()).toBe(screen.getByRole('listbox', { name: en.live.channels }));
});

it('keeps the old list when the update fails, and says so at Home', async () => {
  const { lists } = await openApp({ downloaded: [sala] });
  await screen.findByText(en.home.firstTitle);
  answers = {};
  act(() => lists.refresh({ now: Date.now() + 25 * 60 * 60 * 1000 }));
  await screen.findByText(en.listErrors.unavailable.title);
  choose(button(en.lists.see));
  expect(button(/^Sala/).textContent).toContain(en.listErrors.unavailable.title);
});

it('offers a new copy when the saved one cannot be read', async () => {
  await openApp({ downloaded: [sala] });
  const catalog = await library.catalog('sala');
  const { prototype } = Object.getPrototypeOf(catalog).constructor as { prototype: object };
  vi.spyOn(prototype as { items: () => Promise<never> }, 'items').mockRejectedValue(new Error());
  choose(button(en.menu.live));
  await screen.findByText(en.lists.broken);
  expect(focused()).toBe(button(en.profiles.update));
});

it('says when the storage does not open, and tries again', async () => {
  databases += 1;
  library = await Library.open({
    name: `app-${databases}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  const openLibrary = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(library);
  await open(new Lists(openLibrary));
  await screen.findByText(en.lists.noStorage);
  expect(focused()).toBe(button(en.common.retry));
  fireEvent.click(focused());
  await screen.findByText(en.method.title);
});

it('keeps the gallery of messages out of the way of who uses the app', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'settings' } });
  expect(screen.queryByText(en.settings.gallery)).toBeNull();
  expect(screen.queryByText(en.settings.review)).toBeNull();
});

it('shows every message in the gallery', async () => {
  localStorage.setItem('sintonia:review', '1');
  await openApp({ downloaded: [sala], start: { screen: 'settings' } });
  choose(button(new RegExp(en.settings.gallery)));
  for (const [title, detail] of [
    [en.gallery.loading, en.common.loading],
    [en.gallery.empty, en.favorites.channels.noneDetail],
    [en.listErrors['too-large'].title, en.listErrors['too-large'].detail],
    [en.errors.format.title, en.errors.format.detail],
  ] as const) {
    fireEvent.focus(screen.getByRole('radio', { name: title }));
    screen.getAllByText(detail);
  }
});

it('hides an address that may have a password until the user asks', async () => {
  await openApp({ profiles: [sala], start: { screen: 'profile', id: 'sala' } });
  const address = () => field(en.profile.listAddress).getAttribute('type');
  expect(address()).toBe('password');
  choose(button(en.profile.show.address));
  expect(address()).toBe('url');
  choose(button(en.profile.hide.address));
  expect(address()).toBe('password');
});

it('says where the saved password goes when the server changes', async () => {
  await openApp({ profiles: [viagem], start: { screen: 'profile', id: 'viagem' } });
  const notice = 'The saved password will be sent to other.example.com.';
  type(en.profile.server, 'https://other.example.com');
  screen.getByText(notice);
  type(en.profile.password, 'outra');
  expect(screen.queryByText(notice)).toBeNull();
});

it('never puts the saved password in a draft with another server', async () => {
  const { name } = await openApp({ profiles: [viagem], start: { screen: 'home' } });
  choose(button(en.menu.settings));
  choose(button(new RegExp(en.settings.lists)));
  choose(button(/^Viagem/));
  choose(button(new RegExp(en.profile.edit)));
  type(en.profile.server, 'https://other.example.com');
  closeByTv();
  await openApp({ storage: name });
  screen.getByDisplayValue('https://other.example.com');
  screen.getByText(en.profile.restored);
  expect((field(en.profile.password) as HTMLInputElement).value).toBe('');
});

it('leaves the password out when the new server could not be kept either', async () => {
  const { name } = await openApp({
    profiles: [viagem],
    start: { screen: 'profile', id: 'viagem' },
  });
  type(en.profile.server, 'https://other.example.com/ana/list?k=mar');
  closeByTv();
  await openApp({ storage: name });
  screen.getByText(en.profile.restored);
  expect((field(en.profile.server) as HTMLInputElement).value).toBe('');
  expect((field(en.profile.password) as HTMLInputElement).value).toBe('');
});

it('says that a new address of the guide was lost when the TV closes the app', async () => {
  const profile = { ...viagem, guide: 'https://tv.example.com/guide?k=mar' };
  const { name } = await openApp({
    profiles: [profile],
    start: { screen: 'profile', id: 'viagem' },
  });
  type(en.profile.guide, 'https://tv.example.com/other?k=mar');
  closeByTv();
  await openApp({ storage: name });
  screen.getByText(en.profile.restored);
  expect((field(en.profile.guide) as HTMLInputElement).value).toBe('');
  // This one was as saved, and comes back.
  expect((field(en.profile.password) as HTMLInputElement).value).toBe(viagem.password);
});

it('shows the address without showing the password', async () => {
  const profile = { ...viagem, guide: 'https://tv.example.com/guide?k=mar' };
  await openApp({ profiles: [profile], start: { screen: 'profile', id: 'viagem' } });
  choose(button(en.profile.show.address));
  expect(field(en.profile.guide).getAttribute('type')).toBe('url');
  expect(field(en.profile.password).getAttribute('type')).toBe('password');
});

it('does not keep an account that the form no longer shows', async () => {
  const { lists } = await openApp({
    profiles: [viagem],
    start: { screen: 'profile', id: 'viagem' },
  });
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.listAddress, LIST);
  choose(button(en.common.save));
  await screen.findByText(en.importing.done);
  expect(lists.getState().profiles[0]).toMatchObject({ type: 'm3u', username: '', password: '' });
});

it('keeps the category on the screen when an older one arrives late', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  const { prototype } = Object.getPrototypeOf(await library.catalog('sala')).constructor as {
    prototype: { items: (...args: unknown[]) => Promise<unknown> };
  };
  const original = prototype.items;
  const held: (() => void)[] = [];
  vi.spyOn(prototype, 'items').mockImplementation(async function (this: unknown, ...args) {
    const items = await original.apply(this as typeof prototype, args);
    if (args[1] !== null) await new Promise<void>((resolve) => held.push(resolve));
    return items;
  });
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.down);
  await waitFor(() => expect(held).toHaveLength(1));
  press(KEY.up);
  await screen.findAllByText('Canal 1');
  await act(async () => held.forEach((release) => release()));
  screen.getAllByText('Canal 1');
  screen.getByText('Canal 5');
});

it('starts over at Home when a screen breaks, and offers a way out if it goes on', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await openApp({ downloaded: [sala], start: { screen: 'home' } });
  const catalog = Object.getPrototypeOf(await library.catalog('sala')) as { count: () => number };
  const count = vi.spyOn(catalog, 'count').mockImplementation(() => {
    throw new Error('broken');
  });
  choose(button(en.menu.live));
  screen.getByText(en.home.firstTitle);
  choose(button(en.menu.live));
  screen.getByText(en.app.broken);
  expect(focused()).toBe(button(en.common.retry));
  count.mockRestore();
  choose(focused());
  screen.getByText(en.home.firstTitle);
});

it('shows a logo when it arrives, and does not ask again for one that failed', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  const images = () => [...document.querySelectorAll<HTMLImageElement>('.channel img[src]')];
  await waitFor(() => expect(images().length).toBeGreaterThan(1));
  const [first, second] = images();
  if (!first || !second) throw new Error('no images');
  expect(first.getAttribute('referrerpolicy')).toBe('no-referrer');
  const failed = second.src;
  fireEvent.load(first);
  expect(first.className).toBe('picture');
  fireEvent.error(second);
  expect(images().map(({ src }) => src)).not.toContain(failed);
  press(KEY.ok);
  press(KEY.back);
  await screen.findAllByText('Canal 1');
  await waitFor(() => expect(images().length).toBeGreaterThan(1));
  expect(images().map(({ src }) => src)).not.toContain(failed);
});
