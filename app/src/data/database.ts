import type { Block } from '../domain/blocks';
import { isSameSource, type Profile } from '../domain/profile';
import { Failure, toFailure } from '../domain/failure';
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';

/** 2 brought the favorites and what was watched. */
const VERSION = 2;
const BLOCKS_VERSION = 1;
export type StoreName =
  | 'profiles'
  | 'settings'
  | 'catalogs'
  | 'guides'
  | 'spaces'
  | 'marks'
  | 'blocks'
  | 'files'
  | 'choices'
  | 'accounts';
/** What a set of blocks belongs to, with the store of its manifest. */
export type BlockSet = 'catalogs' | 'guides';

/** A manifest names the generation of blocks that is valid. */
export interface Manifest {
  profile: string;
  generation: number;
  updatedAt: number;
  /** Compressed size of the blocks. */
  bytes: number;
}

/** Better an error with a way out than a screen that waits forever. */
const OPEN_MS = 10_000;

/** `create` receives the version that was there, or 0. */
function open(
  name: string,
  version: number,
  create: ((database: IDBDatabase, from: number) => void) | null,
) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, version);
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new Failure('timeout'));
    }, OPEN_MS);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (create) create(request.result, oldVersion);
      // Only reading: a database that is gone must not come back empty.
      else request.transaction?.abort();
    };
    request.onsuccess = () => {
      const database = request.result;
      clearTimeout(timer);
      if (late) {
        database.close();
        return;
      }
      // Lets another part of the app delete it.
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(toFailure(request.error));
    };
  });
}

/** Profiles, and what is known of their lists. The lists are elsewhere. */
export const openDatabase = (name = 'sintonia'): Promise<IDBDatabase> =>
  open(name, VERSION, (database, from) => {
    if (from < 1) {
      database.createObjectStore('profiles', { keyPath: 'id' });
      database.createObjectStore('settings');
      database.createObjectStore('catalogs', { keyPath: 'profile' });
      database.createObjectStore('guides', { keyPath: 'profile' });
      // Name of every database of blocks that exists: Chromium 68 cannot list them.
      database.createObjectStore('spaces');
    }
    database.createObjectStore('marks', { keyPath: ['profile', 'type', 'kind', 'id'] });
  });

/** Subtitles, away from the lists: nothing that goes wrong here may reach them. */
export const openSubtitles = (name = 'sintonia-subtitles'): Promise<IDBDatabase> =>
  open(name, 1, (database) => {
    database.createObjectStore('files', { keyPath: 'key' }).createIndex('at', 'at');
    database.createObjectStore('choices', { keyPath: 'title' }).createIndex('at', 'at');
    database.createObjectStore('accounts');
  });

/** Every mark of a profile: a list comes after any text in the order of the keys. */
export const marksOf = (profile: string): IDBKeyRange =>
  IDBKeyRange.bound([profile], [profile, []]);

/**
 * Each generation of blocks has a database of its own, and two names take
 * turns. Chromium frees the space of a deleted database at once, while rows
 * deleted inside one go on using up to 20 MB, more than half of what the TV
 * gives to the app.
 */
const spaceOf = (
  main: IDBDatabase,
  { profile, generation }: Pick<Manifest, 'profile' | 'generation'>,
  set: BlockSet,
) => [main.name, set, generation % 2, profile].join('/');

const REMOVE_MS = 10_000;

function removeDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Failure('timeout')), REMOVE_MS);
    // Waits for the readers, which close when they are told.
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve();
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(toFailure(request.error));
    };
  });
}

/** Resolves only when the data is really saved: the TV may end the app next. */
export function transact<T>(
  database: IDBDatabase,
  stores: StoreName | StoreName[],
  mode: IDBTransactionMode,
  work: (transaction: IDBTransaction, done: (value: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    let value: T;
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () => reject(toFailure(transaction.error));
    work(transaction, (result) => {
      value = result;
    });
  });
}

export const read = <T>(database: IDBDatabase, store: StoreName, key: IDBValidKey) =>
  transact<T | undefined>(database, store, 'readonly', (transaction, done) => {
    const request = transaction.objectStore(store).get(key) as IDBRequest<T | undefined>;
    request.onsuccess = () => done(request.result);
  });

export const readAll = <T>(database: IDBDatabase, store: StoreName) =>
  transact<T[]>(database, store, 'readonly', (transaction, done) => {
    const request = transaction.objectStore(store).getAll() as IDBRequest<T[]>;
    request.onsuccess = () => done(request.result);
  });

const COMPRESSION = 1;
/** The TV takes around 40 ms for each transaction, whatever its size. */
const BLOCKS_AT_ONCE = 8;

/** Saves the blocks of a new generation, next to the one in use. */
export class BlockWriter {
  bytes = 0;
  /** Milliseconds spent saving. */
  ms = 0;
  private waiting: { number: number; data: Uint8Array }[] = [];

  private constructor(
    private readonly main: IDBDatabase,
    private readonly blocks: IDBDatabase,
    private readonly set: BlockSet,
    private readonly generation: number,
  ) {}

  static async create(main: IDBDatabase, manifest: Manifest, set: BlockSet): Promise<BlockWriter> {
    const space = spaceOf(main, manifest, set);
    await transact<undefined>(main, 'spaces', 'readwrite', (transaction) => {
      transaction.objectStore('spaces').put(true, space);
    });
    // An interrupted import may have left something with this same name.
    await removeDatabase(space);
    const blocks = await open(space, BLOCKS_VERSION, (database) =>
      database.createObjectStore('blocks'),
    );
    return new BlockWriter(main, blocks, set, manifest.generation);
  }

  /** `rest` comes between two blocks. */
  async write(blocks: Block[], rest?: () => Promise<void>): Promise<void> {
    for (const { number, rows } of blocks) {
      await rest?.();
      const data = deflateSync(strToU8(rows.join('\n')), { level: COMPRESSION });
      this.bytes += data.length;
      this.waiting.push({ number, data });
    }
    if (this.waiting.length >= BLOCKS_AT_ONCE) await this.flush();
  }

  private async flush(): Promise<void> {
    const packed = this.waiting;
    this.waiting = [];
    if (packed.length === 0) return;
    const started = performance.now();
    await transact<undefined>(this.blocks, 'blocks', 'readwrite', (transaction) => {
      const store = transaction.objectStore('blocks');
      for (const { number, data } of packed) store.put(data, [this.generation, number]);
    });
    this.ms += performance.now() - started;
  }

  /**
   * Makes the new generation the valid one, in a single step. Fails when the
   * profile was deleted or changed meanwhile, or when the cleaning after a
   * cancelled import already took the blocks.
   */
  async commit(manifest: Manifest, profile: Profile): Promise<void> {
    await this.flush();
    this.blocks.close();
    const space = spaceOf(this.main, manifest, this.set);
    let useless = false;
    const stores: StoreName[] = ['profiles', 'spaces', this.set];
    await transact<undefined>(this.main, stores, 'readwrite', (transaction) => {
      const owner = transaction.objectStore('profiles').get(profile.id) as IDBRequest<
        Profile | undefined
      >;
      const blocks = transaction.objectStore('spaces').count(space);
      // The answers come in the order of the requests.
      blocks.onsuccess = () => {
        const { result } = owner;
        useless = !result || !isSameSource(result, profile) || blocks.result === 0;
        if (useless) transaction.abort();
        else transaction.objectStore(this.set).put(manifest);
      };
    }).catch((error: unknown) => {
      throw useless ? new Failure('cancelled') : error;
    });
  }

  close(): void {
    this.blocks.close();
  }
}

/** Reads the blocks of one generation, while it is the valid one. */
export class BlockSource {
  private blocks: Promise<IDBDatabase> | null = null;

  constructor(
    private readonly main: IDBDatabase,
    private readonly manifest: Manifest,
    private readonly set: BlockSet,
  ) {}

  /** The rows of each block, all read in a single step. */
  async rows(numbers: readonly number[]): Promise<string[][]> {
    // Opened once: after a new import, the same name holds another list.
    this.blocks ??= open(spaceOf(this.main, this.manifest, this.set), BLOCKS_VERSION, null);
    const { generation } = this.manifest;
    const found: Uint8Array[] = [];
    try {
      await transact<undefined>(await this.blocks, 'blocks', 'readonly', (transaction) => {
        for (const number of numbers) {
          const request = transaction.objectStore('blocks').get([generation, number]);
          request.onsuccess = () => {
            const data = request.result as Uint8Array | undefined;
            if (data) found.push(data);
          };
        }
      });
    } catch {
      throw new Failure('outdated');
    }
    if (found.length < numbers.length) throw new Failure('outdated');
    return found.map((data) => strFromU8(inflateSync(data)).split('\n'));
  }

  close(): void {
    void this.blocks?.then(
      (database) => database.close(),
      () => undefined,
    );
  }
}

/**
 * Deletes the blocks that no manifest names: the previous list, those of a
 * deleted profile and what the TV interrupted. Must not run during an import.
 */
export async function sweep(main: IDBDatabase): Promise<number> {
  const valid = new Set<string>();
  for (const set of ['catalogs', 'guides'] as const) {
    for (const manifest of await readAll<Manifest>(main, set)) {
      valid.add(spaceOf(main, manifest, set));
    }
  }
  const spaces = await transact<string[]>(main, 'spaces', 'readonly', (transaction, done) => {
    const request = transaction.objectStore('spaces').getAllKeys() as IDBRequest<string[]>;
    request.onsuccess = () => done(request.result);
  });
  const useless = spaces.filter((space) => !valid.has(space));
  let removed = 0;
  for (const space of useless) {
    // One that cannot be deleted now must not hold the others.
    await removeSpace(main, space).then(
      () => (removed += 1),
      () => undefined,
    );
  }
  return removed;
}

async function removeSpace(main: IDBDatabase, space: string): Promise<void> {
  await removeDatabase(space);
  await transact<undefined>(main, 'spaces', 'readwrite', (transaction) => {
    transaction.objectStore('spaces').delete(space);
  });
}

/** Deletes all the guides, which can be downloaded again. Returns how many. */
export async function removeGuides(main: IDBDatabase): Promise<number> {
  const guides = await readAll<Manifest>(main, 'guides');
  await transact<undefined>(main, 'guides', 'readwrite', (transaction) => {
    transaction.objectStore('guides').clear();
  });
  for (const guide of guides) await removeSpace(main, spaceOf(main, guide, 'guides'));
  return guides.length;
}

/** Deletes every block of a profile, whose addresses may hold a password. */
export async function removeBlocks(main: IDBDatabase, profile: string): Promise<void> {
  for (const set of ['catalogs', 'guides'] as const) {
    for (const generation of [0, 1]) {
      await removeSpace(main, spaceOf(main, { profile, generation }, set));
    }
  }
}
