import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { version } from '../../package.json';
import { CatalogReader } from '../data/catalogReader';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { localWorker, m3uProfile, xtreamProfile } from '../data/testing';
import type { Items } from '../domain/catalog';
import type { Profile } from '../domain/profile';
import { createI18n } from '../i18n';
import en from '../i18n/en.json';
import pt from '../i18n/pt-BR.json';
import { KEY } from '../platform/keys';
import { stubMedia, type Behavior } from '../player/testing';
import { forgetChannel } from '../state/lastChannel';
import { Lists } from '../state/lists';
import { App } from './App';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything, type, noSubtitles } from './testing';

const LIST = 'https://tv.example.com/list.m3u';
const PANEL = 'https://panel.example.com';
const sala = m3uProfile(LIST, { id: 'sala', name: 'Sala' });
const casa = m3uProfile('https://tv.example.com/other.m3u', { id: 'casa', name: 'Casa' });
const painel = xtreamProfile(PANEL, { id: 'painel', name: 'Painel' });

const json = (body: unknown) => new Response(JSON.stringify(body));
const line = (name: string, path: string) =>
  `#EXTINF:-1 group-title="Geral",${name}\nhttps://tv.example.com${path}\n`;
const film = (number: number, user = 'ana') =>
  line(`Filme ${number}`, `/movie/${user}/segredo/${number}.mp4`);
const chapter = (season: number, number: number, user = 'ana') =>
  line(
    `Novela S${String(season).padStart(2, '0')}E${String(number).padStart(2, '0')}`,
    `/series/${user}/segredo/${season}${number}.mkv`,
  );
const m3u = (lines: readonly string[]) => () => new Response(`#EXTM3U\n${lines.join('')}`);

/** What each address answers. In the panel, the name of the action. */
let answers: Record<string, () => Response | Promise<Response>>;
let behavior: (address: string) => Behavior;
let opened: string[];
let library: Library;
let databases = 0;

beforeEach(() => {
  showEverything();
  localStorage.clear();
  ['sala', 'casa', 'painel'].forEach(forgetChannel);
  writeSetting('language', 'en');
  behavior = () => ({ picture: 20, duration: 6000 });
  opened = stubMedia((address) => behavior(address));
  answers = {
    [LIST]: m3u([1, 2, 3].map((number) => film(number))),
    [casa.address]: m3u([film(1)]),
    account: () => json({ user_info: { auth: 1, status: 'Active' } }),
    get_live_streams: () => json([{ stream_id: 1, name: 'Canal 1', category_id: '1' }]),
    get_vod_streams: () =>
      json([1, 2, 3].map((id) => ({ stream_id: id, name: `Filme ${id}`, category_id: '1' }))),
    get_series: () => json([{ series_id: 9, name: 'Novela', category_id: '1' }]),
    get_vod_info: () => json({ info: { plot: 'Era uma vez' } }),
    get_series_info: () => json({ info: {}, episodes: { 1: [{ id: '11', episode_num: 1 }] } }),
    get_live_categories: () => json([{ category_id: '1', category_name: 'Geral' }]),
    get_vod_categories: () => json([{ category_id: '1', category_name: 'Geral' }]),
    get_series_categories: () => json([{ category_id: '1', category_name: 'Geral' }]),
    get_short_epg: () => json({ epg_listings: [] }),
  };
  vi.stubGlobal('fetch', async (address: string) => {
    const isPanel = address.startsWith(PANEL);
    const action = isPanel ? (new URL(address).searchParams.get('action') ?? 'account') : null;
    const answer = answers[action ?? address];
    if (!answer) throw new TypeError('Failed to fetch');
    return answer();
  });
});

afterEach(() => {
  cleanup();
  library.close();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  vi.unstubAllGlobals();
});

async function openApp(start: Route | null, profiles: readonly Profile[] = [sala], name = '') {
  databases += 1;
  const database = name || `titles-qa-ui-${databases}`;
  library = await Library.open({
    name: database,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  for (const profile of profiles) {
    await library.saveProfile(profile);
    if (!(await library.catalog(profile.id))) await library.importCatalog(profile);
  }
  const lists = new Lists(() => Promise.resolve(library));
  await open(lists, start ?? undefined);
  await waitFor(() => expect(lists.getState().status).toBe('ready'));
  return { lists, database };
}

const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const video = () => document.querySelector('video') as HTMLVideoElement;
const isPlaying = () =>
  waitFor(() => expect(video().className).toContain('video--on'), { timeout: 3000 });
const time = () => screen.getByRole('slider').getAttribute('aria-valuetext');
const update = (lists: Lists, id = 'sala') => act(async () => void (await lists.update(id)));
const hide = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};
const hasFocus = () => expect(focused()).not.toBe(document.body);

/** The page of the first title of the list, as the user gets there. */
async function openTitle(kind: 'movies' | 'series', profiles: readonly Profile[] = [sala]) {
  const app = await openApp({ screen: kind }, profiles);
  const name = kind === 'movies' ? 'Filme 1' : 'Novela';
  await screen.findByText(name);
  screen.getByRole('listbox', { name: en.menu[kind] }).focus();
  press(KEY.ok);
  await screen.findByRole('heading', { name });
  return app;
}

async function watchFilm(profiles?: readonly Profile[]) {
  const app = await openTitle('movies', profiles);
  choose(button(en.title.watch));
  await isPlaying();
  return app;
}

/** Until the TV gets there, and the place is written down by a pause. */
async function moveTo(seconds: number) {
  screen.getByRole('slider').focus();
  for (let at = 0; at < seconds; at += 30) press(KEY.right, { repeat: true });
  await waitFor(() => expect(video().currentTime).toBeGreaterThanOrEqual(seconds), {
    timeout: 3000,
  });
  await pause(500);
}

describe('a panel that answers badly', () => {
  const GARBAGE: [string, () => Response | Promise<Response>][] = [
    ['nothing', () => new Response('')],
    ['a page', () => new Response('<html><body>Error</body></html>')],
    ['null', () => json(null)],
    ['an empty list', () => json([])],
    ['a refusal', () => new Response('', { status: 403 })],
    ['fields of other types', () => json({ info: [7], episodes: { 1: [null, 7, { id: {} }] } })],
    ['a text that ends in the middle', () => new Response('{"info":{"plot":"Era')],
  ];

  it.each(GARBAGE)('plays a film whose details are %s', async (_, answer) => {
    answers['get_vod_info'] = answer;
    await watchFilm([painel]);
    expect(opened[0]).toBe(`${PANEL}/movie/demo/demo/1.mp4`);
  });

  it.each(GARBAGE)('says something when the episodes are %s', async (_, answer) => {
    answers['get_series_info'] = answer;
    await openTitle('series', [painel]);
    await waitFor(() =>
      expect(document.querySelector('.episodes__none')?.textContent).toBeTruthy(),
    );
    await waitFor(hasFocus);
    press(KEY.back);
    await screen.findByRole('listbox', { name: en.menu.series });
    hasFocus();
  });

  it('plays the film while the details are on their way', async () => {
    answers['get_vod_info'] = () => new Promise(() => undefined);
    await watchFilm([painel]);
    press(KEY.back);
    press(KEY.back);
    await screen.findByRole('button', { name: en.title.watch });
    hasFocus();
  });

  it('keeps the focus when trying again brings the episodes, or another failure', async () => {
    answers['get_series_info'] = () => new Response('', { status: 503 });
    await openTitle('series', [painel]);
    for (let time = 0; time < 3; time += 1) {
      choose(await screen.findByRole('button', { name: en.common.retry }));
      await waitFor(hasFocus);
    }
    answers['get_series_info'] = () => json({ episodes: { 1: [{ id: '1', episode_num: 1 }] } });
    choose(await screen.findByRole('button', { name: en.common.retry }));
    await screen.findByRole('button', { name: 'Watch S1 E1' });
    await waitFor(hasFocus);
  });

  it('shows nothing of the account in any message', async () => {
    const secret = xtreamProfile(PANEL, { id: 'painel', username: 'joao', password: 'segredinho' });
    answers['get_series_info'] = () => new Response('', { status: 500 });
    await openTitle('series', [secret]);
    await screen.findByText(en.title.noAnswer);
    expect(document.body.innerHTML).not.toMatch(/segredinho|joao/);
  });
});

describe('strange series', () => {
  const episodes = (all: unknown) => {
    answers['get_series_info'] = () => json({ info: {}, episodes: all });
  };

  it('has no button to watch a series without episodes, and keeps the focus', async () => {
    episodes([]);
    await openTitle('series', [painel]);
    await screen.findByText(en.title.noEpisodes);
    await waitFor(() => expect(focused().textContent).toBe(en.common.favorite));
    expect(screen.queryByRole('button', { name: /^Watch/ })).toBeNull();
  });

  it('puts the seasons in order, with the specials at the end', async () => {
    episodes({
      10: [{ id: 'a', episode_num: 1 }],
      0: [{ id: 'b', episode_num: 1 }],
      2: [
        { id: 'c', episode_num: 2 },
        { id: 'd', episode_num: 1 },
      ],
    });
    await openTitle('series', [painel]);
    await screen.findByRole('button', { name: 'Watch S2 E1' });
    const seasons = within(screen.getByRole('listbox', { name: en.title.seasons }));
    expect(seasons.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      'Season 2',
      'Season 10',
      en.title.specials,
    ]);
  });

  it('draws only what fits of two thousand episodes, and plays the last one', async () => {
    episodes({
      1: Array.from({ length: 2000 }, (_, index) => ({
        id: `${index + 1}`,
        episode_num: index + 1,
      })),
    });
    await openTitle('series', [painel]);
    const list = await screen.findByRole('listbox', { name: en.title.episodes });
    list.focus();
    for (let step = 0; step < 340; step += 1) press(KEY.channelDown, { repeat: true });
    expect(within(list).getAllByRole('option').length).toBeLessThan(12);
    press(KEY.ok);
    await screen.findByText('S1 E2000');
    await waitFor(() => expect(opened[0]).toContain('/2000.mp4'));
  });

  it('plays the one that was chosen among episodes with the same number', async () => {
    episodes({
      1: [
        { id: 'dub', episode_num: 1, title: 'Dublado' },
        { id: 'sub', episode_num: 1, title: 'Legendado' },
      ],
    });
    await openTitle('series', [painel]);
    const list = await screen.findByRole('listbox', { name: en.title.episodes });
    list.focus();
    press(KEY.down);
    press(KEY.ok);
    await waitFor(() => expect(opened[0]).toContain('/sub.mp4'));
  });
});

describe('an update of the list', () => {
  it('keeps the page of a film that left the list, with the focus', async () => {
    const { lists } = await openTitle('movies');
    answers[LIST] = m3u([film(2), film(3)]);
    await update(lists);
    await pause(100);
    screen.getByRole('heading', { name: 'Filme 1' });
    hasFocus();
  });

  it('brings the new episodes to the page', async () => {
    answers[LIST] = m3u([chapter(1, 1)]);
    const { lists } = await openTitle('series');
    await screen.findByRole('button', { name: 'Watch S1 E1' });
    answers[LIST] = m3u([film(4), chapter(1, 1), chapter(2, 1)]);
    await update(lists);
    await screen.findByText('Season 2');
    hasFocus();
  });

  it('goes on from the same point when the film gets another address', async () => {
    const { lists } = await watchFilm();
    await moveTo(600);
    answers[LIST] = m3u([film(3, 'bia'), film(1, 'bia')]);
    await update(lists);
    await waitFor(() => expect(opened).toHaveLength(2), { timeout: 3000 });
    expect(opened[1]).toContain('/bia/');
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(599), { timeout: 3000 });
    await isPlaying();
  });

  it('stays paused when the film gets another address', async () => {
    const { lists } = await watchFilm();
    press(KEY.pause);
    await screen.findByRole('button', { name: en.player.play });
    answers[LIST] = m3u([film(1, 'bia')]);
    await update(lists);
    await pause(1200);
    button(en.player.play);
  });

  /** Plays something, which then leaves the list. */
  async function loseWhilePlaying(kind: 'movies' | 'series') {
    answers[LIST] = m3u([kind === 'movies' ? film(1) : chapter(1, 1), film(2)]);
    const { lists } = await openTitle(kind);
    choose(await screen.findByRole('button', { name: /^Watch/ }));
    await isPlaying();
    await moveTo(600);
    press(KEY.pause);
    press(KEY.play);
    expect(lists.getState().marks.watched).toHaveLength(1);
    answers[LIST] = m3u([film(2)]);
    await update(lists);
    await pause(800);
    expect(opened).toHaveLength(1);
    expect(video().getAttribute('src')).toBe(opened[0]);
  }

  it('goes on playing a film that left the list', () => loseWhilePlaying('movies'));

  it('goes on playing an episode that left the list', () => loseWhilePlaying('series'));

  it('says that a favorite film left the list, instead of opening nothing', async () => {
    const { lists } = await openTitle('movies');
    choose(button(en.common.favorite));
    answers[LIST] = m3u([film(2)]);
    await update(lists);
    await pause(100);
    press(KEY.back);
    fireEvent.click(await screen.findByRole('button', { name: en.menu.home }));
    fireEvent.click(await screen.findByRole('button', { name: /Filme 1/ }));
    choose(await screen.findByRole('button', { name: en.title.watch }));
    await screen.findByRole('button', { name: en.common.back }, { timeout: 8000 });
    hasFocus();
    expect(opened.filter((address) => address === '')).toEqual([]);
  }, 12_000);
});

describe('another list', () => {
  it('lets go of the film when its list is deleted', async () => {
    const { lists } = await watchFilm([sala, casa]);
    await moveTo(600);
    await act(() => lists.remove('sala'));
    await screen.findByRole('listbox', { name: en.menu.movies });
    await waitFor(() => expect(video().hasAttribute('src')).toBe(false));
    await waitFor(hasFocus);
    expect(lists.getState().marks.watched).toEqual([]);
    expect(await library.marks('sala')).toEqual([]);
    expect(await library.marks('casa')).toEqual([]);
  });

  it('lets go of the film when the only list is deleted', async () => {
    const { lists } = await watchFilm();
    await act(() => lists.remove('sala'));
    await waitFor(() => expect(video().hasAttribute('src')).toBe(false));
    await waitFor(hasFocus);
    expect(await library.marks('sala')).toEqual([]);
  });

  it('keeps the place of the film when another list comes into use', async () => {
    const { lists } = await watchFilm([sala, casa]);
    await moveTo(600);
    press(KEY.pause);
    await act(() => lists.use('casa'));
    expect(lists.getState().marks.watched).toEqual([]);
    await act(() => lists.use('sala'));
    expect(lists.getState().marks.watched[0]?.last.position).toBeGreaterThan(599);
  });
});

describe('the app in the background', () => {
  it('comes back paused, at the same point', async () => {
    const { lists } = await watchFilm();
    await moveTo(600);
    press(KEY.pause);
    await screen.findByRole('button', { name: en.player.play });
    hide(true);
    await waitFor(() => expect(video().hasAttribute('src')).toBe(false));
    expect(lists.getState().marks.watched[0]?.last.position).toBeGreaterThan(599);
    hide(false);
    await pause(900);
    expect(opened).toHaveLength(1);
    expect(time()).toMatch(/^10:0/);
    hasFocus();
    choose(button(en.player.play));
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(599), { timeout: 3000 });
  });

  it('writes down where the user was going when it is hidden on the way', async () => {
    const { lists } = await watchFilm();
    await pause(400);
    screen.getByRole('slider').focus();
    for (let step = 0; step < 20; step += 1) press(KEY.right, { repeat: true });
    hide(true);
    expect(lists.getState().marks.watched[0]?.last.position).toBeCloseTo(600, -1);
  });
});

it('does not lose the place when the TV cannot go back to it after a cut', async () => {
  const { lists } = await watchFilm();
  await moveTo(1800);
  press(KEY.pause);
  press(KEY.play);
  await isPlaying();
  const saved = () => lists.getState().marks.watched[0]?.last.position ?? 0;
  expect(saved()).toBeGreaterThan(1799);
  // From now on, it always stops at the first minute.
  const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  Object.defineProperty(video(), 'currentTime', {
    configurable: true,
    get: () => descriptor?.get?.call(video()) as number,
    set: () => descriptor?.set?.call(video(), 40),
  });
  act(() => void video().dispatchEvent(new Event('error')));
  await waitFor(() => expect(opened).toHaveLength(2), { timeout: 3000 });
  await isPlaying();
  await pause(1000);
  press(KEY.back);
  expect(saved()).toBeGreaterThan(1799);
}, 12_000);

it('comes back from the player at once, even after OK in a hurry', async () => {
  await openTitle('movies');
  const watch = button(en.title.watch);
  for (let time = 0; time < 5; time += 1) fireEvent.click(watch);
  await isPlaying();
  // The first one only sends the controls away.
  press(KEY.back);
  press(KEY.back);
  await screen.findByRole('heading', { name: 'Filme 1' });
  expect(screen.queryByRole('slider')).toBeNull();
});

it('gets Home with many presses of Back, and lets go of the film', async () => {
  await watchFilm();
  press(KEY.back);
  press(KEY.back);
  press(KEY.back);
  await waitFor(() => expect(video().hasAttribute('src')).toBe(false));
  hasFocus();
});

describe('search', () => {
  it('keeps every row when the answer to the previous text comes late', async () => {
    await openApp({ screen: 'search' }, [painel]);
    await screen.findByText(en.search.help);
    const { items } = CatalogReader.prototype;
    let delay = 700;
    vi.spyOn(CatalogReader.prototype, 'items').mockImplementation(async function (
      this: CatalogReader<never>,
      ...given
    ) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      return items.apply(this, given) as never;
    });
    type(en.search.field, 'ca');
    await pause(350);
    delay = 5;
    type(en.search.field, 'canal');
    await pause(1000);
    screen.getByRole('button', { name: 'Canal 1' });
  });

  it('answers only the last text of who types fast', async () => {
    await openApp({ screen: 'search' });
    await screen.findByText(en.search.help);
    for (const text of ['f', 'fi', 'filme', 'filme 2', 'filme 23', 'filme 2']) {
      type(en.search.field, text);
    }
    await screen.findByRole('button', { name: 'Filme 2' });
    expect(screen.queryByRole('button', { name: 'Filme 1' })).toBeNull();
  });

  it('looks in the new list after an update', async () => {
    const { lists } = await openApp({ screen: 'search' });
    await screen.findByText(en.search.help);
    type(en.search.field, 'filme');
    await screen.findByRole('button', { name: 'Filme 1' });
    answers[LIST] = m3u([film(3), film(77)]);
    await update(lists);
    fireEvent.click(await screen.findByRole('button', { name: 'Filme 77' }));
    await screen.findByRole('heading', { name: 'Filme 77' });
  });

  it('opens the right film of results that are older than the list', async () => {
    const { lists } = await openApp({ screen: 'search' });
    await screen.findByText(en.search.help);
    type(en.search.field, 'filme 3');
    const card = await screen.findByRole('button', { name: 'Filme 3' });
    answers[LIST] = m3u([film(8), film(9), film(3), film(1)]);
    const updating = lists.update('sala');
    fireEvent.click(card);
    await act(async () => void (await updating));
    await screen.findByRole('heading', { name: 'Filme 3' });
  });
});

describe('favorite channels', () => {
  const channel = (number: number) => line(`Canal ${number}`, `/live/ana/segredo/${number}.m3u8`);
  const channels = () => screen.getByRole('listbox', { name: en.live.channels });
  const categories = () => screen.getByRole('listbox', { name: en.common.categories });
  const names = () =>
    within(channels())
      .getAllByRole('option')
      .map((row) => row.querySelector('.channel__label')?.textContent);

  /** Live TV, on the favorites, which are the first ones of the list. */
  async function openFavorites(count: number) {
    answers[LIST] = m3u([1, 2, 3, 4].map(channel));
    const app = await openApp({ screen: 'live' });
    const all = (await app.lists.getState().catalog?.items('channels', null, 0, count)) ?? [];
    for (const [index, item] of all.entries()) {
      act(() =>
        app.lists.titles.toggleFavorite('channels', item, { category: null, index, generation: 1 }),
      );
      await pause(2);
    }
    categories().focus();
    press(KEY.up);
    await waitFor(() => expect(names()).toHaveLength(count));
    return app;
  }

  it('takes out only the channel beside the list when OK comes many times', async () => {
    const { lists } = await openFavorites(3);
    const star = await screen.findByRole('button', { name: en.common.unfavorite });
    for (let time = 0; time < 5; time += 1) choose(star);
    const left = () => lists.getState().marks.channels.map(({ item }) => item.name);
    expect(left()).toEqual(['Canal 2', 'Canal 3']);
    expect(focused()).toBe(star);
    choose(star);
    // It comes back to the place that it had.
    expect(left()).toEqual(['Canal 1', 'Canal 2', 'Canal 3']);
  });

  it('says what to do after the last one is taken out, with the focus somewhere', async () => {
    await openFavorites(1);
    choose(await screen.findByRole('button', { name: en.common.unfavorite }));
    await waitFor(hasFocus);
    categories().focus();
    press(KEY.down);
    press(KEY.up);
    await screen.findByText(en.favorites.channels.none);
    hasFocus();
  });

  it('still offers in Home the last channel, which left the favorites', async () => {
    const { lists } = await openFavorites(2);
    channels().focus();
    press(KEY.ok);
    await isPlaying();
    press(KEY.back);
    press(KEY.back);
    const [last] = lists.getState().marks.channels;
    if (!last) throw new Error('no favorite');
    act(() => lists.titles.toggleFavorite('channels', last.item, last.origin));
    fireEvent.click(screen.getByRole('button', { name: en.menu.home }));
    await pause(300);
    button(en.home.watchChannel);
  });
});

it('opens or explains a film that left the list while its page was open', async () => {
  const { lists } = await openTitle('movies');
  answers[LIST] = m3u([film(2)]);
  await update(lists);
  await pause(100);
  choose(button(en.title.watch));
  await pause(300);
  expect(opened.length > 0 || screen.queryByText(en.title.gone) !== null).toBe(true);
  await waitFor(hasFocus);
  press(KEY.back);
  press(KEY.back);
  await screen.findByRole('listbox', { name: en.menu.movies });
  hasFocus();
});

it('keeps the focus when the season in focus leaves the list', async () => {
  answers[LIST] = m3u([chapter(1, 1), chapter(2, 1), chapter(3, 1)]);
  const { lists } = await openTitle('series');
  (await screen.findByRole('listbox', { name: en.title.seasons })).focus();
  press(KEY.down);
  press(KEY.down);
  answers[LIST] = m3u([chapter(1, 1), film(1)]);
  await update(lists);
  await waitFor(() => expect(screen.queryByText('Season 3')).toBeNull());
  await waitFor(hasFocus);
  screen.getByText('Season 1');
});

describe('taking titles away from Home', () => {
  const origin = { category: null, index: 0, generation: 1 };
  type Film = Items['movies'];
  const names = (total: number) =>
    Array.from({ length: total }, (_, index) => `Filme ${index + 1}`);

  /** Home of a list whose films were all left halfway, the first one last. */
  async function openHome(total = 3, profile = sala) {
    answers[LIST] = m3u(names(total).map((_, index) => film(index + 1)));
    const app = await openApp({ screen: 'home' }, [profile]);
    const items = (await app.lists.getState().catalog?.items('movies', null, 0, total)) ?? [];
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    act(() =>
      [...items].reverse().forEach((item) => {
        vi.advanceTimersByTime(1);
        app.lists.titles.noteProgress(
          { list: profile.id, kind: 'movies', item, origin, episode: null },
          { position: 600, duration: 6000 },
        );
      }),
    );
    vi.useRealTimers();
    return { ...app, items };
  }
  const rowOf = (title: string) =>
    screen.getByRole('heading', { name: title }).closest('section') as HTMLElement;
  const cards = () =>
    [...rowOf(en.home.continue).querySelectorAll('.card')].map(
      (card) => card.querySelector('.card__title')?.textContent,
    );
  const panel = () => screen.queryByRole('dialog', { name: en.home.tidy });
  const options = () =>
    within(panel() as HTMLElement)
      .getAllByRole('button')
      .filter((option) => option.classList.contains('option'));
  const openPanel = async () => {
    // The last one ends the row, and with many there is another by the heading.
    const openers = await screen.findAllByRole('button', { name: en.home.tidy });
    choose(openers.pop() as HTMLElement);
  };
  /** What the TV does when Back is pressed at the first screen. */
  const watchExit = () => {
    const platformBack = vi.fn();
    vi.stubGlobal('webOSSystem', { platformBack });
    return platformBack;
  };

  it('has all of them in the panel, and fills the row with the ones that follow', async () => {
    await openHome(25);
    expect(cards()).toEqual([...names(20), en.home.tidy]);
    await openPanel();
    expect(options()).toHaveLength(25);
    expect(focused()).toBe(options()[0]);
    options().slice(0, 6).forEach(choose);
    expect(options()).toHaveLength(25);
    expect(focused()).toBe(options()[5]);
    press(KEY.back);
    expect(cards()).toEqual([...names(25).slice(6), en.home.tidy]);
    expect(focused().textContent).toBe(en.home.tidy);
    expect(focused().className).toContain('card');
  });

  it('puts the focus on what is left when the row goes away', async () => {
    const exit = watchExit();
    const { lists, items } = await openHome(2);
    act(() => lists.titles.toggleFavorite('movies', items[1] as Film, origin));
    await openPanel();
    options().forEach(choose);
    press(KEY.back);
    expect(panel()).toBeNull();
    expect(screen.queryByRole('button', { name: en.home.tidy })).toBeNull();
    await waitFor(() => expect(focused().textContent).toContain('Filme 2'));
    expect(exit).not.toHaveBeenCalled();
    press(KEY.back);
    expect(exit).toHaveBeenCalledOnce();
  });

  it('changes nothing under the user when the list updates behind the panel', async () => {
    const { lists } = await openHome(3);
    await openPanel();
    choose(options()[1] as HTMLElement);
    const before = options();
    answers[LIST] = m3u([film(7, 'bia'), film(3, 'bia'), film(2, 'bia')]);
    await update(lists);
    await waitFor(() => expect(JSON.stringify(lists.getState().marks.watched)).toContain('/bia/'));
    expect(options()).toEqual(before);
    expect(focused()).toBe(before[1]);
    choose(before[2] as HTMLElement);
    press(KEY.back);
    expect(cards()).toEqual(['Filme 1', en.home.tidy]);
  });

  it('survives the end of a title that is in the open panel', async () => {
    const { lists, items } = await openHome(2);
    await openPanel();
    act(() =>
      lists.titles.noteProgress(
        { list: 'sala', kind: 'movies', item: items[0] as Film, origin, episode: null },
        { position: 6000, duration: 6000 },
      ),
    );
    expect(options()).toHaveLength(2);
    choose(options()[0] as HTMLElement);
    expect(lists.titles.watchedOf('movies', (items[0] as Film).id)).toBeUndefined();
    hasFocus();
    press(KEY.back);
    expect(cards()).toEqual(['Filme 2', en.home.tidy]);
    expect(focused()).toBe(button(en.home.tidy));
  });

  it('closes only the panel with Back in a hurry, as soon as each change is drawn', async () => {
    const exit = watchExit();
    await openHome(2);
    const tidy = await screen.findByRole('button', { name: en.home.tidy });
    const seen: string[] = [];
    const watcher = new MutationObserver(() => {
      if (seen.length === 0 && panel()) {
        seen.push('open');
        press(KEY.back);
      } else if (seen.length === 1 && !panel()) {
        seen.push('closed');
        watcher.disconnect();
      }
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    choose(tidy);
    await waitFor(() => expect(seen).toEqual(['open', 'closed']));
    expect(exit).not.toHaveBeenCalled();
    expect(focused()).toBe(tidy);
    press(KEY.back);
    expect(exit).toHaveBeenCalledOnce();
  });

  it('gives Back to the panel, then to the menu, then to the TV', async () => {
    const exit = watchExit();
    await openHome(2);
    await openPanel();
    press(KEY.back);
    act(() => button(en.menu.home).focus());
    press(KEY.back);
    expect(focused()).toBe(button(en.home.tidy));
    choose(focused());
    expect(panel()).not.toBeNull();
    press(KEY.back);
    expect(panel()).toBeNull();
    expect(exit).not.toHaveBeenCalled();
    press(KEY.back);
    expect(exit).toHaveBeenCalledOnce();
  });
});

describe('what the TV kept of the last time', () => {
  const origin = { category: null, index: 0, generation: 1 };
  const restore = (stack: unknown) =>
    writeSetting('session', JSON.stringify({ version, at: Date.now(), stack }));

  it.each([
    ['a text that is a number', { screen: 'search' }, [['query', 7]]],
    ['a memory without names', { screen: 'movies' }, [null]],
    ['a place that is a text', { screen: 'movies' }, [['grid:titles:', 'x']]],
    ['a spot of another kind', { screen: 'movies' }, [['spot:', 7]]],
    ['a season that is a text', { screen: 'series' }, [['season', 'x']]],
  ])('opens some screen, with the focus on it, after %s', async (_, route, memory) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    restore([{ route, focusId: null, memory }]);
    await openApp(null);
    await waitFor(() => expect(screen.queryAllByRole('button').length).toBeGreaterThan(0));
    await waitFor(hasFocus);
  });

  it('finds a film whose place in the list makes no sense', async () => {
    const { lists } = await openApp({ screen: 'movies' });
    await screen.findByText('Filme 2');
    const [item] = (await lists.getState().catalog?.items('movies', null, 1, 1)) ?? [];
    cleanup();
    library.close();
    const place = { ...origin, index: -900 };
    const route = { screen: 'title', list: 'sala', kind: 'movies', id: item?.id, origin: place };
    restore([{ route, focusId: 'none', memory: [] }]);
    await openApp(null, [sala], `titles-qa-ui-${databases}`);
    await screen.findByRole('heading', { name: 'Filme 2' });
    await waitFor(hasFocus);
  });
});

it('speaks Portuguese from the page to the player', async () => {
  library = await Library.open({
    name: 'titles-qa-ui-pt',
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  await library.saveProfile(painel);
  await library.importCatalog(painel);
  const lists = new Lists(() => Promise.resolve(library));
  const route: Route = {
    screen: 'title',
    list: 'painel',
    kind: 'series',
    id: '9',
    origin: { category: null, index: 0, generation: 1 },
  };
  render(
    <I18nextProvider i18n={await createI18n('pt-BR')}>
      <App
        lists={lists}
        subtitles={noSubtitles()}
        start={route}
        openPairing={() => {
          throw new Error('nothing to pair with here');
        }}
      />
    </I18nextProvider>,
  );
  const watch = await screen.findByRole('button', {
    name: pt.title.watchEpisode.replace('{{episode}}', 'T1 E1'),
  });
  screen.getByRole('button', { name: pt.common.favorite });
  fireEvent.click(watch);
  await isPlaying();
  screen.getByRole('button', { name: pt.player.pause });
  // Neither the name of a text nor a gap that was not filled in.
  expect(document.body.textContent).not.toMatch(/\{\{|\b(title|player|common)\.[a-z]/);
});

// `npm run tv:measure` counts by this what a film takes to open.
it('says to the measure that a film is on the whole screen', async () => {
  const watching = () =>
    document.querySelector('[data-watching]')?.getAttribute('data-watching') ?? null;
  await openTitle('movies');
  expect(watching()).toBeNull();
  choose(button(en.title.watch));
  await isPlaying();
  expect(watching()).toBe('title');
  // The first one only puts the controls away.
  press(KEY.back);
  press(KEY.back);
  await screen.findByRole('heading', { name: 'Filme 1' });
  expect(watching()).toBeNull();
});
