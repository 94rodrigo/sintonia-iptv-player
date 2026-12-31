import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { localWorker, m3uProfile } from '../data/testing';
import type { Items } from '../domain/catalog';
import { FAVORITES, isOffered } from '../domain/marks';
import type { SeriesEpisode } from '../domain/xtream';
import { Lists } from './lists';

const LIST = 'https://tv.example.com/list.m3u';
const OTHER = 'https://tv.example.com/other.m3u';
const sala = m3uProfile(LIST, { id: 'sala', name: 'Sala' });
const casa = m3uProfile(OTHER, { id: 'casa', name: 'Casa' });

interface Line {
  name: string;
  path: string;
}
const film = (number: number, user = 'ana'): Line => ({
  name: `Filme ${number}`,
  path: `/movie/${user}/segredo/${number}.mp4`,
});
const text = (lines: readonly Line[]) =>
  `#EXTM3U\n${lines
    .map(
      ({ name, path }) => `#EXTINF:-1 group-title="Geral",${name}\nhttps://tv.example.com${path}\n`,
    )
    .join('')}`;

let answers: Record<string, () => string>;
let library: Library;
let lists: Lists;
let count = 0;

beforeEach(async () => {
  localStorage.clear();
  count += 1;
  answers = {
    [LIST]: () => text([1, 2, 3, 4, 5].map((number) => film(number))),
    [OTHER]: () => text([film(1)]),
  };
  vi.stubGlobal('fetch', (address: string) => {
    const answer = answers[address];
    return answer
      ? Promise.resolve(new Response(answer()))
      : Promise.reject(new TypeError('Failed to fetch'));
  });
  library = await Library.open({
    name: `titles-qa-${count}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  lists = new Lists(() => Promise.resolve(library));
  for (const profile of [sala, casa]) {
    await library.saveProfile(profile);
    await library.importCatalog(profile);
  }
  await lists.start();
});
afterEach(() => {
  library.close();
  vi.unstubAllGlobals();
});

async function movie(index: number): Promise<Items['movies']> {
  const [item] = (await lists.getState().catalog?.items('movies', null, index, 1)) ?? [];
  if (!item) throw new Error('no such film');
  return item;
}
const origin = (index: number) => ({ category: null, index, generation: 1 });
const toggle = (item: Items['movies'], index = 0) =>
  lists.titles.toggleFavorite('movies', item, origin(index));
const favorites = () => lists.getState().marks.movies.map(({ item }) => item.name);
const settled = () => vi.waitFor(() => expect(lists.getState().importing).toBeNull());

describe('favorites', () => {
  it.each([
    [40, 0],
    [41, 1],
  ])('saves what is on the screen after %i presses', async (presses, expected) => {
    const item = await movie(0);
    for (let press = 0; press < presses; press += 1) toggle(item);
    expect(favorites()).toHaveLength(expected);
    await vi.waitFor(async () => expect(await library.marks('sala')).toHaveLength(expected));
  });

  it('does not lose what is chosen while the list updates', async () => {
    const items = await Promise.all([0, 1, 2].map(movie));
    items.forEach(toggle);
    const updating = lists.update('sala');
    toggle(items[1] as Items['movies'], 1);
    toggle(await movie(3), 3);
    await updating;
    await settled();
    expect(favorites().sort()).toEqual(['Filme 1', 'Filme 3', 'Filme 4']);
    const saved = (await library.marks('sala')).map(({ item }) => item.name);
    expect(saved.sort()).toEqual(['Filme 1', 'Filme 3', 'Filme 4']);
  });

  it('follows the new address of the list', async () => {
    toggle(await movie(0));
    answers[LIST] = () => text([film(9, 'bia'), film(1, 'bia')]);
    await lists.update('sala');
    await vi.waitFor(() =>
      expect(lists.getState().marks.movies[0]?.item.url).toContain('/bia/segredo/1.mp4'),
    );
  });

  it('takes the new address for a favorite that comes back after an update', async () => {
    const old = await movie(0);
    toggle(old);
    toggle(old);
    answers[LIST] = () => text([film(1, 'bia')]);
    await lists.update('sala');
    toggle(await movie(0));
    expect(lists.getState().marks.movies[0]?.item.url).toContain('/bia/');
  });

  it('keeps a favorite that left the list, as it was', async () => {
    const item = await movie(0);
    toggle(item);
    answers[LIST] = () => text([film(7), film(8)]);
    await lists.update('sala');
    await settled();
    expect(favorites()).toEqual(['Filme 1']);
    // Its address had the account in it, which may be another one by now.
    await vi.waitFor(async () =>
      expect(await lists.titles.find('movies', item.id, origin(0))).toMatchObject({
        name: 'Filme 1',
        url: '',
      }),
    );
    const target = lists.titles.movieTarget({ ...item, url: '' });
    await expect(target?.open(new AbortController().signal, false)).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('goes back to its own place when it is given back from inside the favorites', async () => {
    const item = await movie(2);
    toggle(item, 2);
    const inside = { category: FAVORITES, index: 0, generation: 1 };
    lists.titles.toggleFavorite('movies', item, inside);
    expect(lists.titles.originOf('movies', item.id)).toEqual(origin(2));
    lists.titles.toggleFavorite('movies', item, inside);
    expect(lists.getState().marks.movies[0]?.origin).toEqual(origin(2));
    answers[LIST] = () => text([film(3, 'bia')]);
    await lists.update('sala');
    await vi.waitFor(() =>
      expect(lists.getState().marks.movies[0]?.item.url).toContain('/bia/segredo/3.mp4'),
    );
  });

  it('forgets the old account as soon as the address of the list changes', async () => {
    toggle(await movie(0));
    const moved = 'https://tv.example.com/moved.m3u';
    answers[moved] = () => text([film(8, 'bia'), film(1, 'bia')]);
    await lists.save({ ...sala, address: moved });
    expect(JSON.stringify(lists.getState().marks.movies)).not.toContain('/ana/');
    await lists.update('sala');
    await vi.waitFor(() =>
      expect(lists.getState().marks.movies[0]?.item.url).toContain('/bia/segredo/1.mp4'),
    );
  });

  it('does not mix the marks of two lists with the same films', async () => {
    toggle(await movie(0));
    await lists.use('casa');
    expect(favorites()).toEqual([]);
    toggle(await movie(0));
    await lists.use('sala');
    expect(favorites()).toEqual(['Filme 1']);
    expect(await library.marks('casa')).toHaveLength(1);
    await lists.remove('sala');
    expect(await library.marks('sala')).toEqual([]);
    expect(await library.marks('casa')).toHaveLength(1);
  });
});

describe('what was watched', () => {
  const note = (item: Items['movies'], position: number, list = 'sala') =>
    lists.titles.noteProgress(
      { list, kind: 'movies', item, origin: origin(0), episode: null },
      { position, duration: 6000 },
    );

  it('writes nothing of a list that is not in use any more', async () => {
    const item = await movie(0);
    await lists.use('casa');
    note(item, 900);
    expect(lists.getState().marks.watched).toEqual([]);
    await lists.remove('sala');
    note(item, 900);
    expect(await library.marks('sala')).toEqual([]);
  });

  it('keeps the hundred newest', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const item = await movie(0);
    for (let number = 0; number < 130; number += 1) {
      vi.advanceTimersByTime(1);
      note({ ...item, id: `film-${number}` }, 900);
    }
    vi.useRealTimers();
    const { watched } = lists.getState().marks;
    expect(watched).toHaveLength(100);
    expect(watched[0]?.id).toBe('film-129');
    await vi.waitFor(async () => expect(await library.marks('sala')).toHaveLength(100));
  });

  it('goes on to the next episode, over two thousand of them', async () => {
    const lines = Array.from({ length: 2000 }, (_, index) => ({
      name: `Novela S01E${String(index + 1).padStart(4, '0')}`,
      path: `/series/ana/segredo/${index}.mkv`,
    })).reverse();
    answers[LIST] = () => text(lines);
    await lists.update('sala');
    const [series] = (await lists.getState().catalog?.items('series', null, 0, 1)) ?? [];
    if (!series) throw new Error('no series');
    const { episodes } = await lists.titles.seriesPage(series);
    expect(episodes).toHaveLength(2000);
    const subject = { list: 'sala', kind: 'series', item: series, origin: origin(0) } as const;
    lists.titles.noteProgress(
      { ...subject, episode: episodes[1998] as SeriesEpisode },
      { position: 100, duration: 100 },
    );
    await vi.waitFor(() =>
      expect(lists.getState().marks.watched[0]?.next?.id).toBe(episodes[1999]?.id),
    );
    lists.titles.noteProgress(
      { ...subject, episode: episodes[1999] as SeriesEpisode },
      { position: 100, duration: 100 },
    );
    expect(lists.getState().marks.watched[0]?.next).toBeNull();
  });
});

/** Holds what the catalog answers, which is where a refresh of the marks waits. */
function holdCatalog() {
  let release: () => void = () => undefined;
  const opens = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = vi.fn();
  const read = library.catalog.bind(library);
  vi.spyOn(library, 'catalog').mockImplementation(async (id) => {
    const reader = await read(id);
    if (!reader) return reader;
    const find = reader.find.bind(reader);
    vi.spyOn(reader, 'find').mockImplementation(async (...place) => {
      reached();
      await opens;
      return find(...place);
    });
    return reader;
  });
  return { release, isReached: () => vi.waitFor(() => expect(reached).toHaveBeenCalled()) };
}

describe('taken away from Home', () => {
  const note = (item: Items['movies'], position: number) =>
    lists.titles.noteProgress(
      { list: 'sala', kind: 'movies', item, origin: origin(0), episode: null },
      { position, duration: 6000 },
    );
  const offered = () =>
    lists
      .getState()
      .marks.watched.filter(isOffered)
      .map(({ item }) => item.name)
      .sort();
  const savedOffered = async () => {
    const all = await library.marks('sala');
    return all.flatMap((mark) => (mark.type === 'watched' && isOffered(mark) ? [mark.id] : []));
  };
  const watched = () => lists.getState().marks.watched[0];
  const chapters = (user: string, total: number) =>
    text(
      Array.from({ length: total }, (_, index) => ({
        name: `Novela S01E0${index + 1}`,
        path: `/series/${user}/segredo/${index}.mkv`,
      })),
    );
  async function novela(total = 3) {
    answers[LIST] = () => chapters('ana', total);
    await lists.update('sala');
    await settled();
    const [item] = (await lists.getState().catalog?.items('series', null, 0, 1)) ?? [];
    if (!item) throw new Error('no series');
    const { episodes } = await lists.titles.seriesPage(item);
    const see = (index: number, position: number) =>
      lists.titles.noteProgress(
        { list: 'sala', kind: 'series', item, origin: origin(0), episode: episodes[index] ?? null },
        { position, duration: 100 },
      );
    return { item, episodes, see };
  }

  it('stays away with the new address when it was taken before an update', async () => {
    const item = await movie(0);
    note(item, 900);
    lists.titles.setHidden('movies', item.id, true);
    answers[LIST] = () => text([film(9, 'bia'), film(1, 'bia')]);
    await lists.update('sala');
    await vi.waitFor(() =>
      expect(watched()?.item).toMatchObject({ url: expect.stringContaining('/bia/') }),
    );
    expect(watched()).toMatchObject({ hidden: true, last: { position: 900 } });
    await vi.waitFor(async () =>
      expect(await library.marks('sala')).toMatchObject([
        { hidden: true, last: { position: 900 } },
      ]),
    );
  });

  it.each([
    ['taken away', false, true],
    ['put back', true, false],
  ])('keeps what is %s while the marks take the new addresses', async (_, before, after) => {
    const item = await movie(0);
    note(item, 900);
    lists.titles.setHidden('movies', item.id, before);
    const catalog = holdCatalog();
    answers[LIST] = () => text([film(9, 'bia'), film(1, 'bia')]);
    const updating = lists.update('sala');
    await catalog.isReached();
    lists.titles.setHidden('movies', item.id, after);
    catalog.release();
    await updating;
    await vi.waitFor(() => expect(JSON.stringify(watched()?.item)).toContain('/bia/'));
    expect(offered()).toEqual(after ? [] : ['Filme 1']);
    await vi.waitFor(async () => {
      const [saved] = await library.marks('sala');
      expect(saved).toMatchObject({ hidden: after, last: { position: 900 } });
      expect(JSON.stringify(saved?.item)).toContain('/bia/');
    });
  });

  it('comes back when it is watched while the marks take the new addresses', async () => {
    const item = await movie(0);
    note(item, 900);
    lists.titles.setHidden('movies', item.id, true);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const catalog = holdCatalog();
    answers[LIST] = () => text([film(9), film(1)]);
    const updating = lists.update('sala');
    await catalog.isReached();
    note(item, 1200);
    catalog.release();
    await updating;
    await settled();
    expect(watched()).toMatchObject({ last: { position: 1200 } });
    expect(offered()).toEqual(['Filme 1']);
    await vi.waitFor(async () => expect(await savedOffered()).toEqual([item.id]));
  });

  it('stays away after another list, a new opening and a new address', async () => {
    const item = await movie(0);
    note(item, 900);
    lists.titles.setHidden('movies', item.id, true);
    await lists.use('casa');
    expect(lists.getState().marks.watched).toEqual([]);
    // Another list has nothing with this name, and nothing happens to it.
    lists.titles.setHidden('movies', item.id, false);
    await lists.use('sala');
    expect(offered()).toEqual([]);
    const again = new Lists(() => Promise.resolve(library));
    await again.start();
    expect(again.getState().marks.watched).toMatchObject([{ hidden: true }]);
    const moved = 'https://tv.example.com/moved.m3u';
    answers[moved] = () => text([film(1, 'bia')]);
    await lists.save({ ...sala, address: moved });
    await lists.update('sala');
    await settled();
    expect(watched()).toMatchObject({ hidden: true, last: { position: 900 } });
  });

  it.each([
    [40, ['Filme 1']],
    [41, []],
  ])('saves what is on the screen after %i presses', async (presses, expected) => {
    const item = await movie(0);
    note(item, 900);
    for (let press = 0; press < presses; press += 1) {
      lists.titles.setHidden('movies', item.id, press % 2 === 0);
    }
    expect(offered()).toEqual(expected);
    await vi.waitFor(async () => expect(await savedOffered()).toHaveLength(expected.length));
  });

  it('only has a look at a film, and it stays away', async () => {
    const item = await movie(0);
    note(item, 900);
    lists.titles.setHidden('movies', item.id, true);
    note(item, 10);
    expect(offered()).toEqual([]);
    expect(watched()).toMatchObject({ last: { position: 900 } });
  });

  it('brings a series back with the next episode', async () => {
    const { item, episodes, see } = await novela();
    see(0, 50);
    lists.titles.setHidden('series', item.id, true);
    expect(offered()).toEqual([]);
    see(0, 100);
    await vi.waitFor(() => expect(watched()?.next?.id).toBe(episodes[1]?.id));
    expect(offered()).toEqual(['Novela']);
    lists.titles.setHidden('series', item.id, true);
    answers[LIST] = () => chapters('bia', 5);
    await lists.update('sala');
    await vi.waitFor(() => expect(watched()?.next?.url).toContain('/bia/'));
    expect(offered()).toEqual([]);
    expect(watched()?.seen.get(episodes[0]?.id ?? '')).toEqual({ position: 100, duration: 100 });
  });

  it('does not lose the next episode when one ends while the list updates', async () => {
    const { episodes, see } = await novela();
    see(0, 50);
    const catalog = holdCatalog();
    answers[LIST] = () => chapters('bia', 3);
    const updating = lists.update('sala');
    await catalog.isReached();
    see(0, 100);
    await vi.waitFor(() => expect(watched()?.next?.id).toBe(episodes[1]?.id));
    catalog.release();
    await updating;
    await settled();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(offered()).toEqual(['Novela']);
  });
});

it('keeps the names of the search ready for when Back returns to it', async () => {
  const open = vi.spyOn(library, 'openSearch');
  const ask = async () => {
    const replies: string[] = [];
    const search = lists.openSearch((reply) => replies.push(reply.type));
    search?.ask('filme');
    await vi.waitFor(() => expect(replies).toContain('end'));
    search?.close();
  };
  await ask();
  await ask();
  expect(open).toHaveBeenCalledOnce();
  // Another version of the list has other names.
  await lists.update('sala');
  await ask();
  expect(open).toHaveBeenCalledTimes(2);
  // Out of sight, it only takes memory.
  lists.keepStreams(false);
  await ask();
  expect(open).toHaveBeenCalledTimes(3);
  lists.keepStreams(false);
});
