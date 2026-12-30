import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockServer } from '../../../mock/server.mjs';
import type { Favorite, Mark } from '../domain/marks';
import { Library } from './library';
import type { Found, SearchReply } from './protocol';
import { listen, localWorker, m3uProfile, xtreamProfile } from './testing';

let server: Awaited<ReturnType<typeof listen>>;
let library: Library;
let name: string;
let count = 0;
const openProxy = vi.fn();

beforeAll(async () => {
  server = await listen(createMockServer({ mediaDir: '/nowhere' }));
});
afterAll(() => server.close());
beforeEach(async () => {
  count += 1;
  name = `marks-${count}`;
  library = await Library.open({ name, createWorker: localWorker, openProxy });
});

const favorite = (profile: string, id: string, title = 'Um'): Favorite => ({
  profile,
  type: 'favorite',
  kind: 'movies',
  id,
  item: { id, name: title, logo: '', rating: null, year: null, extension: 'mp4', url: '' },
  origin: { category: '1001', index: 0, generation: 1 },
  at: 1,
});

describe('marks', () => {
  it('saves, changes and deletes only what is of that list', async () => {
    await library.saveProfile(m3uProfile('http://a.example.com/l', { id: 'a' }));
    await library.saveProfile(m3uProfile('http://a.example.com/l', { id: 'ab' }));
    await library.saveMarks('a', [favorite('a', '1'), favorite('a', '2')]);
    await library.saveMarks('ab', [favorite('ab', '1')]);
    await library.saveMarks('a', [{ ...favorite('a', '2'), at: 7 }]);
    expect((await library.marks('a')).map(({ id, at }) => [id, at])).toEqual([
      ['1', 1],
      ['2', 7],
    ]);
    await library.removeMark(favorite('a', '1'));
    expect(await library.marks('a')).toHaveLength(1);
    await library.removeProfile('a');
    expect(await library.marks('a')).toEqual([]);
    expect(await library.marks('ab')).toHaveLength(1);
    // The player may still be writing down where it is.
    await library.saveMarks('a', [favorite('a', '3')]);
    expect(await library.marks('a')).toEqual([]);
  });

  it('keeps them when the list has a new password, and not with another kind of list', async () => {
    const old = m3uProfile('http://a.example.com/l?password=1');
    await library.saveProfile(old);
    await library.saveMarks(old.id, [favorite(old.id, '1')]);
    await library.saveProfile({ ...old, address: 'http://a.example.com/l?password=2' });
    expect(await library.marks(old.id)).toHaveLength(1);
    await library.saveProfile({ ...old, type: 'xtream', address: 'http://a.example.com' });
    expect(await library.marks(old.id)).toEqual([]);
  });

  it('leaves no address of the old account in the marks of an M3U list', async () => {
    const old = m3uProfile('http://a.example.com/l?password=segredo');
    const url = 'http://a.example.com/movie/ana/segredo/1.mp4';
    const saved = favorite(old.id, '1');
    const last = { id: 'e1', season: 1, episode: 1, name: '', logo: '', url };
    const episode = { ...last, plot: '', minutes: null, extension: '' };
    const watched = {
      ...saved,
      type: 'watched',
      kind: 'series',
      item: { id: '1', name: 'Um', logo: '', rating: null, year: null },
      last: { position: 60, duration: 100, episode },
      next: episode,
      seen: new Map([['e1', { position: 60, duration: 100 }]]),
    } as unknown as Mark;
    await library.saveProfile(old);
    await library.saveMarks(old.id, [{ ...saved, item: { ...saved.item, url } } as Mark, watched]);
    await library.saveProfile({ ...old, address: 'http://a.example.com/l?password=nova' });
    const marks = await library.marks(old.id);
    expect(marks).toHaveLength(2);
    // Looked for again in the new list.
    expect(marks.map(({ origin }) => origin.generation)).toEqual([0, 0]);
    expect(JSON.stringify(marks)).not.toContain('segredo');
  });

  it('follows a provider to its new address, and not to another provider', async () => {
    const profile = xtreamProfile(`${server.base}/panel/5-20-5`);
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const reader = await library.catalog(profile.id);
    const category = reader?.manifest.categories.movies[0]?.id ?? '';
    const [movie] = (await reader?.items('movies', category, 0, 1)) ?? [];
    if (!movie) throw new Error('no movie');
    const mark = { ...favorite(profile.id, movie.id, movie.name) } as Mark;
    mark.origin.category = category;
    await library.saveMarks(profile.id, [mark]);

    const moved = { ...profile, address: `${server.base}/panel/6-20-5` };
    await library.saveProfile(moved);
    await library.importCatalog(moved);
    expect(await library.marks(profile.id)).toHaveLength(1);
    // Now the same number is of another film.
    await library.saveMarks(profile.id, [{ ...mark, item: { ...mark.item, name: 'X' } } as Mark]);
    await library.importCatalog(moved);
    expect(await library.marks(profile.id)).toHaveLength(1);
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    expect(await library.marks(profile.id)).toEqual([]);
  });

  it('opens what an older version saved', async () => {
    const old = `${name}-old`;
    await new Promise<void>((resolve) => {
      const request = indexedDB.open(old, 1);
      request.onupgradeneeded = () => {
        const { result } = request;
        result.createObjectStore('profiles', { keyPath: 'id' }).put(m3uProfile('http://a.b/l'));
        for (const store of ['settings', 'spaces']) result.createObjectStore(store);
        for (const store of ['catalogs', 'guides']) {
          result.createObjectStore(store, { keyPath: 'profile' });
        }
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const opened = await Library.open({ name: old, createWorker: localWorker, openProxy });
    const [profile] = await opened.profiles();
    expect(profile?.address).toBe('http://a.b/l');
    await opened.saveMarks(profile?.id ?? '', [favorite(profile?.id ?? '', '1')]);
    expect(await opened.marks(profile?.id ?? '')).toHaveLength(1);
  });
});

/** Asks and waits for the end of that question. */
function searcher(profile: string) {
  const replies: SearchReply[] = [];
  const waiting = new Set<() => void>();
  const search = library.openSearch(profile, (reply) => {
    replies.push(reply);
    waiting.forEach((look) => look());
  });
  const until = (accept: (reply: SearchReply) => boolean) =>
    new Promise<void>((resolve) => {
      const look = () => {
        if (replies.some(accept)) resolve();
      };
      waiting.add(look);
      look();
    });
  const ask = async (query: string): Promise<Found[]> => {
    search.ask(query);
    await until((reply) => reply.type === 'end' && reply.query === query);
    return replies.filter((reply): reply is Found => {
      return reply.type === 'found' && reply.query === query;
    });
  };
  return { ...search, replies, until, find: ask };
}

describe('search', () => {
  it('finds the same items that the list has in those places', async () => {
    const profile = xtreamProfile(`${server.base}/panel/300-2000-400`);
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const reader = await library.catalog(profile.id);
    const [target] = (await reader?.items('movies', null, 1777, 1)) ?? [];
    const search = searcher(profile.id);
    const found = await search.find(target?.name.toUpperCase() ?? '');
    expect(found.map(({ kind }) => kind)).toEqual(['channels', 'movies', 'series']);
    expect(found[1]).toMatchObject({ total: 1, generation: 1 });
    expect(found[1]?.hits).toEqual([{ index: 1777, item: target }]);
    const many = await search.find('ba');
    expect(many[1]?.hits).toHaveLength(20);
    expect(many[1]?.total).toBeGreaterThan(20);
    for (const { index, item } of many[1]?.hits ?? []) {
      expect(await reader?.items('movies', null, index, 1)).toEqual([item]);
    }
    search.close();
  });

  it('answers only the last question', async () => {
    const profile = m3uProfile(`${server.base}/list.m3u?count=3000`);
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const search = searcher(profile.id);
    search.ask('ba');
    search.ask('bab');
    await search.find('babo');
    expect(search.replies.some((reply) => 'query' in reply && reply.query !== 'babo')).toBe(false);
  });

  it('says when the list is not there any more', async () => {
    const search = searcher('nobody');
    await search.until(({ type }) => type === 'failed');
    expect(search.replies[0]).toEqual({ type: 'failed', code: 'outdated' });
  });
});
