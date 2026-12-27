import { gzipSync, strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../domain/profile';
import { readText } from './http';
import { Library } from './library';
import { localWorker, m3uProfile, xtreamProfile } from './testing';

const HOST = 'http://tv.example.com';
let library: Library;
let name: string;
let count = 0;
const options = () => ({
  name,
  createWorker: localWorker,
  openProxy: () => Promise.reject(new Error('not used')),
});

beforeEach(async () => {
  count += 1;
  name = `robust-${count}`;
  library = await Library.open(options());
});
afterEach(() => {
  library.close();
  vi.unstubAllGlobals();
});

/** The body of an answer in pieces of an exact size, which a socket does not promise. */
function pieces(body: Uint8Array | string, size = 65_536): Response {
  const bytes = typeof body === 'string' ? strToU8(body) : body;
  let from = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (from >= bytes.length) controller.close();
        else controller.enqueue(bytes.slice(from, from + size));
        from += size;
      },
    }),
  );
}

/** An answer that starts and then says nothing more. */
const silent = (start = '#EXTM3U\n') =>
  new Response(
    new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(strToU8(start)) }),
  );

/** Takes the place of the network. */
function network(answer: (url: URL) => Response): void {
  vi.stubGlobal('fetch', (address: string) => Promise.resolve(answer(new URL(address))));
}

/** A list whose names tell which one it is. */
const list = (version: string, items: number, groups = 3) =>
  `#EXTM3U\n${Array.from(
    { length: items },
    (_, i) =>
      `#EXTINF:-1 tvg-id="c${i}" group-title="G${i % groups}",${version} ${i}\n${HOST}/${i}\n`,
  ).join('')}`;

const profile = (id: string, part: Partial<Profile> = {}) =>
  m3uProfile(`${HOST}/${id}`, { id, ...part });

async function firstName(id: string): Promise<string | undefined> {
  const reader = await library.catalog(id);
  const [channel] = (await reader?.items('channels', null, 0, 1)) ?? [];
  reader?.close();
  return channel?.name;
}

/** Databases of blocks on the disk, to prove that nothing is left behind. */
async function spaces(): Promise<string[]> {
  // eslint-disable-next-line no-restricted-syntax -- only here, outside the app
  const all = await indexedDB.databases();
  return all
    .flatMap((database) => database.name ?? [])
    .filter((space) => space.startsWith(`${name}/`))
    .sort();
}

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'done',
    (error: { code?: string }) => error.code ?? 'no code',
  );

const late = (ms: number) =>
  new Promise<string>((resolve) => {
    setTimeout(() => resolve('late'), ms);
  });

/**
 * Ends a transaction the way the browser does when there is no more space:
 * after the requests were made, and not in the middle of them.
 */
function outOfSpace({ transaction }: IDBObjectStore): void {
  const inside = transaction as unknown as { _abort: (name: string) => void };
  queueMicrotask(() => {
    if (!transaction.error) inside._abort('QuotaExceededError');
  });
}

describe('text from the network', () => {
  const readWith = async (body: Uint8Array | string, size?: number) => {
    network(() => pieces(body, size));
    let text = '';
    for await (const piece of readText(`${HOST}/x`)) text += piece;
    return text;
  };
  const TEXT = '#EXTM3U\r\n#EXTINF:-1,Ação 😀 𝄞 日本\r\nfim';

  it.each([1, 2, 3, 5])('joins characters of up to 4 bytes cut in pieces of %i', async (size) => {
    expect(await readWith(`\uFEFF${TEXT}`, size)).toBe(TEXT);
    expect(await readWith(TEXT, size)).toBe(TEXT);
  });

  it.each([1, 7, 100, 65_536])('unpacks files joined together, in pieces of %i', async (size) => {
    const members = [TEXT, '', 'x'.repeat(5000), TEXT].map((text) =>
      gzipSync(strToU8(text), { filename: 'list.m3u' }),
    );
    const joined = new Uint8Array(members.reduce((sum, { length }) => sum + length, 0));
    members.reduce((at, member) => {
      joined.set(member, at);
      return at + member.length;
    }, 0);
    expect(await readWith(joined, size)).toBe(`${TEXT}${'x'.repeat(5000)}${TEXT}`);
  });

  // A packed file knows where it ends: half of it must not pass for a whole list (CAT-2).
  it('notices a packed file that came by half', async () => {
    const packed = gzipSync(strToU8(list('Canal', 3000)));
    await expect(readWith(packed.slice(0, packed.length / 2))).rejects.toMatchObject({
      name: 'Failure',
    });
  });

  // Providers cut long names in the middle of a letter.
  it('does not spoil a whole UTF-8 list because of one broken letter', async () => {
    const good = strToU8('Ação, Notícias, Séries, São João, ');
    const body = new Uint8Array([...good, 0xc3, 0x2c, ...good]);
    const text = await readWith(body);
    expect(text.match(/Notícias/g)).toHaveLength(2);
  });

  // The first letter above ASCII may be the last byte of a piece.
  it('reads an old list whatever the place where it is cut', async () => {
    const body = Uint8Array.from('Lan\u00e7amentos', (letter) => letter.charCodeAt(0));
    for (let size = 1; size <= body.length; size += 1) {
      expect(await readWith(body, size), `pieces of ${size}`).toBe('Lançamentos');
    }
  });

  it('uses the character set of the guide even if the first piece is short', async () => {
    const head = '<?xml version="1.0" encoding="windows-1251"?><tv>';
    const body = new Uint8Array([...strToU8(head), 0xcf, 0xf0, 0xe8]);
    expect(await readWith(body)).toBe(`${head}При`);
    expect(await readWith(body, 20)).toBe(`${head}При`);
  });
});

describe('no space left', () => {
  /** From the write number `from` on, all of them fail. Tells how many there were. */
  function fillUp(from: number): () => number {
    const put = IDBObjectStore.prototype.put;
    let writes = 0;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      writes += 1;
      const request = key === undefined ? put.call(this, value) : put.call(this, value, key);
      if (writes >= from) outOfSpace(this);
      return request;
    });
    return () => writes;
  }

  const now = Date.now();
  const time = (at: number) => new Date(at).toISOString().replace(/\D/g, '').slice(0, 14);
  const guide = (title: string) =>
    `<tv>${Array.from(
      { length: 1800 },
      (_, i) =>
        `<programme start="${time(now)}" stop="${time(now + 3_600_000)}" channel="c${i % 1500}"><title>${title}</title></programme>`,
    ).join('')}</tv>`;
  const own = profile('a', { guide: `${HOST}/guide` });
  let version = 'old';

  beforeEach(async () => {
    version = 'old';
    network(({ pathname }) =>
      pieces(pathname === '/guide' ? guide(version) : list(version, 1500), 16_384),
    );
    await library.saveProfile(own);
    await library.importCatalog(own);
    await library.importGuide(own);
    version = 'new';
  });

  const firstTitle = async () => {
    const reader = await library.guide('a');
    const [programme] = (await reader?.programmes({ guide: 'c0', name: '' })) ?? [];
    reader?.close();
    return programme?.title;
  };

  /** Runs the update with less and less space, until one that has enough. */
  async function squeeze(
    task: 'importCatalog' | 'importGuide',
    check: (at: string) => Promise<void>,
  ) {
    let failures = 0;
    for (let from = 1; ; from += 1) {
      const writes = fillUp(from);
      const code = await codeOf(library[task](own));
      vi.restoreAllMocks();
      if (writes() < from) {
        expect(code).toBe('done');
        return failures;
      }
      failures += 1;
      expect(code, `write ${from}`).toBe('storage');
      await check(`write ${from}`);
    }
  }

  it('keeps the list that there was, whatever the write that fails', async () => {
    const catalogs = async () => (await spaces()).filter((space) => space.includes('/catalogs/'));
    const saved = await catalogs();
    const failures = await squeeze('importCatalog', async (at) => {
      expect(await firstName('a'), at).toBe('old 0');
      expect(await catalogs(), at).toEqual(saved);
    });
    // The name of the space, the blocks and the manifest.
    expect(failures).toBeGreaterThanOrEqual(3);
    expect(await firstName('a')).toBe('new 0');
    expect(await catalogs()).toHaveLength(1);
  });

  // The guide has nothing to give its place to here: it is the guide itself.
  it('keeps the guide that there was, whatever the write that fails', async () => {
    const failures = await squeeze('importGuide', async (at) => {
      expect(await firstName('a'), at).toBe('old 0');
      expect(await firstTitle(), at).toBe('old');
    });
    expect(failures).toBeGreaterThanOrEqual(3);
    expect(await firstTitle()).toBe('new');
  });

  // Cleaning up is a favor: without it, the lists already saved still work.
  it('opens the app even when the cleaning up fails', async () => {
    let refused = 0;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
    ) {
      refused += 1;
      outOfSpace(this);
      return undefined as unknown as IDBRequest<undefined>;
    });
    // The previous list stays on the disk, and the next opening tries again.
    expect(await codeOf(library.importCatalog(own))).toBe('done');
    library.close();
    library = await Library.open(options());
    expect(await firstName('a')).toBe('new 0');
    await library.recovered;
    expect(refused).toBeGreaterThanOrEqual(2);
  });
});

describe('several imports', () => {
  it('takes them one at a time, of the same list and of others', async () => {
    let open = 0;
    let most = 0;
    const createWorker = () => {
      const worker = localWorker();
      const { terminate } = worker;
      open += 1;
      most = Math.max(most, open);
      worker.terminate = () => {
        open -= 1;
        terminate();
      };
      return worker;
    };
    library.close();
    library = await Library.open({ ...options(), createWorker });
    network(({ pathname }) => pieces(list(pathname.slice(1), 700), 4096));
    const [a, b] = [profile('a'), profile('b')];
    await library.saveProfile(a);
    await library.saveProfile(b);
    const manifests = await Promise.all([a, b, a, a, b].map((each) => library.importCatalog(each)));
    expect(most).toBe(1);
    expect(manifests.map(({ generation }) => generation)).toEqual([1, 1, 2, 3, 2]);
    expect([await firstName('a'), await firstName('b')]).toEqual(['a 0', 'b 0']);
    expect(await spaces()).toHaveLength(2);
  });

  it('a failure in the middle of the queue does not reach the others', async () => {
    network(({ pathname }) =>
      pathname === '/b' ? new Response(null, { status: 500 }) : pieces(list('x', 5)),
    );
    for (const id of ['a', 'b', 'c']) await library.saveProfile(profile(id));
    const codes = ['a', 'b', 'c'].map((id) => codeOf(library.importCatalog(profile(id))));
    expect(await Promise.all(codes)).toEqual(['done', 'unavailable', 'done']);
  });

  // UX-3: whoever cancels must not wait for the list of someone else.
  it('answers at once to a cancel in the queue', async () => {
    network(() => silent());
    await library.saveProfile(profile('slow'));
    await library.saveProfile(profile('b'));
    const slow = codeOf(library.importCatalog(profile('slow')));
    const controller = new AbortController();
    const waiting = codeOf(library.importCatalog(profile('b'), { signal: controller.signal }));
    controller.abort();
    expect(await Promise.race([waiting, late(500)])).toBe('cancelled');
    library.close();
    expect(await slow).toBe('cancelled');
  });

  it('deletes a list that waits in the queue, without touching the one that runs', async () => {
    network(({ pathname }) => pieces(list(pathname.slice(1), 3000), 2048));
    for (const id of ['a', 'b']) {
      await library.saveProfile(profile(id));
      await library.importCatalog(profile(id));
    }
    const running = codeOf(library.importCatalog(profile('a')));
    const waiting = codeOf(library.importCatalog(profile('b')));
    await library.removeProfile('b');
    expect(await library.catalog('b')).toBeNull();
    expect(await Promise.all([running, waiting])).toEqual(['done', 'cancelled']);
    expect(await firstName('a')).toBe('a 0');
    expect(await library.catalog('b')).toBeNull();
    expect(await spaces()).toHaveLength(1);
  });

  // In Xtream the catalog keeps only numbers: with another server they open something else.
  it('does not save the list of the old address after the profile was edited', async () => {
    network(({ pathname }) => pieces(list(pathname.slice(1), 3000), 1024));
    const old = profile('a', { address: `${HOST}/before` });
    await library.saveProfile(old);
    let edited: Promise<void> | null = null;
    const running = library.importCatalog(old, {
      onProgress: () => {
        edited ??= library.saveProfile({ ...old, address: `${HOST}/after` });
      },
    });
    await codeOf(running);
    await edited;
    expect(edited).not.toBeNull();
    expect(await firstName('a')).not.toBe('before 0');
  });
});

describe('a screen that reads during the update', () => {
  it('never gets a mix of two lists', async () => {
    let version = 1;
    network(() => pieces(list(`v${version}`, 4000), 8192));
    const own = profile('a');
    await library.saveProfile(own);
    await library.importCatalog(own);
    let updating = true;
    const seen = new Set<string>();
    const screen = async () => {
      let reader = await library.catalog('a');
      for (let turn = 0; updating; turn += 1) {
        const start = (turn * 397) % 3900;
        try {
          const items = (await reader?.items('channels', null, start, 80)) ?? [];
          const versions = new Set(items.map((item) => item.name.split(' ')[0]));
          expect(items).toHaveLength(80);
          expect([...versions]).toEqual([`v${reader?.manifest.generation}`]);
          versions.forEach((each) => seen.add(each ?? ''));
        } catch (error) {
          expect(error).toMatchObject({ code: 'outdated' });
          reader?.close();
          reader = await library.catalog('a');
        }
        await new Promise(setImmediate);
      }
      reader?.close();
    };
    const screens = [screen(), screen()];
    for (version = 2; version <= 4; version += 1) await library.importCatalog(own);
    updating = false;
    await Promise.all(screens);
    expect(seen.size).toBeGreaterThan(1);
    expect(await firstName('a')).toBe('v4 0');
    expect(await spaces()).toHaveLength(1);
  });
});

describe('panel', () => {
  const panel = (answers: Record<string, string>) =>
    network(({ searchParams }) => {
      const action = searchParams.get('action');
      return pieces(action ? (answers[action] ?? '[]') : '{"user_info":{"auth":1}}', 50);
    });
  const live = '[{"stream_id":1,"name":"Um","category_id":"1"}]';
  const movies = '[{"stream_id":2,"name":"Filme","category_id":"1"}]';

  it('reads swapped types, items that are not objects and repeated categories', async () => {
    panel({
      get_live_categories:
        '[{"category_id":1,"category_name":"Um"},{"category_id":"1","category_name":"De novo"},null,{"category_id":null}]',
      get_live_streams:
        '{"5":{"stream_id":"5","name":7,"category_id":1,"num":"x"},"6":{"stream_id":6,"name":"Seis","category_id":null},"7":{"stream_id":{},"name":"Sem número"}}',
      get_vod_categories: '{}',
      get_vod_streams:
        '[null,1,"a",{"stream_id":2,"name":"Filme","category_id":[1],"rating":{},"container_extension":null}]',
      get_series: 'null',
    });
    const own = xtreamProfile(HOST);
    await library.saveProfile(own);
    const manifest = await library.importCatalog(own);
    expect(manifest.categories.channels).toMatchObject([
      { id: '1', name: 'Um', count: 1 },
      { id: '', name: '', count: 1 },
    ]);
    expect(manifest.ignored).toBe(1);
    const reader = await library.catalog(own.id);
    expect(await reader?.items('channels', '1', 0, 9)).toMatchObject([
      { id: '5', name: '7', number: null },
    ]);
    expect(await reader?.items('movies', null, 0, 9)).toMatchObject([
      { id: '2', rating: null, extension: 'mp4' },
    ]);
    reader?.close();
  });

  // CAT-2: with HTTP 200, a refusal in one section must not erase its items.
  it.each([
    ['a refused account', '{"user_info":{"auth":0}}'],
    ['an error', '{"error":"busy"}'],
    ['a text', '"Too many connections"'],
    ['nothing at all', ''],
  ])('keeps the channels when the update gets %s in their place', async (_, answer) => {
    const own = xtreamProfile(HOST);
    await library.saveProfile(own);
    panel({ get_live_streams: live, get_vod_streams: movies });
    await library.importCatalog(own);
    panel({ get_live_streams: answer, get_vod_streams: movies });
    await codeOf(library.importCatalog(own));
    expect((await library.catalog(own.id))?.count('channels')).toBe(1);
  });
});

it('imports 50 thousand items in 5 thousand groups, in small pieces', async () => {
  network(() => pieces(list('x', 50_000, 5000), 1024));
  const own = profile('a');
  await library.saveProfile(own);
  const start = performance.now();
  const manifest = await library.importCatalog(own);
  expect(performance.now() - start).toBeLessThan(8000);
  expect(manifest.categories.channels).toHaveLength(5000);
  const reader = await library.catalog('a');
  expect(await reader?.items('channels', 'G4999', 0, 20)).toHaveLength(10);
  expect(await reader?.items('channels', null, 49_990, 20)).toHaveLength(10);
  reader?.close();
}, 20_000);
