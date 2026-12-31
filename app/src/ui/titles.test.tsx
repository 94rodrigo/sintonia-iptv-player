import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockServer } from '../../../mock/server.mjs';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { listen, localWorker, m3uProfile, xtreamProfile } from '../data/testing';
import type { Movie } from '../domain/catalog';
import type { Profile } from '../domain/profile';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import { stubMedia, type Behavior } from '../player/testing';
import { forgetChannel } from '../state/lastChannel';
import { Lists } from '../state/lists';
import type { Route } from './navigation';
import {
  button,
  choose,
  field,
  focused,
  open,
  pointAt,
  press,
  showEverything,
  type,
} from './testing';

let server: Awaited<ReturnType<typeof listen>>;
let painel: Profile;
let sala: Profile;
let behavior: (address: string) => Behavior;
let opened: string[];
let library: Library;
let databases = 0;

beforeAll(async () => {
  server = await listen(createMockServer({ mediaDir: '/nowhere' }));
  painel = xtreamProfile(`${server.base}/panel/40-300-60`, { id: 'painel', name: 'Painel' });
  sala = m3uProfile(`${server.base}/list.m3u?count=2000`, { id: 'sala', name: 'Sala' });
});
afterAll(() => server.close());

beforeEach(() => {
  showEverything();
  localStorage.clear();
  forgetChannel('painel');
  forgetChannel('sala');
  writeSetting('language', 'en');
  behavior = () => ({ picture: 50, duration: 6000 });
  opened = stubMedia((address) => behavior(address));
});

afterEach(() => {
  cleanup();
  library.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openApp(start: Route | null, profile = painel, name = '') {
  databases += 1;
  const database = name || `titles-${databases}`;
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

const origin = { category: null, index: 0, generation: 1 };
async function first(kind: 'movies' | 'series', profile = painel) {
  const catalog = await library.catalog(profile.id);
  const [item] = (await catalog?.items(kind, null, 0, 1)) ?? [];
  catalog?.close();
  if (!item) throw new Error('empty list');
  return item;
}
const grid = (name: string) => screen.findByRole('listbox', { name });
/** Names of the list may have parentheses. */
const containing = (name: string) => (text: string) => text.includes(name);
const time = () => screen.getByRole('slider').getAttribute('aria-valuetext');
const video = () => document.querySelector('video') as HTMLVideoElement;
const isPlaying = () =>
  waitFor(() => expect(video().className).toContain('video--on'), { timeout: 3000 });

/** From the grid to the page of the first title. */
async function openTitle(kind: 'movies' | 'series', profile = painel) {
  const app = await openApp({ screen: kind }, profile);
  const { name } = await first(kind, profile);
  await waitFor(() => screen.getByText(name));
  (await grid(en.menu[kind])).focus();
  press(KEY.ok);
  await screen.findByRole('heading', { name });
  return { ...app, name };
}

describe('films', () => {
  it('stays on the same film when an update puts others before it', async () => {
    let names = Array.from({ length: 12 }, (_, index) => `Filme ${index + 1}`);
    const own = await listen(
      createServer((request, response) => {
        const base = `http://${request.headers.host}/movie`;
        const lines = names.map(
          (name) => `#EXTINF:-1 group-title="Filmes",${name}\n${base}/${name.slice(6)}.mp4\n`,
        );
        response.end(`#EXTM3U\n${lines.join('')}`);
      }),
    );
    const { lists } = await openApp(
      { screen: 'movies' },
      { ...sala, address: `${own.base}/a.m3u` },
    );
    await screen.findByText('Filme 9');
    (await grid(en.menu.movies)).focus();
    press(KEY.down);
    press(KEY.right);
    const chosen = () => screen.getAllByRole('option', { selected: true }).pop()?.textContent;
    expect(chosen()).toContain('Filme 7');
    names = ['Filme 90', 'Filme 91', 'Filme 92', ...names];
    await act(async () => void (await lists.update('sala')));
    await screen.findByText('Filme 90');
    await waitFor(() => expect(chosen()).toContain('Filme 7'));
    expect(focused()).toBe(await grid(en.menu.movies));
    own.close();
  });

  it('shows the page, plays, and takes it up where it was left', async () => {
    const { lists, name } = await openTitle('movies');
    await screen.findByText(/90 min/);
    expect(focused()).toBe(button(en.title.watch));
    press(KEY.ok);
    fireEvent.click(focused());
    await isPlaying();
    expect(opened[0]).toMatch(/\/movie\/demo\/.*\.(mp4|mkv)$/);
    screen.getByRole('slider').focus();
    for (let step = 0; step < 4; step += 1) press(KEY.right, { repeat: true });
    expect(time()).toBe('2:00');
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(119), { timeout: 3000 });
    press(KEY.back);
    press(KEY.back);
    const resume = await screen.findByRole('button', { name: /^Continue from 2:0/ });
    expect(focused()).toBe(resume);
    expect(lists.getState().marks.watched[0]?.item.name).toBe(name);
    fireEvent.click(resume);
    expect(time()).toMatch(/^2:0/);
    await isPlaying();
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(119));
    press(KEY.back);
    press(KEY.back);
    await waitFor(() => expect(video().hasAttribute('src')).toBe(false));
    fireEvent.click(button(en.title.restart));
    expect(time()).toBe('0:00');
  });

  it('plays and pauses with the remote keys', async () => {
    await openTitle('movies');
    fireEvent.click(button(en.title.watch));
    await isPlaying();
    press(KEY.pause);
    await screen.findByRole('button', { name: en.player.play });
    expect(video().paused).toBe(true);
    press(KEY.play);
    await screen.findByRole('button', { name: en.player.pause });
    press(KEY.forward);
    press(KEY.forward);
    press(KEY.rewind);
    expect(time()).toBe('0:10');
    screen.getByRole('slider').focus();
    press(KEY.ok);
    await screen.findByRole('button', { name: en.player.play });
    fireEvent.click(button(en.player.restart));
    expect(time()).toBe('0:00');
  });

  it('sends the controls away with Back, also in pause, and leaves with the next one', async () => {
    await openTitle('movies');
    fireEvent.click(button(en.title.watch));
    await isPlaying();
    press(KEY.back);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(video().paused).toBe(false);
    expect(focused().className).toContain('stage');
    // Any key brings them back, and then Back sends them away again.
    press(KEY.ok);
    await screen.findByRole('button', { name: en.player.play });
    press(KEY.back);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(video().paused).toBe(true);
    press(KEY.back);
    await screen.findByRole('button', { name: en.common.favorite });
  });

  it('leaves with the second Back even if the hand moves the pointer', async () => {
    await openTitle('movies');
    fireEvent.click(button(en.title.watch));
    await isPlaying();
    press(KEY.back);
    const stage = document.querySelector('.stage') as Element;
    press(KEY.pointerShown);
    pointAt(stage);
    expect(screen.queryByRole('slider')).toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    pointAt(stage);
    screen.getByRole('slider');
    press(KEY.back);
    await screen.findByRole('button', { name: en.common.favorite });
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('goes back to the page at the end, with nothing to go on with', async () => {
    const { lists } = await openTitle('movies');
    fireEvent.click(button(en.title.watch));
    await isPlaying();
    act(() => void video().dispatchEvent(new Event('ended')));
    // Far from the end: the connection was cut, so it opens again.
    await waitFor(() => expect(opened).toHaveLength(2), { timeout: 3000 });
    await isPlaying();
    act(() => void video().dispatchEvent(new Event('ended')));
    await screen.findByRole('button', { name: en.title.watch });
    expect(lists.getState().marks.watched).toEqual([]);
  });

  it('keeps the place of a film that the server cuts at the same point', async () => {
    const { lists } = await openTitle('movies');
    fireEvent.click(button(en.title.watch));
    await isPlaying();
    screen.getByRole('slider').focus();
    for (let step = 0; step < 30; step += 1) press(KEY.right, { repeat: true });
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(800), { timeout: 3000 });
    act(() => void video().dispatchEvent(new Event('ended')));
    await waitFor(() => expect(opened).toHaveLength(2), { timeout: 3000 });
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(800), { timeout: 3000 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    act(() => void video().dispatchEvent(new Event('ended')));
    await screen.findByRole('button', { name: /^Continue from/ });
    expect(lists.getState().marks.watched[0]?.last.position).toBeGreaterThan(800);
  }, 15_000);

  it('says what went wrong with a film, and not with a channel', async () => {
    behavior = () => 'refuses';
    await openTitle('movies');
    fireEvent.click(button(en.title.watch));
    await screen.findByText(
      new RegExp(`${en.errors.movieUnavailable.title}|${en.errors.movieFormat.title}`),
      {},
      { timeout: 10_000 },
    );
    press(KEY.back);
    await screen.findByRole('button', { name: en.title.watch });
  }, 15_000);

  it('goes on from the same point after the TV ends the app', async () => {
    const { database } = await openTitle('movies');
    fireEvent.click(button(en.title.watch));
    await isPlaying();
    press(KEY.forward);
    screen.getByRole('slider').focus();
    for (let step = 0; step < 10; step += 1) press(KEY.right, { repeat: true });
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(300), { timeout: 3000 });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    cleanup();
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    library.close();
    await openApp(null, painel, database);
    await isPlaying();
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(300));
  });
});

describe('series', () => {
  it('plays the first episode, then offers the next one', async () => {
    const { lists } = await openTitle('series');
    await screen.findByRole('button', { name: 'Watch S1 E1' });
    expect(focused().textContent).toBe('Watch S1 E1');
    fireEvent.click(focused());
    await screen.findByText('S1 E1');
    await isPlaying();
    expect(opened[0]).toContain('/series/demo/');
    screen.getByRole('slider').focus();
    for (let step = 0; step < 220; step += 1) press(KEY.right, { repeat: true });
    await waitFor(() => expect(video().currentTime).toBeGreaterThan(5900), { timeout: 3000 });
    act(() => void video().dispatchEvent(new Event('ended')));
    const next = await screen.findByRole('button', { name: 'Watch S1 E2' });
    expect(focused()).toBe(next);
    await waitFor(() => expect(lists.getState().marks.watched[0]?.next?.episode).toBe(2));
    press(KEY.back);
    fireEvent.click(await screen.findByRole('button', { name: en.menu.home }));
    // The one to go on with is the next one.
    const card = await screen.findByRole('button', { name: /S1 E2/ });
    fireEvent.click(card);
    await screen.findByText('S1 E2');
  });

  it('changes the season and plays one of its episodes', async () => {
    await openTitle('series');
    const seasons = await screen.findByRole('listbox', { name: en.title.seasons });
    seasons.focus();
    press(KEY.down);
    const episodes = screen.getByRole('listbox', { name: en.title.episodes });
    episodes.focus();
    press(KEY.down);
    press(KEY.ok);
    await screen.findByText('S2 E2');
    press(KEY.back);
    expect(focused()).toBe(screen.getByRole('listbox', { name: en.title.episodes }));
    screen.getByRole('option', { name: 'Season 2', selected: true });
  });

  it('tells the whole story in a panel', async () => {
    await openTitle('series');
    choose(await screen.findByRole('button', { name: en.title.about }));
    const panel = screen.getByRole('dialog', { name: en.title.about });
    const text = panel.querySelector('.about') as HTMLElement;
    expect(text.textContent).not.toBe('');
    // The arrows move the text, and the focus stays on the only button.
    press(KEY.down);
    expect(text.scrollTop).toBeGreaterThan(0);
    press(KEY.up);
    expect(text.scrollTop).toBe(0);
    expect(focused()).toBe(button(en.common.close));
    press(KEY.back);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(focused().textContent).toContain(en.title.about);
  });

  it('offers to try again when the episodes do not come', async () => {
    const real = globalThis.fetch;
    let isDown = true;
    vi.stubGlobal('fetch', (address: string, options?: RequestInit) =>
      isDown && address.includes('get_series_info')
        ? Promise.resolve(new Response('', { status: 503 }))
        : real(address, options),
    );
    await openTitle('series');
    await screen.findByText(en.title.noAnswer);
    isDown = false;
    fireEvent.click(button(en.common.retry));
    await screen.findByRole('button', { name: 'Watch S1 E1' });
  });

  it.each(['0', '1'])('offers what helps when the account is refused (%s)', async (auth) => {
    const real = globalThis.fetch;
    const status = auth === '1' ? 'Expired' : 'Active';
    vi.stubGlobal('fetch', (address: string, options?: RequestInit) =>
      address.includes('get_series_info')
        ? Promise.resolve(Response.json({ user_info: { auth: Number(auth), status } }))
        : real(address, options),
    );
    await openTitle('series');
    if (auth === '0') {
      fireEvent.click(await screen.findByRole('button', { name: en.errors.editList }));
      await screen.findByRole('heading', { name: en.profile.edit });
    } else {
      await screen.findByText(en.listErrors.expired.title);
      // Only what helps stands out.
      expect(document.querySelectorAll('.button--primary')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: en.common.retry })).toBeNull();
      button(en.common.back);
    }
  });

  it('reads the episodes of an M3U list from the list itself', async () => {
    await openTitle('series', sala);
    fireEvent.click(await screen.findByRole('button', { name: /^Watch S1 E1$/ }));
    await isPlaying().catch(() => undefined);
    // From this computer, so it asks first.
    if (opened.length === 0) fireEvent.click(button(en.live.watchAnyway));
    await waitFor(() => expect(opened[0]).toMatch(/\/series\/.*\.mkv$/));
  });
});

describe('favorites', () => {
  it('keeps a film in the favorites and in Home', async () => {
    const { name, database } = await openTitle('movies');
    choose(button(en.common.favorite));
    button(en.common.unfavorite);
    press(KEY.back);
    const categories = await grid(en.common.categories);
    categories.focus();
    press(KEY.up);
    await waitFor(() => expect(screen.getAllByRole('option', { name })).toHaveLength(1));
    cleanup();
    library.close();
    await openApp({ screen: 'home' }, painel, database);
    fireEvent.click(await screen.findByRole('button', { name: containing(name) }));
    await screen.findByRole('heading', { name });
    fireEvent.click(button(en.common.unfavorite));
    press(KEY.back);
    await screen.findByText(en.home.firstTitle);
  });

  it('says what to do while there is none', async () => {
    await openApp({ screen: 'live' });
    (await grid(en.common.categories)).focus();
    press(KEY.up);
    await screen.findByText(en.favorites.channels.none);
    expect(focused().getAttribute('aria-label')).toBe(en.common.categories);
  });

  it('leaves in sight the channel that was just taken out', async () => {
    const { lists } = await openApp({ screen: 'live' });
    const list = await grid(en.live.channels);
    for (const step of [0, 1]) {
      list.focus();
      if (step > 0) press(KEY.down);
      await waitFor(() => screen.getByRole('button', { name: en.common.favorite }));
      choose(button(en.common.favorite));
    }
    (await grid(en.common.categories)).focus();
    press(KEY.up);
    const rows = async () => within(await grid(en.live.channels)).getAllByRole('option');
    await waitFor(async () => expect(await rows()).toHaveLength(2));
    // Twice OK gives back what the first one took.
    choose(button(en.common.unfavorite));
    expect(lists.getState().marks.channels).toHaveLength(1);
    expect(await rows()).toHaveLength(2);
    choose(button(en.common.favorite));
    expect(lists.getState().marks.channels).toHaveLength(2);
    choose(button(en.common.unfavorite));
    // Gone the next time.
    (await grid(en.common.categories)).focus();
    press(KEY.down);
    press(KEY.up);
    await waitFor(async () => expect(await rows()).toHaveLength(1));
  });

  it('changes channels inside the favorites', async () => {
    await openApp({ screen: 'live' });
    const list = await grid(en.live.channels);
    const favorite = await screen.findByRole('button', { name: en.common.favorite });
    const names: string[] = [];
    for (const step of [0, 3]) {
      list.focus();
      for (let index = 0; index < step; index += 1) press(KEY.down);
      await waitFor(() => screen.getByRole('button', { name: en.common.favorite }));
      const row = within(list).getByRole('option', { selected: true });
      names.push(row.querySelector('.channel__label')?.textContent ?? '');
      choose(favorite);
      button(en.common.unfavorite);
    }
    (await grid(en.common.categories)).focus();
    press(KEY.up);
    await waitFor(async () =>
      expect(within(await grid(en.live.channels)).getAllByRole('option')).toHaveLength(2),
    );
    expect(names[0]).not.toBe(names[1]);
    (await grid(en.live.channels)).focus();
    await waitFor(() => button(en.common.unfavorite));
    press(KEY.ok);
    const dial = () => screen.getByRole('group', { name: en.player.dial }).textContent;
    // Only these two, which the dial repeats around the ends.
    await waitFor(() => expect(dial()).toContain(names[1]));
    expect(dial()).toContain(names[0]);
  });
});

describe('search', () => {
  it('finds films without caring for accents, and comes back to the results', async () => {
    await openApp({ screen: 'home' });
    fireEvent.click(await screen.findByRole('button', { name: en.menu.search }));
    const { name } = await first('movies');
    type(en.search.field, name.toUpperCase());
    const [result] = await screen.findAllByRole('button', { name: containing(name) });
    choose(result as HTMLElement);
    await screen.findByRole('heading', { name });
    press(KEY.back);
    expect(focused().textContent).toContain(name);
    expect((field(en.search.field) as HTMLInputElement).value).toBe(name.toUpperCase());
  });

  it('opens a channel in the place where it is', async () => {
    await openApp({ screen: 'search' });
    await screen.findByText(en.search.help);
    const catalog = await library.catalog('painel');
    const [channel] = (await catalog?.items('channels', null, 17, 1)) ?? [];
    catalog?.close();
    type(en.search.field, channel?.name ?? '');
    fireEvent.click(await screen.findByRole('button', { name: containing(channel?.name ?? '-') }));
    screen.getByRole('group', { name: en.player.dial });
    await waitFor(() => expect(opened[0]).toContain(`/${channel?.id}.`));
  });

  it.each(['.*+?^${}()|[]\\', '<b>x</b> {{query}} $t(menu.home)', '%E0%A4%A'])(
    'looks for %s as plain text',
    async (query) => {
      await openApp({ screen: 'search' });
      await screen.findByText(en.search.help);
      type(en.search.field, query);
      await screen.findByText(`Nothing found for “${query}”`);
    },
  );

  it('waits for two letters', async () => {
    await openApp({ screen: 'search' });
    await screen.findByText(en.search.help);
    type(en.search.field, ' a ');
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(screen.queryByText(en.search.searching)).toBeNull();
    expect(screen.queryByText(/^Nothing found/)).toBeNull();
  });

  it('opens the keyboard only on OK, and closes it before going back', async () => {
    await openApp({ screen: 'search' });
    await screen.findByText(en.search.help);
    const input = field(en.search.field);
    const box = focused();
    expect(box).not.toBe(input);
    press(KEY.ok);
    expect(focused()).toBe(input);
    press(KEY.ok, { repeat: true });
    expect(focused()).toBe(input);
    press(KEY.left);
    expect(focused()).toBe(input);
    press(KEY.back);
    expect(focused()).toBe(box);
    press(KEY.ok);
    act(() => {
      document.dispatchEvent(
        new CustomEvent('keyboardStateChange', { detail: { visibility: false } }),
      );
    });
    press(KEY.left);
    expect(focused()).not.toBe(input);
  });
});

it('goes back to the section when the title is of another list', async () => {
  const route: Route = { screen: 'title', list: 'other', kind: 'movies', id: '1', origin };
  await openApp(route);
  await grid(en.menu.movies);
});

it('says that a title left the list', async () => {
  await openApp({ screen: 'title', list: 'painel', kind: 'series', id: 'none', origin });
  await screen.findByText(en.title.gone);
  button(en.common.back);
});

describe('taking a title away from Home', () => {
  const NAMES = ['Um', 'Dois', 'Três'];
  /** Home of a list in which three films were left halfway. */
  async function openHome(names = NAMES, database = '') {
    const app = await openApp(null, painel, database);
    const item = (await first('movies')) as Movie;
    const { titles } = app.lists;
    act(() =>
      names.forEach((name) =>
        titles.noteProgress(
          {
            list: 'painel',
            kind: 'movies',
            item: { ...item, id: name, name },
            origin,
            episode: null,
          },
          { position: 600, duration: 6000 },
        ),
      ),
    );
    return app;
  }
  const card = (name: string) =>
    screen.queryByRole('button', { name: new RegExp(`${name}.*left`) });
  const row = (name: string) =>
    within(screen.getByRole('dialog')).getByText(name).closest('button');

  it('removes only the chosen one, and keeps the place of the user', async () => {
    const { lists, database } = await openHome();
    choose(await screen.findByRole('button', { name: en.home.tidy }));
    const chosen = row('Dois') as HTMLElement;
    choose(chosen);
    // It stays under the focus, where the same press puts it back.
    expect(row('Dois')).toBe(chosen);
    expect(chosen.textContent).toContain(en.home.undo);
    press(KEY.back);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(focused()).toBe(button(en.home.tidy));
    expect(card('Um')).not.toBeNull();
    expect(card('Dois')).toBeNull();
    expect(lists.titles.watchedOf('movies', 'Dois')?.last.position).toBe(600);
    // The TV ends the app, and it is still gone.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    cleanup();
    library.close();
    await openHome([], database);
    await waitFor(() => expect(card('Um')).not.toBeNull());
    expect(card('Dois')).toBeNull();
  });

  it('puts it back with another press, or when it is watched again', async () => {
    const { lists } = await openHome(['Um']);
    choose(await screen.findByRole('button', { name: en.home.tidy }));
    choose(row('Um') as HTMLElement);
    choose(row('Um') as HTMLElement);
    press(KEY.back);
    expect(card('Um')).not.toBeNull();
    act(() => lists.titles.setHidden('movies', 'Um', true));
    expect(card('Um')).toBeNull();
    await openAgain(lists);
    expect(card('Um')).not.toBeNull();
  });

  async function openAgain(lists: Lists) {
    const mark = lists.titles.watchedOf('movies', 'Um');
    if (mark?.kind !== 'movies') throw new Error('no mark');
    await act(async () =>
      lists.titles.noteProgress(
        { list: 'painel', kind: 'movies', item: mark.item, origin, episode: null },
        { position: 700, duration: 6000 },
      ),
    );
  }

  it('gives the focus back when everything left the row and came back', async () => {
    await openHome(['Um']);
    choose(await screen.findByRole('button', { name: en.home.tidy }));
    choose(row('Um') as HTMLElement);
    choose(row('Um') as HTMLElement);
    press(KEY.back);
    expect(focused()).toBe(button(en.home.tidy));
  });

  it('is also beside the heading when the end of the row is out of sight', async () => {
    await openHome(['A1', 'A2', 'A3', 'A4', 'A5', 'A6']);
    const [heading] = await screen.findAllByRole('button', { name: en.home.tidy });
    choose(heading as HTMLElement);
    choose(row('A2') as HTMLElement);
    press(KEY.back);
    // Five fit, and the one at the end of the row is enough.
    expect(screen.getAllByRole('button', { name: en.home.tidy })).toEqual([focused()]);
  });

  it('leads to the list when nothing is left on Home', async () => {
    await openHome(['Um', 'Dois']);
    choose(await screen.findByRole('button', { name: en.home.tidy }));
    choose(row('Um') as HTMLElement);
    choose(row('Dois') as HTMLElement);
    screen.getByRole('dialog');
    press(KEY.back);
    screen.getByRole('heading', { name: en.home.firstTitle });
    expect(focused()).toBe(button(en.home.openGuide));
  });
});
