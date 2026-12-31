import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { version } from '../../package.json';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { localWorker, m3uProfile, xtreamProfile } from '../data/testing';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import ptBR from '../i18n/pt-BR.json';
import { KEY } from '../platform/keys';
import { Lists } from '../state/lists';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything, type } from './testing';

const LIST = 'https://tv.example.com/list.m3u';
const OTHER = 'https://tv.example.com/other.m3u';
const DAY = 25 * 60 * 60 * 1000;
const sala = m3uProfile(LIST, { id: 'sala', name: 'Sala' });
const casa = m3uProfile(OTHER, { id: 'casa', name: 'Casa' });

let answers: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let databases = 0;
let library: Library;

const entry = (name: string, group: string, path: string) =>
  `#EXTINF:-1 group-title="${group}",${name}\nhttp://tv.example.com/${path}\n`;
const channels = (count: number, group = 'Geral', first = 0) =>
  Array.from({ length: count }, (_, index) =>
    entry(`Canal ${first + index + 1}`, group, `live/${first + index}.ts`),
  ).join('');
const films = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    entry(`Filme ${index + 1}`, 'Drama', `movie/${index}.mp4`),
  ).join('');
const m3u =
  (...parts: string[]) =>
  () =>
    new Response(`#EXTM3U\n${parts.join('')}`);
const never = () => new Promise<Response>(() => undefined);

/** Lets go of something that was held, when the test says so. */
function gate() {
  let release: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (release = resolve));
  return { opened, release: () => release() };
}

const settle = (ms = 20) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

beforeEach(() => {
  showEverything();
  localStorage.clear();
  writeSetting('language', 'en');
  answers = { [LIST]: m3u(channels(10), films(2)), [OTHER]: m3u(channels(4)) };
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
});

interface Setup {
  profiles?: Profile[];
  downloaded?: Profile[];
  start?: Route;
  storage?: string;
}

async function openApp({ profiles = [], downloaded = [], start, storage }: Setup = {}) {
  databases += 1;
  const name = storage ?? `resilience-${databases}`;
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

function closeByTv() {
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  cleanup();
  library.close();
}

/** Home, Settings, the lists and the form of one of them, as the user gets there. */
function openForm(name: string) {
  choose(button(en.menu.settings));
  choose(button(new RegExp(en.settings.lists)));
  choose(button(new RegExp(`^${name}`)));
  choose(button(new RegExp(en.profile.edit)));
}

const channelList = () => screen.getByRole('listbox', { name: en.live.channels });
const categoryList = () => screen.getByRole('listbox', { name: en.common.categories });
const marked = (list: HTMLElement) =>
  within(list)
    .getAllByRole('option', { selected: true })
    .map(({ textContent }) => textContent);
const updateNow = (lists: Lists) => act(() => lists.refresh({ now: Date.now() + DAY }));

// --- Going away while the TV is still working ---

it('does not let Back pretend to give up a deletion', async () => {
  await openApp({ downloaded: [sala, casa], start: { screen: 'home' } });
  openForm('Casa');
  const slow = gate();
  const remove = library.removeProfile.bind(library);
  vi.spyOn(library, 'removeProfile').mockImplementation(async (id) => {
    await slow.opened;
    await remove(id);
  });
  choose(button(en.profile.remove));
  choose(within(screen.getByRole('dialog')).getByText(en.profile.removeConfirm));
  screen.getByText(en.profile.removing);
  press(KEY.back);
  press(KEY.back);
  screen.getByText(en.profile.removing);
  slow.release();
  await waitFor(() => expect(screen.queryByText(/Casa/)).toBeNull());
  await settle();
  screen.getByRole('heading', { name: en.profiles.title });
});

it('stays where the user went when a slow save ends', async () => {
  await openApp({ downloaded: [sala], start: { screen: 'home' } });
  openForm('Sala');
  type(en.profile.name, 'Quarto');
  const slow = gate();
  const save = library.saveProfile.bind(library);
  vi.spyOn(library, 'saveProfile').mockImplementation(async (profile) => {
    await slow.opened;
    await save(profile);
  });
  choose(button(en.common.save));
  press(KEY.back);
  choose(button(en.profile.leaveConfirm));
  screen.getByRole('heading', { name: en.profiles.title });
  slow.release();
  await settle();
  screen.getByRole('heading', { name: en.profiles.title });
});

it('stays in the lists when Back comes right after Start watching', async () => {
  await openApp({
    downloaded: [casa],
    profiles: [sala],
    start: { screen: 'profiles' },
  });
  choose(button(/^Sala/));
  choose(button(new RegExp(en.lists.download)));
  await screen.findByText(en.importing.done);
  const slow = gate();
  const use = library.setDefaultProfile.bind(library);
  vi.spyOn(library, 'setDefaultProfile').mockImplementation(async (id) => {
    await slow.opened;
    await use(id);
  });
  choose(button(en.importing.start));
  press(KEY.back);
  screen.getByRole('heading', { name: en.profiles.title });
  slow.release();
  await settle();
  screen.getByRole('heading', { name: en.profiles.title });
});

it('saves and deletes only once, however many times OK is pressed', async () => {
  const { lists } = await openApp({ start: { screen: 'method' } });
  const save = vi.spyOn(library, 'saveProfile');
  const remove = vi.spyOn(library, 'removeProfile');
  choose(button(new RegExp(en.method.tv)));
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.name, 'Praia');
  type(en.profile.listAddress, LIST);
  const ok = button(en.common.save);
  for (let time = 0; time < 5; time += 1) fireEvent.click(ok);
  await screen.findByText(en.importing.done);
  expect(save).toHaveBeenCalledOnce();
  expect(lists.getState().profiles).toHaveLength(1);
  expect(asked).toHaveLength(1);
  const start = button(en.importing.start);
  for (let time = 0; time < 3; time += 1) fireEvent.click(start);
  await screen.findByText(en.home.firstTitle);
  await settle();
  openForm('Praia');
  choose(button(en.profile.remove));
  const confirm = within(screen.getByRole('dialog')).getByText(en.profile.removeConfirm);
  for (let time = 0; time < 5; time += 1) fireEvent.click(confirm);
  await screen.findByText(en.profiles.empty);
  await settle();
  expect(remove).toHaveBeenCalledOnce();
  screen.getByRole('heading', { name: en.profiles.title });
});

// --- Downloads that cross with the user ---

it('downloads again right after a cancel', async () => {
  answers[LIST] = never;
  await openApp({ profiles: [sala], start: { screen: 'importing', list: 'sala' } });
  await waitFor(() => expect(asked).toHaveLength(1));
  answers[LIST] = m3u(channels(3));
  choose(button(en.common.cancel));
  choose(button(/^Sala/));
  choose(button(new RegExp(en.lists.download)));
  await waitFor(() => expect(screen.queryByText(en.importing.title)).toBeNull());
  screen.getByText('3 channels');
});

it('downloads from a new address saved while the old one was being read', async () => {
  answers[LIST] = never;
  const { lists } = await openApp({ profiles: [sala], start: { screen: 'home' } });
  act(() => lists.refresh());
  await waitFor(() => expect(asked).toHaveLength(1));
  openForm('Sala');
  type(en.profile.listAddress, OTHER);
  choose(button(en.common.save));
  await screen.findByText(en.importing.title);
  await waitFor(() => expect(screen.queryByText(en.importing.title)).toBeNull());
  screen.getByText('4 channels');
});

it('deletes the list in use while it is updated', async () => {
  const { lists } = await openApp({ downloaded: [sala, casa] });
  answers[LIST] = never;
  updateNow(lists);
  await waitFor(() => expect(asked).toHaveLength(1));
  openForm('Sala');
  choose(button(en.profile.remove));
  choose(within(screen.getByRole('dialog')).getByText(en.profile.removeConfirm));
  await waitFor(() => expect(focused()).toBe(button(/^Casa/)));
  expect(focused().textContent).toContain(en.profiles.default);
  expect(lists.getState()).toMatchObject({ current: 'casa', importing: null, failures: {} });
});

it('keeps the focus when the first download ends behind Home', async () => {
  const slow = gate();
  answers[LIST] = async () => {
    await slow.opened;
    return m3u(channels(3))();
  };
  const { lists } = await openApp({ profiles: [sala] });
  act(() => lists.refresh());
  await screen.findByText(en.lists.follow);
  expect(document.activeElement).not.toBe(document.body);
  slow.release();
  await screen.findByText(en.home.firstTitle);
  await waitFor(() => expect(focused()).toBe(button(en.home.openGuide)));
});

it('comes back from the progress without giving up the download', async () => {
  answers[LIST] = never;
  const { lists } = await openApp({ profiles: [sala] });
  act(() => lists.refresh());
  choose(await screen.findByRole('button', { name: en.lists.follow }));
  await screen.findByText(en.importing.title);
  press(KEY.back);
  await settle();
  screen.getByRole('heading', { name: en.menu.home });
  expect(lists.getState().importing).toMatchObject({ profile: 'sala' });
});

it('changes the language in the middle of an update', async () => {
  const slow = gate();
  const { lists } = await openApp({ downloaded: [sala], start: { screen: 'settings' } });
  answers[LIST] = async () => {
    await slow.opened;
    return m3u(channels(6))();
  };
  updateNow(lists);
  screen.getByText(en.lists.updating);
  choose(button(new RegExp(`^${en.settings.language}`)));
  fireEvent.click(within(screen.getByRole('dialog')).getByText(en.language['pt-BR']));
  await screen.findByText(ptBR.lists.updating);
  expect(focused()).toBe(button(new RegExp(`^${ptBR.settings.language}`)));
  slow.release();
  await waitFor(() => expect(screen.queryByText(ptBR.lists.updating)).toBeNull());
  expect(lists.getState().summaries['sala']?.channels).toBe(6);
});

it('updates the list behind another screen without touching it', async () => {
  const { lists } = await openApp({ downloaded: [sala], start: { screen: 'settings' } });
  choose(button(new RegExp(`^${en.settings.subtitles}`)));
  const before = focused();
  answers[LIST] = m3u(channels(6));
  updateNow(lists);
  await waitFor(() => expect(lists.getState().summaries['sala']?.channels).toBe(6));
  await settle();
  expect(focused()).toBe(before);
  press(KEY.back);
  screen.getByRole('heading', { name: en.menu.settings });
});

// --- Lists that change under the user ---

it('marks the category on the screen after another one comes before it', async () => {
  answers[LIST] = m3u(channels(3, 'Esportes'), channels(3, 'Filmes 24h', 3));
  const { lists } = await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  categoryList().focus();
  press(KEY.down);
  await waitFor(() => expect(marked(categoryList())).toEqual(['Esportes']));
  channelList().focus();
  answers[LIST] = m3u(
    channels(2, 'Agro', 10),
    channels(3, 'Esportes'),
    channels(3, 'Filmes 24h', 3),
  );
  updateNow(lists);
  await waitFor(() => expect(lists.getState().summaries['sala']?.channels).toBe(8));
  await screen.findAllByText('Canal 1');
  expect(marked(categoryList())).toEqual(['Esportes']);
});

it('marks the whole list when the category on the screen is gone', async () => {
  answers[LIST] = m3u(channels(3, 'Esportes'), channels(3, 'Filmes 24h', 3));
  const { lists } = await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  categoryList().focus();
  press(KEY.down);
  await waitFor(() => expect(marked(categoryList())).toEqual(['Esportes']));
  channelList().focus();
  answers[LIST] = m3u(channels(3, 'Filmes 24h', 3));
  updateNow(lists);
  await waitFor(() => expect(lists.getState().summaries['sala']?.channels).toBe(3));
  await screen.findAllByText('Canal 4');
  expect(marked(categoryList())).toEqual([en.common.all]);
});

it('stays inside a list that shrank with the focus at its end', async () => {
  answers[LIST] = m3u(channels(300));
  const { lists } = await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  for (let step = 0; step < 299; step += 1) press(KEY.down);
  await screen.findByRole('heading', { name: 'Canal 300' });
  answers[LIST] = m3u(channels(4));
  updateNow(lists);
  await screen.findByRole('heading', { name: 'Canal 4' });
  expect(focused()).toBe(channelList());
  expect(marked(channelList())).toEqual(['4C4Canal 4']);
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 3' });
});

it('offers a way out when an update leaves the section empty', async () => {
  const { lists } = await openApp({ downloaded: [sala], start: { screen: 'movies' } });
  await screen.findByText('Filme 1');
  answers[LIST] = m3u(channels(2));
  updateNow(lists);
  await screen.findByText(en.lists.empty.movies);
  await waitFor(() => expect(focused()).toBe(button(en.profiles.add)));
});

it('recovers with an update after the saved copy could not be read', async () => {
  await openApp({ downloaded: [sala] });
  const catalog = await library.catalog('sala');
  const { prototype } = Object.getPrototypeOf(catalog).constructor as {
    prototype: { items: () => Promise<never> };
  };
  const items = vi.spyOn(prototype, 'items').mockRejectedValue(new Error('disk'));
  choose(button(en.menu.live));
  await screen.findByText(en.lists.broken);
  items.mockRestore();
  choose(button(en.profiles.update));
  await screen.findByText(en.importing.done);
  choose(button(en.importing.start));
  choose(await screen.findByRole('button', { name: en.home.openGuide }));
  await screen.findByRole('heading', { name: 'Canal 1' });
});

// --- What a list may bring ---

// Over two thousand keys take a few seconds without a real browser.
it('runs fast through a very long category and stops at the right channel', async () => {
  answers[LIST] = m3u(channels(12_000));
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  for (let step = 0; step < 1510; step += 1) press(KEY.channelDown);
  await screen.findByRole('heading', { name: 'Canal 12000' });
  for (let step = 0; step < 700; step += 1) press(KEY.channelUp);
  await screen.findByRole('heading', { name: 'Canal 6400' });
  expect(within(channelList()).getAllByRole('option').length).toBeLessThan(20);
  expect(focused()).toBe(channelList());
}, 20_000);

it('shows hostile and odd names as plain text', async () => {
  const names = [
    '<img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} Kids',
    '\u0627\u0644\u062C\u0632\u064A\u0631\u0629 HD',
    '{{number}} $t(app.name)',
    'x'.repeat(5000),
    '___',
  ];
  answers[LIST] = m3u(
    ...names.map((name, index) => entry(name, '<b>Grupo</b>', `live/${index}.ts`)),
  );
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  for (const name of names) await screen.findAllByText(name.slice(0, 300));
  screen.getByText('<b>Grupo</b>');
  expect(document.querySelector('script, b, img')).toBeNull();
  press(KEY.ok);
  screen.getByRole('heading', { name: names[0] ?? '' });
});

it.each(['__proto__', 'constructor', 'toString'])(
  'shows the channels of a category called %s',
  async (group) => {
    answers[LIST] = m3u(channels(3, 'Geral'), channels(3, group, 3));
    await openApp({ downloaded: [sala], start: { screen: 'live' } });
    await screen.findAllByText('Canal 1');
    categoryList().focus();
    press(KEY.down);
    press(KEY.down);
    await screen.findAllByText('Canal 4');
    await screen.findByRole('heading', { name: 'Canal 4' });
    channelList().focus();
    press(KEY.down);
    await screen.findByRole('heading', { name: 'Canal 5' });
  },
);

it('gives a name to a category that has none', async () => {
  answers[LIST] = m3u(channels(2, ''), channels(2, 'Geral', 2));
  await openApp({ downloaded: [sala], start: { screen: 'live' } });
  await screen.findAllByText('Canal 1');
  within(categoryList()).getByText(en.common.uncategorized);
  categoryList().focus();
  press(KEY.down);
  await screen.findByRole('heading', { name: 'Canal 1' });
  expect(within(channelList()).getAllByRole('option')).toHaveLength(2);
});

// --- Storage ---

const session = (route: unknown, memory: unknown) =>
  writeSetting(
    'session',
    JSON.stringify({
      version,
      at: Date.now(),
      stack: [{ route, focusId: null, memory }],
    }),
  );

async function openDamaged(route: unknown, memory: unknown) {
  // Whatever breaks the screen is judged by what is left on it.
  const ignore = () => undefined;
  window.addEventListener('error', ignore);
  try {
    session(route, memory);
    await openApp({ downloaded: [sala] });
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.querySelector('main')).not.toBeNull();
  } finally {
    window.removeEventListener('error', ignore);
  }
}

it.each<[string, unknown, unknown]>([
  ['a category that is a number', { screen: 'live' }, [['category', 7]]],
  ['a position that is a text', { screen: 'live' }, [['grid:channels:', 'x']]],
])('opens in spite of a damaged place: %s', async (_, route, memory) => {
  await openDamaged(route, memory);
});

const newForm = { screen: 'profile', id: null };
const oldForm = { screen: 'profile', id: 'sala' };
const oldDraft = { profile: { ...sala, name: 'Quarto' }, dropped: ['address'] };
it.each<[string, unknown, unknown]>([
  ['a memory that is not a pair', { screen: 'live' }, [null]],
  ['positions that are null', { screen: 'live' }, [['positions', null]]],
  ['a draft that is null', newForm, [['draft', null]]],
  ['a draft of an older build of this phase', oldForm, [['draft', oldDraft]]],
])('opens in spite of what it cannot use: %s', async (_, route, memory) => {
  await openDamaged(route, memory);
});

it('goes through the first setup with no room in localStorage', async () => {
  localStorage.clear();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  await openApp();
  fireEvent.click(screen.getByRole('radio', { name: en.language.en }));
  choose(await screen.findByRole('button', { name: new RegExp(en.method.tv) }));
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.name, 'Praia');
  type(en.profile.listAddress, LIST);
  choose(button(en.common.save));
  await screen.findByText(en.importing.done);
  choose(button(en.importing.start));
  await screen.findByText(en.home.firstTitle);
});

it('no longer complains after the choice that failed works', async () => {
  await openApp({ downloaded: [sala, casa], start: { screen: 'profiles' } });
  vi.spyOn(library, 'setDefaultProfile').mockRejectedValueOnce(new Error('disk'));
  const useCasa = () => {
    choose(button(/^Casa/));
    choose(button(new RegExp(en.profiles.use)));
  };
  useCasa();
  await screen.findByText(en.profile.notSaved);
  useCasa();
  await waitFor(() => expect(button(/^Casa/).textContent).toContain(en.profiles.default));
  expect(screen.queryByText(en.profile.notSaved)).toBeNull();
});

it('opens again at a sensible place after each step of the first setup', async () => {
  localStorage.clear();
  const { name } = await openApp();
  const again = async () => {
    closeByTv();
    return openApp({ storage: name });
  };
  await again();
  fireEvent.click(screen.getByRole('radio', { name: en.language.en }));
  await screen.findByText(en.method.title);
  await again();
  expect(focused()).toBe(button(new RegExp(en.method.pair)));
  choose(button(new RegExp(en.method.tv)));
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.profiles.m3u) }));
  type(en.profile.name, 'Praia');
  type(en.profile.listAddress, LIST);
  await again();
  screen.getByDisplayValue('Praia');
  // An address like this one may carry the account, so it is not kept.
  type(en.profile.listAddress, LIST);
  answers[LIST] = never;
  choose(button(en.common.save));
  await screen.findByText(en.importing.title);
  await waitFor(() => expect(asked).toHaveLength(1));
  await again();
  // The list was saved, so the form must not come back to save it twice.
  await screen.findByText(en.lists.notDownloaded);
  answers[LIST] = m3u(channels(2));
  choose(button(en.lists.download));
  await screen.findByText(en.importing.done);
  const { lists } = await again();
  await screen.findByText(en.home.firstTitle);
  expect(lists.getState().profiles).toHaveLength(1);
  expect(document.activeElement).not.toBe(document.body);
});

// --- Anything, in any order ---

/** Always the same sequence for the same seed. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * sides);
  };
}

it.each([1, 2, 3, 4])('never loses the focus in a random walk (%i)', async (seed) => {
  answers['https://tv.example.com/player_api.php'] = () => new Response('{"user_info":{"auth":0}}');
  const viagem = xtreamProfile('https://tv.example.com', { id: 'viagem', name: 'Viagem' });
  const first = await openApp({ downloaded: [sala, casa], profiles: [viagem] });
  let { lists } = first;
  const roll = dice(seed);
  const keys = [KEY.down, KEY.up, KEY.left, KEY.right, KEY.ok, KEY.channelDown];
  const path: string[] = [];
  for (let step = 0; step < 200; step += 1) {
    const chance = roll(10);
    if (roll(25) === 0) {
      path.push('closed by the TV');
      closeByTv();
      ({ lists } = await openApp({ storage: first.name }));
    } else if (chance < 2) {
      path.push('back');
      press(KEY.back);
    } else if (chance < 6) {
      const scopes = document.querySelectorAll<HTMLElement>('[data-focus-scope]');
      const scope = scopes[scopes.length - 1] ?? document.body;
      const items = [...scope.querySelectorAll<HTMLElement>('button')];
      const item = items[roll(items.length)];
      if (item) {
        path.push(item.textContent ?? '');
        choose(item);
      }
    } else if (chance === 6) {
      path.push('update');
      updateNow(lists);
    } else {
      const key = keys[roll(keys.length)] ?? KEY.down;
      path.push(`key ${key}`);
      press(key);
    }
    if (roll(3) === 0) await settle(roll(8));
    else await act(async () => Promise.resolve());
    const last = path.slice(-6).join(' > ');
    expect(document.querySelector('main'), last).not.toBeNull();
    expect(document.activeElement, last).not.toBe(document.body);
    expect(document.activeElement?.isConnected, last).toBe(true);
  }
});

it('lets the remote go before what is being updated, and not before a first list', async () => {
  const { lists } = await openApp({ downloaded: [sala], profiles: [casa] });
  const giveWay = vi.spyOn(library, 'giveWay');
  await press(KEY.down);
  // Keys that follow at once do not say it again.
  await press(KEY.down);
  expect(giveWay.mock.calls).toEqual([[1500]]);

  // The user is waiting for this one.
  answers[OTHER] = never;
  act(() => void lists.update(casa.id).catch(() => undefined));
  await waitFor(() => expect(lists.getState().importing?.profile).toBe(casa.id));
  await settle(350);
  giveWay.mockClear();
  await press(KEY.down);
  expect(giveWay).not.toHaveBeenCalled();
  act(() => lists.cancel(casa.id));
  await waitFor(() => expect(lists.getState().importing).toBeNull());

  answers[LIST] = never;
  act(() => void lists.update(sala.id).catch(() => undefined));
  await waitFor(() => expect(lists.getState().importing?.profile).toBe(sala.id));
  await settle(350);
  await press(KEY.down);
  expect(giveWay.mock.calls).toEqual([[1500]]);
  act(() => lists.cancel(sala.id));
});

it('does not slow down the update that the user is looking at', async () => {
  const { lists } = await openApp({
    downloaded: [sala],
    start: { screen: 'profile', id: sala.id },
  });
  const giveWay = vi.spyOn(library, 'giveWay');
  const stop = lists.hurry();
  await press(KEY.down);
  expect(giveWay).not.toHaveBeenCalled();
  stop();
  await settle(350);
  await press(KEY.down);
  expect(giveWay).toHaveBeenCalledOnce();
});
