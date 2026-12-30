import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { readSetting, writeSetting } from '../data/settings';
import { localWorker, m3uProfile, xtreamProfile } from '../data/testing';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import { stubMedia, type Behavior } from '../player/testing';
import { forgetChannel } from '../state/lastChannel';
import { Lists } from '../state/lists';
import type { Route } from './navigation';
import { button, choose, focused, open, pointAt, press, showEverything } from './testing';

const HOUR = 3_600_000;
const LIST = 'https://tv.example.com/list.m3u';
const PANEL = 'https://panel.example.com';
const sala = m3uProfile(LIST, { id: 'sala', name: 'Sala', guide: '' });
const painel = xtreamProfile(PANEL, { id: 'painel', name: 'Painel' });

const m3u = (names: string[]) =>
  '#EXTM3U\n' +
  names
    .map((name) => {
      const id = name.toLowerCase().replace(/\s/g, '-');
      const group = name.includes('9') ? 'Outros' : 'Geral';
      return `#EXTINF:-1 group-title="${group}",${name}\nhttps://tv.example.com/live/${id}.m3u8\n`;
    })
    .join('');
const NAMES = Array.from({ length: 12 }, (_, index) => `Canal ${index + 1}`);
const url = (number: number) => `https://tv.example.com/live/canal-${number}.m3u8`;
const json = (value: unknown) => new Response(JSON.stringify(value));

let behavior: (address: string) => Behavior;
let opened: string[];
let answers: Record<string, () => Response | Promise<Response>>;
let library: Library;
let databases = 0;

beforeEach(() => {
  showEverything();
  localStorage.clear();
  forgetChannel('sala');
  writeSetting('language', 'en');
  behavior = () => ({ picture: 50 });
  opened = stubMedia((address) => behavior(address));
  answers = { [LIST]: () => new Response(m3u(NAMES)) };
  vi.stubGlobal('fetch', (address: string) => {
    const match = Object.keys(answers).find((start) => address.startsWith(start));
    const answer = match === undefined ? undefined : answers[match];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('Failed to fetch'));
  });
});

afterEach(() => {
  cleanup();
  library.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
});

async function openApp(
  profile: Profile = sala,
  start: Route | null = { screen: 'live' },
  name = '',
) {
  databases += 1;
  const database = name || `live-${databases}`;
  library = await Library.open({
    name: database,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  await library.saveProfile(profile);
  if (!(await library.catalog(profile.id))) await library.importCatalog(profile);
  const lists = new Lists(() => Promise.resolve(library));
  await open(lists, start ?? undefined);
  await waitFor(() => expect(lists.getState().status).toBe('ready'));
  return { lists, database };
}

const channels = () => screen.getByRole('listbox', { name: en.live.channels });
const heading = (name: string) => screen.findByRole('heading', { name });
const isPlaying = () =>
  waitFor(() => expect(document.querySelector('video')?.className).toContain('video--on'), {
    timeout: 3000,
  });
const place = async (index: number): Promise<Route> => {
  const catalog = await library.catalog('sala');
  const [item] = (await catalog?.items('channels', null, index, 1)) ?? [];
  const generation = catalog?.manifest.generation ?? 0;
  catalog?.close();
  return {
    screen: 'watch-live',
    list: 'sala',
    category: null,
    index,
    id: item?.id ?? '',
    generation,
  };
};
/** The whole screen, on a channel of the list. */
async function watch(index: number, profile: Profile = sala) {
  const result = await openApp(profile, { screen: 'live' });
  await heading('Canal 1');
  for (let step = 0; step < index; step += 1) press(KEY.down);
  await heading(`Canal ${index + 1}`);
  press(KEY.ok);
  screen.getByRole('group', { name: en.player.dial });
  return result;
}
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};

it('opens a channel after the user rests on it, and not on the way', async () => {
  await openApp();
  await heading('Canal 1');
  expect(opened).toEqual([]);
  press(KEY.down);
  press(KEY.down);
  await heading('Canal 3');
  await isPlaying();
  expect(opened).toEqual([url(3)]);
});

it('goes to the whole screen and back without opening the channel again', async () => {
  await openApp();
  await heading('Canal 1');
  await isPlaying();
  press(KEY.ok);
  screen.getByRole('group', { name: en.player.dial });
  await isPlaying();
  press(KEY.back);
  press(KEY.back);
  await heading('Canal 1');
  expect(focused()).toBe(channels());
  await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
  expect(opened).toEqual([url(1)]);
  await isPlaying();
});

it('lets go of the channel when the user leaves live TV', async () => {
  await openApp();
  await heading('Canal 1');
  await isPlaying();
  fireEvent.click(button(en.menu.settings));
  await waitFor(() => expect(document.querySelector('video')?.hasAttribute('src')).toBe(false));
});

it('changes channels up and down, around the ends, and comes back to the last one', async () => {
  await watch(0);
  press(KEY.down);
  // The list goes by category, and this one is alone in the last.
  await screen.findByRole('heading', { name: 'Canal 9' });
  press(KEY.up);
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 2' });
  await waitFor(() => expect(opened[opened.length - 1]).toBe(url(2)));
  press(KEY.back);
  await heading('Canal 2');
  expect(within(channels()).getByRole('option', { selected: true }).textContent).toContain(
    'Canal 2',
  );
});

it('keeps to the category while changing channels', async () => {
  await openApp();
  await heading('Canal 1');
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.down);
  press(KEY.down);
  await heading('Canal 9');
  channels().focus();
  press(KEY.ok);
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 9' });
  choose(button(en.player.channelList));
  const panel = screen.getByRole('dialog', { name: 'Outros' });
  expect(within(panel).getAllByRole('option')).toHaveLength(1);
});

it('chooses another channel in the list of the player', async () => {
  await watch(0);
  choose(button(en.player.channelList));
  expect(screen.getByRole('dialog').contains(focused())).toBe(true);
  press(KEY.down);
  press(KEY.ok);
  expect(screen.queryByRole('dialog')).toBeNull();
  await screen.findByRole('heading', { name: 'Canal 2' });
});

it('hides the controls, and the first key only brings them back', async () => {
  await watch(0);
  await isPlaying();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  press(KEY.play);
  act(() => void vi.advanceTimersByTime(7000));
  expect(screen.queryByRole('group', { name: en.player.dial })).toBeNull();
  expect(focused()).not.toBe(document.body);
  press(KEY.ok);
  screen.getByRole('group', { name: en.player.dial });
  expect(focused()).toBe(button(en.player.channelList));
  act(() => void vi.advanceTimersByTime(7000));
  pointAt(document.querySelector('.stage') as Element);
  screen.getByRole('group', { name: en.player.dial });
  vi.useRealTimers();
});

it('sends the controls away with Back, and leaves with the next one', async () => {
  await watch(0);
  await isPlaying();
  choose(button(en.player.channelList));
  press(KEY.back);
  expect(screen.queryByRole('dialog')).toBeNull();
  screen.getByRole('group', { name: en.player.dial });
  press(KEY.back);
  expect(screen.queryByRole('group', { name: en.player.dial })).toBeNull();
  expect(focused().className).toContain('stage');
  press(KEY.back);
  await heading('Canal 1');
  expect(focused()).toBe(channels());
});

it('says that a channel is off the air, and the arrows still change it', async () => {
  behavior = (address) => (address === url(2) ? 'refuses' : { picture: 50 });
  answers[url(2)] = () => new Response('', { status: 404 });
  await watch(1);
  await screen.findByText(en.errors.unavailable.title, {}, { timeout: 4000 });
  expect(focused().textContent).toBe(en.common.retry);
  choose(button(en.errors.otherChannel));
  screen.getByRole('dialog');
  press(KEY.back);
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 3' });
  expect(screen.queryByText(en.errors.unavailable.title)).toBeNull();
});

it('shows a problem beside the list too', async () => {
  behavior = () => 'refuses';
  answers['https://tv.example.com/live/'] = () => new Response('', { status: 404 });
  await openApp();
  await screen.findByText(en.errors.unavailable.title, {}, { timeout: 5000 });
  expect(focused()).toBe(channels());
});

it('offers another channel, and not another format, for a list without one', async () => {
  behavior = () => 'refuses';
  answers['https://tv.example.com/live/'] = () => new Response('G@@@');
  await watch(0);
  await screen.findByText(en.live.otherFormat, {}, { timeout: 4000 });
  expect(screen.queryByRole('button', { name: en.errors.changeFormat })).toBeNull();
  choose(button(en.common.back));
  await heading('Canal 1');
});

const panel = (user: unknown) => (address: string) => {
  const { pathname, searchParams } = new URL(address);
  const action = searchParams.get('action');
  if (pathname.startsWith('/live')) return Promise.resolve(new Response('G@@@'));
  if (action === 'get_live_streams') {
    return Promise.resolve(json([{ stream_id: 1, name: 'Canal 1', num: 1 }]));
  }
  return Promise.resolve(json(action ? [] : { user_info: user }));
};

it('changes the format of the list when the TV does not play this one', async () => {
  vi.stubGlobal('fetch', panel({ auth: 1, status: 'Active' }));
  behavior = (address) => (address.endsWith('.ts') ? { picture: 50 } : 'refuses');
  const { lists } = await watch(0, painel);
  await screen.findByText(en.errors.format.title, {}, { timeout: 4000 });
  choose(button(en.errors.changeFormat));
  await isPlaying();
  expect(opened[opened.length - 1]).toMatch(/\.ts$/);
  await waitFor(() => expect(lists.getState().profiles[0]?.output).toBe('ts'));
  // Saving it does not open the channel again.
  const { length } = opened;
  await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
  expect(opened).toHaveLength(length);
  await isPlaying();
});

it.each([
  ['the same', () => new Response('G@@@'), en.live.otherFormat],
  ['another problem', () => new Response('', { status: 404 }), en.errors.unavailable.title],
])(
  'leaves the format of the list as it was when the other one gives %s',
  async (_name, answer, text) => {
    const ask = panel({ auth: 1, status: 'Active' });
    vi.stubGlobal('fetch', (address: string) =>
      address.endsWith('.ts') ? Promise.resolve(answer()) : ask(address),
    );
    behavior = () => 'refuses';
    const { lists } = await watch(0, painel);
    const save = vi.spyOn(lists, 'save');
    await screen.findByText(en.errors.format.detail, {}, { timeout: 4000 });
    choose(button(en.errors.changeFormat));
    await screen.findByText(text, {}, { timeout: 6000 });
    expect(screen.queryByRole('button', { name: en.errors.changeFormat })).toBeNull();
    button(en.errors.otherChannel);
    expect(save).not.toHaveBeenCalled();
    expect(lists.getState().profiles[0]?.output).toBe('hls');
  },
  12_000,
);

it('keeps the controls while there is no picture, and lets them go after it', async () => {
  behavior = () => 'hangs';
  await watch(0);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  act(() => void vi.advanceTimersByTime(8000));
  expect(focused()).toBe(button(en.player.channelList));
  behavior = () => ({ picture: 50 });
  press(KEY.up);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  await isPlaying();
  await act(() => vi.advanceTimersByTimeAsync(3500));
  screen.getByRole('group', { name: en.player.dial });
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(screen.queryByRole('group', { name: en.player.dial })).toBeNull();
  // The picture is gone: the controls come back by themselves.
  behavior = () => 'hangs';
  act(() => void document.querySelector('video')?.dispatchEvent(new Event('ended')));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(focused()).toBe(button(en.player.channelList));
  vi.useRealTimers();
});

it('changes channels with the pointer and the wheel of the remote', async () => {
  await watch(0);
  const stationOf = (name: string) =>
    [...document.querySelectorAll('.station')].find((station) =>
      station.textContent.endsWith(name),
    );
  await waitFor(() => expect(stationOf('Canal 3')).toBeDefined());
  // The dial goes around: before the first channel comes the last one.
  await waitFor(() => expect(stationOf('Canal 9')).toBeDefined());
  fireEvent.click(stationOf('Canal 3') as Element);
  await heading('Canal 3');
  const dial = screen.getByRole('group', { name: en.player.dial });
  fireEvent.wheel(dial, { deltaY: -100 });
  await heading('Canal 4');
  fireEvent.wheel(dial, { deltaY: 100 });
  fireEvent.wheel(dial, { deltaY: 0 });
  await heading('Canal 3');
});

it('marks the channel that is playing in the list of the player', async () => {
  await watch(1);
  choose(button(en.player.channelList));
  const marked = () =>
    [...document.querySelectorAll('.channel')].filter((row) => row.querySelector('.icon'));
  await waitFor(() => expect(marked()).toHaveLength(1));
  expect(marked()[0]?.textContent).toContain('Canal 2');
});

describe('a channel of the home in a list from the internet', () => {
  const HOME = 'http://192.168.0.5/2';
  beforeEach(() => {
    answers[LIST] = () =>
      new Response(
        `#EXTM3U\n#EXTINF:-1,Canal 1\n${url(1)}\n#EXTINF:-1,Casa\n${HOME}\n#EXTINF:-1,Canal 3\n${url(3)}\n`,
      );
  });

  it('does not start in the preview, and OK leads to the notice', async () => {
    await openApp();
    await heading('Canal 1');
    press(KEY.down);
    await heading('Casa');
    screen.getByText(en.live.pressOk);
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(opened).toEqual([]);
    press(KEY.ok);
    await screen.findByText(en.live.atHomeDetail);
    expect(opened).toEqual([]);
    choose(button(en.live.watchAnyway));
    await isPlaying();
    expect(opened).toEqual([HOME]);
  });

  it('asks before it plays for who only goes through the channels', async () => {
    await watch(0);
    await isPlaying();
    press(KEY.up);
    await screen.findByText(en.live.atHomeDetail);
    expect(focused()).toBe(button(en.live.watchAnyway));
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(opened).toEqual([url(1)]);
    choose(button(en.live.watchAnyway));
    await isPlaying();
    expect(opened).toEqual([url(1), HOME]);
    // The answer counts for the device, and not only for that time.
    press(KEY.up);
    await heading('Canal 3');
    press(KEY.down);
    await isPlaying();
    expect(screen.queryByText(en.live.atHomeDetail)).toBeNull();
    press(KEY.back);
    press(KEY.back);
    await heading('Casa');
    expect(screen.queryByText(en.live.pressOk)).toBeNull();
  });

  it('asks again when the TV ended the app', async () => {
    await openApp(sala, null);
    const route = await place(1);
    cleanup();
    await open(new Lists(() => Promise.resolve(library)), route);
    await screen.findByText(en.live.atHomeDetail);
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(opened).toEqual([]);
  });
});

it('does not open what the user passes by in the categories', async () => {
  await openApp();
  await heading('Canal 1');
  await isPlaying();
  press(KEY.left);
  const categories = screen.getByRole('listbox', { name: en.common.categories });
  categories.focus();
  press(KEY.down);
  await act(() => new Promise((resolve) => setTimeout(resolve, 1200)));
  expect(opened).toEqual([url(1)]);
});

it('tells apart two audios of the same language', async () => {
  await watch(0);
  await isPlaying();
  const tracks = {
    length: 3,
    0: { enabled: true, language: 'por', label: '' },
    1: { enabled: false, language: 'eng', label: '' },
    2: { enabled: false, language: 'por', label: '' },
  };
  Object.defineProperty(document.querySelector('video'), 'audioTracks', { value: tracks });
  choose(await screen.findByRole('button', { name: en.player.audio }));
  screen.getByRole('radio', { name: `${en.languages.portuguese} (1)` });
  screen.getByRole('radio', { name: `${en.languages.portuguese} (2)` });
  screen.getByRole('radio', { name: en.languages.english });
});

it('leaves the updates for when the picture does not need the network', async () => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  });
  const { lists } = await openApp();
  const guide = vi.spyOn(lists, 'refreshGuide');
  const list = vi.spyOn(lists, 'refresh');
  await heading('Canal 1');
  press(KEY.ok);
  await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
  expect(list).not.toHaveBeenCalled();
  expect(guide).not.toHaveBeenCalled();
  // Who only watches also needs them, some time.
  await act(() => vi.advanceTimersByTimeAsync(2 * HOUR));
  expect(list).toHaveBeenCalledTimes(1);
  guide.mockClear();
  press(KEY.back);
  await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
  expect(guide).toHaveBeenCalled();
  expect(list).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
}, 20_000);

it('leaves the guide for later when a list arrives while a channel plays', async () => {
  const { lists } = await openApp({ ...sala, guide: 'https://tv.example.com/guide.xml' });
  await heading('Canal 1');
  press(KEY.ok);
  const guide = vi.spyOn(lists, 'refreshGuide');
  await act(async () => void (await lists.update('sala')));
  expect(guide).not.toHaveBeenCalled();
});

it('takes the user to the list when the password changed', async () => {
  vi.stubGlobal('fetch', panel({ auth: 1, status: 'Active' }));
  await openApp(painel);
  await heading('Canal 1');
  behavior = () => 'refuses';
  vi.stubGlobal('fetch', panel({ auth: 0 }));
  press(KEY.ok);
  await screen.findByText(en.errors.credentials.title, {}, { timeout: 4000 });
  choose(button(en.errors.editList));
  expect((screen.getByDisplayValue('Painel') as HTMLInputElement).value).toBe('Painel');
  expect(document.body.textContent).not.toContain('/live/demo');
});

it('offers the audio only when there is more than one', async () => {
  await watch(0);
  await isPlaying();
  expect(screen.queryByRole('button', { name: en.player.audio })).toBeNull();
  const tracks = {
    length: 3,
    0: { enabled: true, language: 'por', label: '' },
    1: { enabled: false, language: 'en-US', label: '' },
    2: { enabled: false, language: '', label: '' },
  };
  Object.defineProperty(document.querySelector('video'), 'audioTracks', { value: tracks });
  choose(await screen.findByRole('button', { name: en.player.audio }));
  expect(focused()).toBe(screen.getByRole('radio', { name: en.languages.portuguese }));
  screen.getByRole('radio', { name: 'Audio 3' });
  choose(screen.getByRole('radio', { name: en.languages.english }));
  expect(tracks[1].enabled).toBe(true);
  expect(tracks[0].enabled).toBe(false);
  expect(
    screen.getByRole('radio', { name: en.languages.english }).getAttribute('aria-checked'),
  ).toBe('true');
});

it('stays on the same channel when an update puts others before it', async () => {
  const { lists } = await openApp();
  await heading('Canal 1');
  for (let step = 0; step < 4; step += 1) press(KEY.down);
  await heading('Canal 5');
  await isPlaying();
  answers[LIST] = () => new Response(m3u(['Novo A', 'Novo B', ...NAMES]));
  await act(async () => void (await lists.update('sala')));
  await waitFor(() =>
    expect(within(channels()).getByRole('option', { selected: true }).textContent).toBe(
      '7C5Canal 5',
    ),
  );
  await heading('Canal 5');
  press(KEY.ok);
  answers[LIST] = () => new Response(m3u(['Novo C', 'Novo A', 'Novo B', ...NAMES]));
  await act(async () => void (await lists.update('sala')));
  await waitFor(() =>
    expect(document.querySelector('.station--current')?.textContent).toBe('8Canal 5'),
  );
  expect(opened).toEqual([url(5)]);
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 6' });
});

it('goes on with a channel that left the list, until the user changes it', async () => {
  const { lists } = await watch(4);
  await isPlaying();
  answers[LIST] = () => new Response(m3u(NAMES.filter((name) => name !== 'Canal 5')));
  await act(async () => void (await lists.update('sala')));
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  screen.getByRole('heading', { name: 'Canal 5' });
  expect(opened).toEqual([url(5)]);
  // The next one took its place.
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 6' });
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 7' });
});

it('leaves the player when the list has no channel any more', async () => {
  const { lists } = await watch(0);
  await act(() => lists.remove('sala'));
  await screen.findByText(en.lists.none);
});

it('stops in the background and comes back to the present', async () => {
  await watch(0);
  await isPlaying();
  setHidden(true);
  expect(document.querySelector('video')?.hasAttribute('src')).toBe(false);
  setHidden(false);
  await isPlaying();
  expect(opened).toEqual([url(1), url(1)]);
});

it('goes back to the channel on the screen when the TV ended the app', async () => {
  const { database } = await watch(0);
  press(KEY.up);
  await screen.findByRole('heading', { name: 'Canal 2' });
  await isPlaying();
  setHidden(true);
  cleanup();
  library.close();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  await openApp(sala, null, database);
  await screen.findByRole('group', { name: en.player.dial });
  await screen.findByRole('heading', { name: 'Canal 2' });
  press(KEY.back);
  await heading('Canal 2');
});

it('starts from Home when a channel ended the app twice', async () => {
  const { database } = await watch(2);
  const fall = () => {
    setHidden(true);
    cleanup();
    library.close();
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  };
  fall();
  // Nobody said goodbye: the app fell while the channel opened.
  writeSetting('opening', '1');
  behavior = () => 'hangs';
  await openApp(sala, null, database);
  await screen.findByRole('heading', { name: 'Canal 3' });
  await waitFor(() => expect(readSetting('opening')).toBe('2'));
  fall();
  writeSetting('opening', '2');
  await openApp(sala, null, database);
  await screen.findByText(en.home.firstTitle);
  expect(readSetting('opening')).toBeNull();
  choose(button(en.home.openGuide));
  await heading('Canal 1');
});

it('marks a channel that opens, until it is known to be safe', async () => {
  behavior = () => 'hangs';
  await watch(0);
  await waitFor(() => expect(readSetting('opening')).toBe('1'));
  press(KEY.back);
  fireEvent.click(button(en.menu.settings));
  await waitFor(() => expect(readSetting('opening')).toBeNull());
});

it('opens live TV on the last channel, on another day', async () => {
  const { database } = await watch(3);
  cleanup();
  library.close();
  writeSetting('session', null);
  await openApp(sala, { screen: 'live' }, database);
  await heading('Canal 4');
});

it('shows what is on, how far it is and what comes next', async () => {
  const guide = 'https://tv.example.com/guide.xml';
  const time = (at: number) =>
    `${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
  const start = Math.floor(Date.now() / 60_000) * 60_000 - HOUR / 2;
  const items = ['Jornal', 'Novela', 'Filme', 'Reprise'].map(
    (title, index) =>
      `<programme start="${time(start + index * HOUR)}" stop="${time(start + (index + 1) * HOUR)}" channel="c1"><title>${title}</title><desc>Sobre ${title}</desc></programme>`,
  );
  answers[guide] = () =>
    new Response(
      `<tv><channel id="c1"><display-name>Canal 1</display-name></channel>${items.join('')}</tv>`,
    );
  const { lists } = await openApp({ ...sala, guide });
  act(() => lists.refreshGuide());
  await heading('Jornal');
  screen.getByText('Sobre Jornal');
  screen.getByText('Novela');
  // The description takes the place of a second one.
  expect(screen.queryByText('Filme')).toBeNull();
  const [bar] = screen.getAllByRole('progressbar', { name: en.live.progress });
  expect(Number(bar?.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(49);
  press(KEY.ok);
  await screen.findByRole('heading', { name: 'Jornal' });
  screen.getByText(/^Canal 1 · until /);
});

it('opens straight on a channel that is far in the list', async () => {
  answers[LIST] = () => new Response(m3u(Array.from({ length: 3000 }, (_, i) => `Longe ${i + 1}`)));
  await openApp(sala, null);
  const route = await place(2500);
  cleanup();
  await open(new Lists(() => Promise.resolve(library)), route);
  await screen.findByRole('heading', { name: /^Longe / });
  const [far] = await (async () => {
    const catalog = await library.catalog('sala');
    return (await catalog?.items('channels', null, 2500, 1)) ?? [];
  })();
  screen.getByRole('heading', { name: far?.name ?? '' });
  await waitFor(() => expect(opened).toEqual([far?.url]));
});

it('puts the focus on the channels when the first download ends', async () => {
  let release: ((response: Response) => void) | null = null;
  answers[LIST] = () => new Promise((resolve) => (release = resolve));
  library = await Library.open({
    name: `live-${(databases += 1)}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  await library.saveProfile(sala);
  const lists = new Lists(() => Promise.resolve(library));
  await open(lists, { screen: 'live' });
  await screen.findByText(en.lists.notDownloaded);
  act(() => lists.refresh());
  await screen.findByText(en.lists.follow);
  expect(focused()).toBe(button(en.lists.follow));
  const send = await waitFor(() => {
    expect(release).not.toBeNull();
    return release as unknown as (response: Response) => void;
  });
  send(new Response(m3u(NAMES)));
  await heading('Canal 1');
  expect(focused()).toBe(channels());
});
