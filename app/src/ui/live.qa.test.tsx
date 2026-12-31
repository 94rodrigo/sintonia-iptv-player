import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { localWorker, m3uProfile } from '../data/testing';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import { stubMedia, type Behavior } from '../player/testing';
import { forgetChannel } from '../state/lastChannel';
import { Lists } from '../state/lists';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything } from './testing';

const HOUR = 3_600_000;
const LIST = 'https://tv.example.com/list.m3u';
const GUIDE = 'https://tv.example.com/guide.xml';
const sala = m3uProfile(LIST, { id: 'sala', name: 'Sala', guide: '' });

const url = (name: string) =>
  `https://tv.example.com/live/${name.toLowerCase().replace(/\s/g, '-')}.m3u8`;
const m3u = (names: readonly string[], group = 'Geral') =>
  '#EXTM3U\n' +
  names.map((name) => `#EXTINF:-1 group-title="${group}",${name}\n${url(name)}\n`).join('');
const NAMES = Array.from({ length: 12 }, (_, index) => `Canal ${index + 1}`);

let behavior: (address: string) => Behavior;
let opened: string[];
let answers: Record<string, () => Response>;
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
    const answer = answers[address];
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
  const database = name || `live-qa-${databases}`;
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
const chosen = () => within(channels()).getByRole('option', { selected: true }).textContent;
const video = () => document.querySelector('video') as HTMLVideoElement;
const isPlaying = () =>
  waitFor(() => expect(video().className).toContain('video--on'), { timeout: 3000 });
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const update = (lists: Lists) => act(async () => void (await lists.update('sala')));
const isWatching = () => screen.queryByRole('group', { name: en.player.dial }) !== null;

/** The whole screen, on a channel of the list. */
async function watch(index: number, names: readonly string[] = NAMES) {
  const result = await openApp();
  await heading(names[0] ?? '');
  for (let step = 0; step < index; step += 1) press(KEY.down);
  await heading(names[index] ?? '');
  press(KEY.ok);
  expect(isWatching()).toBe(true);
  return result;
}

describe('an update of the list', () => {
  it('keeps the channel beside the list when it moves up and the list gets shorter', async () => {
    const { lists } = await openApp();
    await heading('Canal 1');
    for (let step = 0; step < 10; step += 1) press(KEY.down);
    await heading('Canal 11');
    await isPlaying();
    answers[LIST] = () => new Response(m3u(NAMES.slice(3)));
    await update(lists);
    await pause(300);
    expect(chosen()).toContain('Canal 11');
  });

  it('keeps the channel beside the list when its category changes name', async () => {
    const { lists } = await openApp();
    await heading('Canal 1');
    screen.getByRole('listbox', { name: en.common.categories }).focus();
    press(KEY.down);
    await heading('Canal 1');
    channels().focus();
    for (let step = 0; step < 4; step += 1) press(KEY.down);
    await heading('Canal 5');
    answers[LIST] = () => new Response(m3u(NAMES, 'Outro nome'));
    await update(lists);
    await pause(300);
    expect(chosen()).toContain('Canal 5');
  });

  it('keeps the channel on the whole screen when its category changes name', async () => {
    const { lists } = await openApp();
    await heading('Canal 1');
    screen.getByRole('listbox', { name: en.common.categories }).focus();
    press(KEY.down);
    await heading('Canal 1');
    channels().focus();
    press(KEY.down);
    await heading('Canal 2');
    press(KEY.ok);
    await isPlaying();
    answers[LIST] = () => new Response(m3u(['Novo', ...NAMES], 'Outro nome'));
    await update(lists);
    await pause(300);
    await heading('Canal 2');
    expect(opened).toEqual([url('Canal 2')]);
    press(KEY.up);
    await heading('Canal 3');
  });

  it('opens the channel that took the place of one that left the list', async () => {
    const { lists } = await watch(4);
    await isPlaying();
    answers[LIST] = () => new Response(m3u(NAMES.filter((name) => name !== 'Canal 5')));
    await update(lists);
    await pause(200);
    await heading('Canal 5');
    choose(button(en.player.channelList));
    const panel = screen.getByRole('dialog');
    await waitFor(() =>
      expect(within(panel).getByRole('option', { selected: true }).textContent).toContain(
        'Canal 6',
      ),
    );
    press(KEY.ok);
    await heading('Canal 6');
    await waitFor(() => expect(opened[opened.length - 1]).toBe(url('Canal 6')));
  });

  it('shows some channel after the TV ends the app on one that left the list', async () => {
    const { lists, database } = await watch(4);
    await isPlaying();
    answers[LIST] = () => new Response(m3u(NAMES.filter((name) => name !== 'Canal 5')));
    await update(lists);
    await pause(200);
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    cleanup();
    library.close();
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    opened.length = 0;
    await openApp(sala, null, database);
    await screen.findByRole('group', { name: en.player.dial });
    await waitFor(() => expect(opened).toHaveLength(1), { timeout: 3000 });
  });
});

describe('a change of the lists on the whole screen', () => {
  it('does not open the channel again when only the name of the list changes', async () => {
    const { lists } = await watch(1);
    await isPlaying();
    await act(() => lists.save({ ...sala, name: 'Outro nome' }));
    await pause(700);
    expect(opened).toEqual([url('Canal 2')]);
    await heading('Canal 2');
  });

  it('lets go of the channel when another list takes the place of this one', async () => {
    const other = 'https://tv.example.com/other.m3u';
    answers[other] = () => new Response(m3u(['Vizinho 1', 'Vizinho 2']));
    const { lists } = await watch(1);
    await isPlaying();
    await act(() => lists.save(m3uProfile(other, { id: 'outra', name: 'Outra', guide: '' })));
    await act(async () => void (await lists.update('outra')));
    expect(isWatching()).toBe(true);
    await act(() => lists.use('outra'));
    await heading('Vizinho 1');
    expect(isWatching()).toBe(false);
    expect(focused()).toBe(channels());
    await waitFor(() => expect(opened).toEqual([url('Canal 2'), url('Vizinho 1')]), {
      timeout: 3000,
    });
  });

  it('lets go of the channel when the address of the list changes', async () => {
    const { lists } = await watch(1);
    await isPlaying();
    await act(() => lists.save({ ...sala, address: 'https://tv.example.com/new.m3u' }));
    await screen.findByText(en.lists.notDownloaded);
    await waitFor(() => expect(video().hasAttribute('src')).toBe(false));
    expect(focused()).not.toBe(document.body);
  });
});

describe('panels of the player', () => {
  it('opens the channels on the one that is playing, every time', async () => {
    await watch(0);
    choose(button(en.player.channelList));
    for (let step = 0; step < 5; step += 1) press(KEY.down);
    press(KEY.back);
    choose(button(en.player.channelList));
    const panel = screen.getByRole('dialog');
    const selected = () => within(panel).getByRole('option', { selected: true }).textContent;
    await waitFor(() => expect(selected()).not.toBe(''));
    expect(selected()).toContain('Canal 1');
  });

  it('keeps the focus when the stream falls with the audio open', async () => {
    await watch(0);
    await isPlaying();
    Object.defineProperty(video(), 'audioTracks', {
      value: {
        length: 2,
        0: { enabled: true, language: 'por', label: '' },
        1: { enabled: false, language: 'eng', label: '' },
      },
    });
    choose(await screen.findByRole('button', { name: en.player.audio }));
    act(() => void video().dispatchEvent(new Event('ended')));
    await pause(50);
    expect(focused()).not.toBe(document.body);
    await isPlaying();
    await pause(400);
    expect(focused()).not.toBe(document.body);
  });

  it('names the neighbours after the user looks far in the list and gives up', async () => {
    const names = Array.from({ length: 900 }, (_, index) => `Longe ${index + 1}`);
    answers[LIST] = () => new Response(m3u(names));
    await watch(0, names);
    choose(button(en.player.channelList));
    for (let step = 0; step < 100; step += 1) {
      press(KEY.channelDown);
      if (step % 5 === 0) await pause(5);
    }
    press(KEY.back);
    await pause(200);
    const stations = [...document.querySelectorAll('.station__name')];
    // Before the first channel comes the last one.
    expect(stations.map(({ textContent }) => textContent)).toEqual([
      ...names.slice(-5),
      ...names.slice(0, 6),
    ]);
  });
});

describe('small and strange lists', () => {
  it('stays on the only channel, without opening it again', async () => {
    answers[LIST] = () => new Response(m3u(['Sozinho']));
    await watch(0, ['Sozinho']);
    await isPlaying();
    for (const key of [KEY.up, KEY.down, KEY.channelUp, KEY.channelDown]) press(key);
    await pause(700);
    await heading('Sozinho');
    expect(opened).toEqual([url('Sozinho')]);
  });

  it('goes between channels with the same name and the same address', async () => {
    const same = `${url('Um')}\n`;
    answers[LIST] = () =>
      new Response(
        `#EXTM3U\n#EXTINF:-1,Um\n${same}#EXTINF:-1,Um\n${same}#EXTINF:-1,Outro\n${same}`,
      );
    await watch(0, ['Um']);
    await isPlaying();
    press(KEY.up);
    press(KEY.up);
    await heading('Outro');
    press(KEY.up);
    await heading('Um');
    expect(opened).toEqual([url('Um')]);
  });

  it('opens only the last channel when the key is held', async () => {
    await watch(0);
    await isPlaying();
    for (let step = 0; step < 6; step += 1) press(KEY.up, { repeat: step > 0 });
    fireEvent.keyUp(focused(), { keyCode: KEY.up });
    await heading('Canal 7');
    await waitFor(() => expect(opened[opened.length - 1]).toBe(url('Canal 7')), { timeout: 3000 });
    expect(opened.length).toBeLessThanOrEqual(3);
  });

  it('opens one screen when OK is held', async () => {
    await openApp();
    await heading('Canal 1');
    for (let step = 0; step < 10; step += 1) {
      fireEvent.keyDown(focused(), { keyCode: KEY.ok, repeat: step > 0 });
    }
    fireEvent.keyUp(focused(), { keyCode: KEY.ok });
    expect(screen.queryByRole('dialog')).toBeNull();
    press(KEY.back);
    await heading('Canal 1');
    expect(isWatching()).toBe(false);
  });
});

describe('storage', () => {
  it('comes back to the channel on the screen when nothing can be saved', async () => {
    await watch(0);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    press(KEY.up);
    press(KEY.up);
    await heading('Canal 3');
    press(KEY.back);
    await pause(200);
    expect(chosen()).toContain('Canal 3');
  });

  it.each([
    ['broken text', '{"list":'],
    ['another type', '[1,2]'],
    ['a place before the start', JSON.stringify({ index: -9 })],
    ['a place after the end', JSON.stringify({ index: 1e15 })],
    ['a category that is gone', JSON.stringify({ category: '__proto__' })],
  ])('opens live TV with %s in the last channel', async (_, saved) => {
    const base = { list: 'sala', id: 'x', index: 0, generation: 1, category: null, at: 1 };
    const isObject = saved.startsWith('{') && saved.endsWith('}');
    writeSetting(
      'channel',
      isObject ? JSON.stringify({ ...base, ...(JSON.parse(saved) as object) }) : saved,
    );
    await openApp();
    await isPlaying();
    expect(focused()).toBe(channels());
  });
});

describe('the guide', () => {
  const time = (at: number) =>
    `${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
  const programme = (title: string, start: number, stop: number) =>
    `<programme start="${time(start)}" stop="${time(stop)}" channel="c"><title>${title}</title></programme>`;
  const withGuide = async (programmes: string) => {
    answers[GUIDE] = () =>
      new Response(
        `<tv><channel id="c"><display-name>Canal 1</display-name></channel>${programmes}</tv>`,
      );
    const { lists } = await openApp({ ...sala, guide: GUIDE });
    act(() => lists.refreshGuide());
    await waitFor(() => expect(lists.getState().guide).not.toBeNull());
  };
  const minute = () => Math.floor(Date.now() / 60_000) * 60_000;

  it('does not repeat a programme that the guide has twice', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const start = minute();
    const next = programme('Novela', start + HOUR, start + 2 * HOUR);
    await withGuide(programme('Jornal', start - HOUR, start + HOUR) + next + next);
    await heading('Jornal');
    expect(screen.getAllByText('Novela')).toHaveLength(1);
    expect(complain).not.toHaveBeenCalled();
  });

  it('goes to the next programme when the clock turns', async () => {
    const start = minute();
    await withGuide(
      programme('Jornal', start - HOUR, start + HOUR) +
        programme('Novela', start + HOUR, start + 2 * HOUR),
    );
    await heading('Jornal');
    vi.spyOn(Date, 'now').mockReturnValue(start + HOUR + 1000);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await heading('Novela');
    vi.spyOn(Date, 'now').mockReturnValue(start + 3 * HOUR);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await heading('Canal 1');
  });
});

describe('any order of keys', () => {
  const KEYS = [KEY.up, KEY.down, KEY.left, KEY.right, KEY.ok, KEY.back, KEY.channelUp, KEY.play];
  it.each([1, 2, 3, 4])('never loses the focus (seed %i)', async (seed) => {
    let state = seed * 7919;
    const below = (limit: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
      return Math.floor((state / 0x7fffffff) * limit);
    };
    behavior = () => (below(4) === 0 ? 'refuses' : { picture: 20 });
    const { lists } = await openApp();
    await heading('Canal 1');
    for (let step = 0; step < 150; step += 1) {
      const key = KEYS[below(KEYS.length)] ?? KEY.ok;
      const target = focused();
      const isFree = fireEvent.keyDown(target, { keyCode: key });
      const isMenu = target.closest('nav') !== null;
      // The browser turns OK on a button into a click. The menu leads elsewhere.
      if (key === KEY.ok && isFree && target instanceof HTMLButtonElement && !isMenu) {
        fireEvent.click(target);
      }
      fireEvent.keyUp(focused(), { keyCode: key });
      if (step % 40 === 39) {
        const names = NAMES.filter(() => below(4) > 0);
        answers[LIST] = () => new Response(m3u(['Fixo', ...names]));
        await update(lists);
      }
      await pause(below(30));
      expect(focused(), `after step ${step}, key ${key}`).not.toBe(document.body);
      expect(document.querySelectorAll('video')).toHaveLength(1);
    }
  });
});

// `npm run tv:measure` tells a preview from a channel by this, and a missing one is a preview.
it('says to the measure what is on the whole screen, and nothing beside the list', async () => {
  const watching = () =>
    document.querySelector('[data-watching]')?.getAttribute('data-watching') ?? null;
  await watch(2);
  expect(watching()).toBe('channel');
  await isPlaying();
  press(KEY.channelUp);
  await waitFor(() => expect(video().className).not.toContain('video--on'));
  await isPlaying();
  expect(watching()).toBe('channel');
  // The first one only puts the controls away.
  press(KEY.back);
  press(KEY.back);
  await waitFor(channels);
  expect(watching()).toBeNull();
});
