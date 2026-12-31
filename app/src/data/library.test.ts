import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockServer } from '../../../mock/server.mjs';
import type { Failure } from '../domain/failure';
import { BlockWriter, openDatabase, readAll, transact } from './database';
import { guideAddress, importCatalog, type CatalogManifest, type Progress } from './importCatalog';
import { Library } from './library';
import { channelGuide, movieDetails, seriesDetails, testConnection } from './provider';
import { listen, localWorker, m3uProfile, xtreamProfile } from './testing';

let server: Awaited<ReturnType<typeof listen>>;
let library: Library;
let name: string;
let count = 0;
const openProxy = vi.fn();
const options = () => ({ name, createWorker: localWorker, openProxy });

beforeAll(async () => {
  server = await listen(createMockServer({ mediaDir: '/nowhere' }));
});
afterAll(() => server.close());
beforeEach(async () => {
  count += 1;
  name = `test-${count}`;
  library = await Library.open(options());
});

const list = (items: number, rest = '') => `${server.base}/list.m3u?count=${items}${rest}`;

/** Databases on the disk, to prove that nothing is left behind. */
async function spaces(): Promise<string[]> {
  // eslint-disable-next-line no-restricted-syntax -- only here, outside the app
  const all = await indexedDB.databases();
  return all
    .flatMap((database) => database.name ?? [])
    .filter((space) => space.startsWith(`${name}/`));
}

describe('M3U', () => {
  it('imports, reads by stretches and follows the progress', async () => {
    const profile = m3uProfile(list(5000));
    await library.saveProfile(profile);
    expect(await library.catalog(profile.id)).toBeNull();
    const steps: Progress[] = [];
    const manifest = await library.importCatalog(profile, {
      onProgress: (step) => steps.push(step),
    });
    expect(steps.length).toBeGreaterThan(0);
    expect(manifest).toMatchObject({ generation: 1, ignored: 0, account: null });
    expect(manifest.guide).toContain('/guide.xml');

    const reader = await library.catalog(profile.id);
    if (!reader) throw new Error('no catalog');
    expect(reader.count('channels')).toBe(1000);
    expect(reader.count('movies')).toBe(3000);
    expect(reader.count('series')).toBe(50);
    expect(await reader.items('channels', null, 998, 50)).toHaveLength(2);
    const [category] = reader.manifest.categories.series;
    const [series] = await reader.items('series', category?.id ?? '', 0, 1);
    const episodes = await reader.episodes(series?.id ?? '');
    expect(episodes.map(({ episode }) => episode)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
  });

  it('keeps the previous list when the update fails halfway', async () => {
    const profile = m3uProfile(list(2000));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const saved = await spaces();
    const broken = [
      [list(20_000, '&cut=0.5'), 'interrupted'],
      [`${server.base}/cors`, 'format'],
      [list(0), 'empty'],
      [`${server.base}/missing`, 'unavailable'],
    ] as const;
    for (const [address, code] of broken) {
      await expect(library.importCatalog({ ...profile, address })).rejects.toMatchObject({ code });
      expect(await spaces()).toEqual(saved);
      const reader = await library.catalog(profile.id);
      expect(reader?.manifest.generation).toBe(1);
      expect(await reader?.items('movies', null, 0, 5)).toHaveLength(5);
    }
  });

  it('imports a file from where it is this time, without the proxy', async () => {
    const profile = m3uProfile('', { type: 'file', userAgent: 'Test/1' });
    await library.saveProfile(profile);
    openProxy.mockClear();
    const manifest = await library.importCatalog(profile, { source: list(5000) });
    expect(openProxy).not.toHaveBeenCalled();
    expect(manifest.categories.channels.length).toBeGreaterThan(0);
    // The address is only good once, so it is kept nowhere.
    expect(JSON.stringify([await library.profiles(), manifest])).not.toContain('list.m3u');
  });

  it('frees the space, but cannot read a file twice', async () => {
    const profile = m3uProfile('', { type: 'file' });
    await library.saveProfile(profile);
    const write = vi
      .spyOn(BlockWriter.prototype, 'write')
      .mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'));
    const source = list(100);
    await expect(library.importCatalog(profile, { source })).rejects.toMatchObject({
      code: 'storage',
    });
    expect(write).toHaveBeenCalledOnce();
    write.mockRestore();
  });

  it('replaces the list and leaves nothing of the old one', async () => {
    const profile = m3uProfile(list(5000));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const old = await library.catalog(profile.id);
    // As if the same address had another list: a new one would delete this.
    const other = { ...profile, address: list(500) };
    const database = await openDatabase(name);
    await transact<undefined>(database, 'profiles', 'readwrite', (transaction) => {
      transaction.objectStore('profiles').put(other);
    });
    database.close();
    await library.importCatalog(other);
    const reader = await library.catalog(profile.id);
    expect(reader?.manifest.generation).toBe(2);
    expect(reader?.count('movies')).toBe(300);
    expect(await spaces()).toEqual([`${name}/catalogs/0/${profile.id}`]);
    // A screen that still has the old one is told so, and can open the new.
    await expect(old?.items('movies', null, 0, 10)).rejects.toMatchObject({ code: 'outdated' });
  });

  it('cleans up what an interrupted import left', async () => {
    const profile = m3uProfile(list(500));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const saved = await spaces();
    // The TV ends the app here: what was written stays, and nobody cleans up.
    const database = await openDatabase(name);
    const left = { profile: profile.id, generation: 2, updatedAt: 0, bytes: 0 };
    const writer = await BlockWriter.create(database, left, 'catalogs');
    await writer.write([{ number: 0, rows: ['x'] }]);
    writer.close();
    (await BlockWriter.create(database, { ...left, profile: 'gone' }, 'guides')).close();
    database.close();
    expect(await spaces()).toHaveLength(saved.length + 2);
    library.close();
    library = await Library.open(options());
    expect(await library.recovered).toBe(2);
    expect(await spaces()).toEqual(saved);
    expect(await (await library.catalog(profile.id))?.items('movies', null, 0, 3)).toHaveLength(3);
  });

  it('does not mistake a newer list for the one it was reading', async () => {
    const profile = m3uProfile(list(500));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const old = await library.catalog(profile.id);
    // Two updates later, the first name is in use again.
    await library.importCatalog(profile);
    await library.importCatalog(profile);
    await expect(old?.items('movies', null, 0, 3)).rejects.toMatchObject({ code: 'outdated' });
    old?.close();
  });

  it('stops when cancelled, before and during', async () => {
    const profile = m3uProfile(list(50_000));
    await library.saveProfile(profile);
    const controller = new AbortController();
    const running = library.importCatalog(profile, {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    await expect(running).rejects.toMatchObject({ code: 'cancelled' });
    await expect(
      library.importCatalog(profile, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'cancelled' });

    const database = await openDatabase(name);
    const inside = new AbortController();
    const job = { profile: { ...profile, id: 'other' }, proxy: null, source: null, now: 0 };
    await expect(
      importCatalog(database, job, () => inside.abort(), { signal: inside.signal }),
    ).rejects.toMatchObject({ code: 'cancelled' });
    database.close();
  });

  it('uses the proxy only for a list with its own User-Agent', async () => {
    const close = vi.fn();
    openProxy.mockResolvedValue({ prefix: 'http://127.0.0.1:1/t/', close });
    const profile = m3uProfile(list(10));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    expect(openProxy).not.toHaveBeenCalled();
    await expect(library.importCatalog({ ...profile, userAgent: ' X/1 ' })).rejects.toBeDefined();
    expect(openProxy).toHaveBeenCalledWith('X/1');
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('Xtream', () => {
  const panel = (sizes: string) => `${server.base}/panel/${sizes}`;

  it('imports the three sections and the account', async () => {
    const profile = xtreamProfile(panel('800-1500-300'));
    await library.saveProfile(profile);
    const manifest = await library.importCatalog(profile);
    expect(manifest.account).toMatchObject({ maxConnections: 1, outputs: ['m3u8', 'ts'] });
    const reader = await library.catalog(profile.id);
    expect(reader?.count('channels')).toBe(800);
    expect(reader?.count('movies')).toBe(1500);
    expect(reader?.count('series')).toBe(300);
    expect(manifest.categories.channels).toHaveLength(80);
    expect(manifest.categories.channels[0]?.name).toContain('Canais');
    // The address with the password is built only when it is needed.
    const database = await openDatabase(name);
    const catalogs = JSON.stringify(await readAll(database, 'catalogs'));
    database.close();
    expect(catalogs).not.toContain('demo');
  });

  it.each([
    [{ password: 'wrong' }, 'credentials'],
    [{ username: 'expired' }, 'expired'],
  ])('explains why %j does not get in', async (part, code) => {
    const profile = xtreamProfile(panel('10-10-10'), part);
    await library.saveProfile(profile);
    await expect(library.importCatalog(profile)).rejects.toMatchObject({ code });
    await expect(testConnection(profile)).rejects.toMatchObject({ code });
  });

  it('accepts a panel without films or series', async () => {
    const poor = await listen((request, response) => {
      const action = new URL(request.url ?? '', 'http://x').searchParams.get('action');
      if (!action) response.end('{"user_info":{"auth":1}}');
      else if (action === 'get_live_streams') {
        response.end('[{"stream_id":1,"name":"Um"},{"stream_id":2}]');
      } else if (action === 'get_vod_streams') response.writeHead(404).end();
      else response.end('null');
    });
    const profile = xtreamProfile(poor.base);
    await library.saveProfile(profile);
    const manifest = await library.importCatalog(profile);
    expect(manifest.ignored).toBe(1);
    expect(manifest.categories.channels).toMatchObject([{ id: '', name: '', count: 1 }]);
    expect(manifest.categories.movies).toEqual([]);
    poor.close();
  });

  it('refuses a section that came incomplete', async () => {
    const cut = await listen((request, response) => {
      response.end(
        request.url?.includes('action') ? '[{"stream_id":1' : '{"user_info":{"auth":1}}',
      );
    });
    const profile = xtreamProfile(cut.base);
    await library.saveProfile(profile);
    await expect(library.importCatalog(profile)).rejects.toMatchObject({ code: 'interrupted' });
    cut.close();
  });

  it('does not trade a section for an empty answer', async () => {
    let films = '[{"stream_id":1,"name":"Um"}]';
    const unstable = await listen((request, response) => {
      const action = new URL(request.url ?? '', 'http://x').searchParams.get('action');
      if (!action) response.end('{"user_info":{"auth":1}}');
      else if (action === 'get_vod_categories') response.end('[{"category_id":"1"}]');
      else response.end(action === 'get_vod_streams' ? films : '[]');
    });
    const profile = xtreamProfile(unstable.base);
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    for (const [answer, code] of [
      ['[]', 'interrupted'],
      ['', 'interrupted'],
      ['{"user_info":{"auth":0}}', 'credentials'],
    ] as const) {
      films = answer;
      await expect(library.importCatalog(profile)).rejects.toMatchObject({ code });
      expect((await library.catalog(profile.id))?.count('movies')).toBe(1);
    }
    unstable.close();
  });

  it('reads the pages of films, series and channels', async () => {
    const profile = xtreamProfile(panel('10-10-10'));
    expect(await movieDetails(profile, '500001')).toMatchObject({ minutes: 90, tmdb: '603' });
    const series = await seriesDetails(profile, '900001');
    expect(series.episodes).toHaveLength(20);
    const guide = await channelGuide(profile, '1');
    expect(guide).toHaveLength(4);
    expect(guide[0]?.start).toBeLessThanOrEqual(Date.now());
  });
});

describe('guide', () => {
  it.each([
    ['of the list', () => m3uProfile(list(500)), 100],
    ['of the panel', () => xtreamProfile(`${server.base}/panel/100-10-10`), 100],
    [
      'of another address, packed',
      () => m3uProfile(list(500), { guide: `${server.base}/guide.xml.gz?channels=40` }),
      40,
    ],
  ])('imports the one %s', async (_, make, channels) => {
    const profile = make();
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const manifest = await library.importGuide(profile);
    // 3 hours before and 36 after, out of the 7 days in the file.
    expect(manifest.programmes / channels).toBeGreaterThanOrEqual(39);
    expect(manifest.programmes / channels).toBeLessThanOrEqual(41);
    const catalog = await library.catalog(profile.id);
    const guide = await library.guide(profile.id);
    const [channel] = (await catalog?.items('channels', null, 0, 1)) ?? [];
    if (!channel || !guide) throw new Error('nothing saved');
    const programmes = await guide.programmes(channel);
    const now = Date.now();
    expect(programmes.some(({ start, stop }) => start <= now && stop > now)).toBe(true);
    expect(await guide.programmes({ guide: 'none', name: 'Nenhum' })).toEqual([]);
  });

  it('does not follow a list from the internet to a device of the home', () => {
    const catalog = { guide: 'http://192.168.0.1/reboot' } as CatalogManifest;
    expect(guideAddress(m3uProfile('http://tv.example.com/l'), catalog)).toBe('');
    expect(guideAddress(m3uProfile('http://192.168.0.9/l'), catalog)).toBe(catalog.guide);
  });

  it('fails without a list, without an address and with another file', async () => {
    const profile = m3uProfile(`${server.base}/list.m3u?count=100`, {
      guide: `${server.base}/cors`,
    });
    await library.saveProfile(profile);
    await expect(library.importGuide(profile)).rejects.toMatchObject({ code: 'empty' });
    await library.importCatalog(profile);
    await expect(library.importGuide(profile)).rejects.toMatchObject({ code: 'format' });
    expect(await library.guide(profile.id)).toBeNull();
  });
});

describe('a full storage', () => {
  /** Refuses the writes of blocks after the first ones, as the TV does. */
  function fill(allowed: number) {
    const put = IDBObjectStore.prototype.put;
    let left = allowed;
    return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...parameters: Parameters<typeof put>
    ) {
      if (this.name === 'blocks') {
        left -= 1;
        if (left < 0) throw new DOMException('full', 'QuotaExceededError');
      }
      return put.apply(this, parameters);
    });
  }

  it('keeps the saved list, and says why', async () => {
    const profile = m3uProfile(list(5000));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const saved = await spaces();
    const full = fill(3);
    await expect(library.importCatalog(profile)).rejects.toMatchObject({ code: 'storage' });
    full.mockRestore();
    expect(await spaces()).toEqual(saved);
    expect((await library.catalog(profile.id))?.manifest.generation).toBe(1);
  });

  it('gives up the guides to save the list', async () => {
    const profile = m3uProfile(list(500));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    await library.importGuide(profile);
    const full = fill(0);
    // There is room again once the guide is gone.
    const remove = indexedDB.deleteDatabase.bind(indexedDB);
    const removal = vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation((name) => {
      if (name.includes('/guides/')) full.mockRestore();
      return remove(name);
    });
    const manifest = await library.importCatalog(profile);
    removal.mockRestore();
    expect(manifest.generation).toBe(2);
    expect(await library.guide(profile.id)).toBeNull();
  });
});

describe('profiles', () => {
  it('deletes the account with everything that came from it', async () => {
    const first = m3uProfile(list(500));
    const second = xtreamProfile(`${server.base}/panel/10-10-10`);
    for (const profile of [first, second]) {
      await library.saveProfile(profile);
      await library.importCatalog(profile);
    }
    await library.importGuide(first);
    expect(await library.defaultProfile()).toBe(first.id);
    await library.removeProfile(first.id);
    expect(await library.profiles()).toEqual([second]);
    expect(await library.defaultProfile()).toBe(second.id);
    expect(await library.catalog(first.id)).toBeNull();
    expect(await library.guide(first.id)).toBeNull();
    expect((await library.catalog(second.id))?.count('movies')).toBe(10);
    await library.removeProfile(second.id);
    expect(await library.defaultProfile()).toBeNull();
    expect(await spaces()).toEqual([]);
  });

  it('tells the import on its way to give way, and nobody when there is none', async () => {
    const sent: unknown[] = [];
    const watched = await Library.open({
      ...options(),
      createWorker: () => {
        const worker = localWorker();
        const { postMessage } = worker;
        worker.postMessage = (message: unknown) => {
          sent.push(message);
          postMessage(message);
        };
        return worker;
      },
    });
    const profile = m3uProfile(list(5000));
    await watched.saveProfile(profile);
    watched.giveWay(100);
    expect(sent).toEqual([]);
    let told = false;
    await watched.importCatalog(profile, {
      onProgress: () => {
        if (!told) watched.giveWay(100);
        told = true;
      },
    });
    watched.giveWay(100);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ task: 'rest', ms: 100 });
    expect((await watched.catalog(profile.id))?.count('channels')).toBe(1000);
  });

  it('deletes the addresses of a list at once, also during the import of another', async () => {
    const first = m3uProfile(list(500));
    const other = m3uProfile(list(50_000), { id: 'other' });
    await library.saveProfile(first);
    await library.saveProfile(other);
    await library.importCatalog(first);
    const controller = new AbortController();
    const running = library
      .importCatalog(other, { signal: controller.signal })
      .catch((error: Failure) => error.code);
    await library.removeProfile(first.id);
    expect((await spaces()).filter((space) => space.endsWith(first.id))).toEqual([]);
    controller.abort();
    expect(await running).toBe('cancelled');
  });

  it('does not save an address that is not of the web', async () => {
    const profile = m3uProfile('file:///list.m3u');
    await expect(library.saveProfile(profile)).rejects.toMatchObject({ code: 'format' });
    expect(await library.profiles()).toEqual([]);
  });

  it('does not bring back a profile deleted during its import', async () => {
    const profile = m3uProfile(list(5000));
    await library.saveProfile(profile);
    const running = library.importCatalog(profile).catch((error: Failure) => error.code);
    await library.removeProfile(profile.id);
    expect(await running).toBe('cancelled');
    // The import inside the worker also refuses to save.
    const database = await openDatabase(`${name}-worker`);
    const job = { profile, proxy: null, source: null, now: 0 };
    await expect(importCatalog(database, job)).rejects.toMatchObject({ code: 'cancelled' });
    database.close();
    expect(await library.catalog(profile.id)).toBeNull();
    library.close();
    library = await Library.open(options());
    await library.recovered;
    expect(await spaces()).toEqual([]);
  });

  it('changes the default and edits in place', async () => {
    const profile = m3uProfile(list(1));
    await library.saveProfile(profile);
    await library.saveProfile({ ...profile, id: 'list-9' });
    await library.saveProfile({ ...profile, name: 'Outra' });
    await library.setDefaultProfile('list-9');
    expect(await library.defaultProfile()).toBe('list-9');
    expect((await library.profiles()).map((item) => item.name)).toEqual(['Outra', 'Lista']);
  });

  it('deletes what came from another address, but not for a new name', async () => {
    const profile = m3uProfile(list(500));
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    await library.saveProfile({ ...profile, name: 'Outra' });
    expect(await library.catalog(profile.id)).not.toBeNull();
    const other = { ...profile, address: list(50) };
    await library.saveProfile(other);
    expect(await library.catalog(profile.id)).toBeNull();
    // Right after, and not mixed with the cleaning.
    await library.importCatalog(other);
    expect((await library.catalog(profile.id))?.count('movies')).toBe(30);
    expect(await spaces()).toHaveLength(1);
  });

  it('tests a list by its first line', async () => {
    expect(await testConnection(m3uProfile(list(100_000)))).toEqual({
      account: null,
      insecure: false,
    });
    const page = m3uProfile(`${server.base}/cors`);
    await expect(testConnection(page)).rejects.toMatchObject({ code: 'format' });
  });
});

it('reports a worker that broke without repeating its text', async () => {
  const worker = localWorker();
  worker.postMessage = () =>
    worker.onerror?.({ message: 'http://a/secret', preventDefault: () => undefined } as ErrorEvent);
  const fragile = await Library.open({ ...options(), createWorker: () => worker });
  const profile = m3uProfile(list(1));
  await fragile.saveProfile(profile);
  const failure = await fragile.importCatalog(profile).catch((error: Failure) => error);
  expect(failure).toMatchObject({ code: 'unknown', message: 'unknown' });
});
