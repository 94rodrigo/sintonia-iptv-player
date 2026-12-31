import { isLocal, mayReachHome, needsProxy, parseAddress } from '../domain/address';
import { Failure, toFailure } from '../domain/failure';
import type { Programme } from '../domain/guide';
import { withoutAddress, type Mark } from '../domain/marks';
import { isSameList, isSameSource, type Profile } from '../domain/profile';
import type { Details, SeriesEpisode } from '../domain/xtream';
import { CatalogReader, GuideReader } from './catalogReader';
import {
  marksOf,
  openDatabase,
  read,
  readAll,
  removeBlocks,
  removeGuides,
  sweep,
  transact,
  type StoreName,
} from './database';
import type { CatalogManifest, GuideManifest, Progress } from './importCatalog';
import type {
  ImportReply,
  ImportRequest,
  RestRequest,
  SearchReply,
  SearchRequest,
} from './protocol';
import {
  channelGuide,
  movieDetails,
  seriesDetails,
  testConnection,
  type Connection,
} from './provider';

export interface LibraryOptions {
  name?: string;
  createWorker: () => Worker;
  /** Local proxy for the lists that need their own User-Agent. */
  openProxy: (
    userAgent: string,
    onClosed?: () => void,
  ) => Promise<{ prefix: string; close: () => void }>;
}

type Relay = Awaited<ReturnType<LibraryOptions['openProxy']>>;

export interface ImportOptions {
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
  /** Address of the file, which can be read only once. */
  source?: string | null;
}

const DEFAULT_PROFILE = 'default-profile';
const EVERYTHING: StoreName[] = ['profiles', 'settings', 'catalogs', 'guides', 'marks'];
/** The list has another server, and its marks may be of other films. */
const movedKey = (profile: string) => `moved:${profile}`;
/** Marks looked at to tell whether two servers have the same list. */
const SAMPLE = 8;

export interface Search {
  ask: (query: string) => void;
  close: () => void;
}

/** The lists of the user and what was downloaded from them. */
export class Library {
  /** How many unfinished lists an interrupted import had left. */
  recovered: Promise<number> = Promise.resolve(0);
  /** The one that is importing. */
  private importer: Worker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly running = new Map<string, Set<AbortController>>();
  /** The proxy of the player, which stays open from one channel to the next. */
  private relay: { userAgent: string; proxy: Promise<Relay> } | null = null;

  private constructor(
    private readonly database: IDBDatabase,
    private readonly options: LibraryOptions,
  ) {}

  /**
   * Resolves without waiting for the cleaning, which is only useful, and must
   * not keep the user from the lists.
   */
  static async open(options: LibraryOptions): Promise<Library> {
    const library = new Library(await openDatabase(options.name), options);
    library.recovered = library.inTurn(() => sweep(library.database)).catch(() => 0);
    return library;
  }

  close(): void {
    this.closeRelay();
    for (const id of this.running.keys()) this.cancel(id);
    this.database.close();
  }

  profiles(): Promise<Profile[]> {
    return readAll<Profile>(this.database, 'profiles');
  }

  async defaultProfile(): Promise<string | null> {
    return (await read<string>(this.database, 'settings', DEFAULT_PROFILE)) ?? null;
  }

  setDefaultProfile(id: string): Promise<void> {
    return transact<undefined>(this.database, 'settings', 'readwrite', (transaction) => {
      transaction.objectStore('settings').put(id, DEFAULT_PROFILE);
    });
  }

  /**
   * The first profile becomes the default one. A change of server or account
   * cancels the import in progress, which would save the list of the old one.
   * What was downloaded from another server or user is deleted. The favorites
   * and what was watched stay, since it is mostly the same person with a new
   * account, but without the addresses of the old one.
   */
  async saveProfile(profile: Profile): Promise<void> {
    if (profile.type !== 'file' && !parseAddress(profile.address)) throw new Failure('format');
    let moved = false;
    let useless = false;
    await transact<undefined>(this.database, EVERYTHING, 'readwrite', (transaction) => {
      const settings = transaction.objectStore('settings');
      const profiles = transaction.objectStore('profiles');
      const old = profiles.get(profile.id) as IDBRequest<Profile | undefined>;
      old.onsuccess = () => {
        const { result } = old;
        moved = result !== undefined && !isSameSource(result, profile);
        if (!result || isSameList(result, profile)) return;
        useless = true;
        transaction.objectStore('catalogs').delete(profile.id);
        transaction.objectStore('guides').delete(profile.id);
        // In M3U, the identifiers have the server in them. In Xtream they are
        // only numbers, which another provider also uses.
        if (result.type !== profile.type) {
          transaction.objectStore('marks').delete(marksOf(profile.id));
        } else if (profile.type !== 'xtream') {
          const marks = transaction.objectStore('marks').openCursor(marksOf(profile.id));
          marks.onsuccess = () => {
            const cursor = marks.result;
            if (!cursor) return;
            cursor.update(withoutAddress(cursor.value as Mark));
            cursor.continue();
          };
        } else if (result.address !== profile.address) {
          settings.put(true, movedKey(profile.id));
        }
      };
      profiles.put(profile);
      const current = settings.get(DEFAULT_PROFILE);
      current.onsuccess = () => {
        if (current.result === undefined) settings.put(profile.id, DEFAULT_PROFILE);
      };
    });
    if (moved) this.cancel(profile.id);
    if (useless) this.clean();
  }

  /** Deletes the blocks that nothing uses, when no import is running. */
  private clean(): void {
    void this.inTurn(() => sweep(this.database)).catch(() => undefined);
  }

  /** Deletes the account and everything that came from it. */
  async removeProfile(id: string): Promise<void> {
    this.cancel(id);
    await transact<undefined>(this.database, EVERYTHING, 'readwrite', (transaction) => {
      const profiles = transaction.objectStore('profiles');
      const settings = transaction.objectStore('settings');
      profiles.delete(id);
      transaction.objectStore('catalogs').delete(id);
      transaction.objectStore('guides').delete(id);
      transaction.objectStore('marks').delete(marksOf(id));
      settings.delete(movedKey(id));
      const current = settings.get(DEFAULT_PROFILE);
      current.onsuccess = () => {
        if (current.result !== id) return;
        const left = profiles.getAllKeys();
        left.onsuccess = () => {
          const [heir] = left.result;
          if (heir === undefined) settings.delete(DEFAULT_PROFILE);
          else settings.put(heir, DEFAULT_PROFILE);
        };
      };
    });
    // If the app closes before this ends, the next opening finishes it.
    await removeBlocks(this.database, id).catch((error: unknown) => {
      this.clean();
      throw error;
    });
  }

  /** What is known of every list that was already imported. */
  manifests(): Promise<CatalogManifest[]> {
    return readAll<CatalogManifest>(this.database, 'catalogs');
  }

  /** Tries the address and the account of a profile, which may not be saved. */
  async test(profile: Profile, signal?: AbortSignal): Promise<Connection> {
    const proxy = await this.proxyFor(profile);
    try {
      return await testConnection(profile, { proxy: proxy?.prefix ?? null, signal });
    } finally {
      proxy?.close();
    }
  }

  /** The saved list, or null when it was never imported. */
  async catalog(profile: string): Promise<CatalogReader<CatalogManifest> | null> {
    const manifest = await read<CatalogManifest>(this.database, 'catalogs', profile);
    return manifest ? new CatalogReader(this.database, manifest) : null;
  }

  async guide(profile: string): Promise<GuideReader<GuideManifest> | null> {
    const manifest = await read<GuideManifest>(this.database, 'guides', profile);
    return manifest ? new GuideReader(this.database, manifest) : null;
  }

  /** What a panel says of one channel, for when the whole guide has none of it. */
  async channelGuide(profile: Profile, channel: string): Promise<Programme[]> {
    return channelGuide(profile, channel, { proxy: await this.prefixFor(profile) });
  }

  /** The proxy of the player, which is already open. */
  private async prefixFor(profile: Profile): Promise<string | null> {
    return needsProxy(profile) ? (await this.openRelay(profile)).prefix : null;
  }

  async movieDetails(profile: Profile, id: string): Promise<Details> {
    return movieDetails(profile, id, { proxy: await this.prefixFor(profile) });
  }

  async seriesDetails(
    profile: Profile,
    id: string,
  ): Promise<Details & { episodes: SeriesEpisode[] }> {
    return seriesDetails(profile, id, { proxy: await this.prefixFor(profile) });
  }

  /** The favorites of a list, and what was watched of it. */
  marks(profile: string): Promise<Mark[]> {
    return transact<Mark[]>(this.database, 'marks', 'readonly', (transaction, done) => {
      const all = transaction.objectStore('marks').getAll(marksOf(profile)) as IDBRequest<Mark[]>;
      all.onsuccess = () => done(all.result);
    });
  }

  /** Does nothing when the profile was deleted meanwhile. */
  saveMarks(profile: string, marks: readonly Mark[]): Promise<void> {
    return transact<undefined>(this.database, ['profiles', 'marks'], 'readwrite', (transaction) => {
      const owner = transaction.objectStore('profiles').count(profile);
      owner.onsuccess = () => {
        if (owner.result === 0) return;
        for (const mark of marks) transaction.objectStore('marks').put(mark);
      };
    });
  }

  removeMark({ profile, type, kind, id }: Mark): Promise<void> {
    return transact<undefined>(this.database, 'marks', 'readwrite', (transaction) => {
      transaction.objectStore('marks').delete([profile, type, kind, id]);
    });
  }

  /**
   * A provider that only changed its address goes on with the same list. If it
   * is another one, the marks would open other films.
   */
  private async settleMarks(profile: string): Promise<void> {
    const key = movedKey(profile);
    if (!(await read<boolean>(this.database, 'settings', key))) return;
    const marks = await this.marks(profile);
    const reader = await this.catalog(profile);
    if (!reader) return;
    let isSame = marks.length === 0;
    for (const { kind, id, item, origin } of marks.slice(0, SAMPLE)) {
      const { category, index } = origin;
      const place = await reader.find(kind, category, id, index);
      const [found] = place === null ? [] : await reader.items(kind, category, place, 1);
      isSame = isSame || found?.name === item.name;
      if (isSame) break;
    }
    reader.close();
    await transact<undefined>(this.database, ['settings', 'marks'], 'readwrite', (transaction) => {
      transaction.objectStore('settings').delete(key);
      if (!isSame) transaction.objectStore('marks').delete(marksOf(profile));
    });
  }

  /** Looks for names in a list, away from the screen. One question at a time. */
  openSearch(profile: string, onReply: (reply: SearchReply) => void): Search {
    const worker = this.options.createWorker();
    const send = (request: SearchRequest) => worker.postMessage(request);
    worker.onmessage = ({ data }: MessageEvent<SearchReply>) => onReply(data);
    worker.onerror = (event) => {
      // Its text may have a name of the list, so it goes no further.
      event.preventDefault();
      onReply({ type: 'failed', code: 'unknown' });
    };
    send({ task: 'search', database: this.database.name, profile });
    return {
      ask: (query) => send({ task: 'ask', query }),
      close: () => worker.terminate(),
    };
  }

  /** Downloads the list again. The saved one stays valid until the end. */
  async importCatalog(profile: Profile, options: ImportOptions = {}): Promise<CatalogManifest> {
    const manifest = (await this.enqueue('catalog', profile, options)) as CatalogManifest;
    // If the TV ends the app now, the next update does it.
    await this.settleMarks(profile.id).catch(() => undefined);
    return manifest;
  }

  importGuide(profile: Profile, options: ImportOptions = {}): Promise<GuideManifest> {
    return this.enqueue('guide', profile, options) as Promise<GuideManifest>;
  }

  private async proxyFor(profile: Profile) {
    if (!needsProxy(profile)) return null;
    return this.options.openProxy(profile.userAgent.trim() || navigator.userAgent);
  }

  /**
   * Address that the player asks for: the one of the stream, or the one of the
   * local proxy that sends the User-Agent of the list. `again` starts another
   * proxy, for when the service was stopped behind the back of the app.
   */
  async streamAddress(profile: Profile, address: string, again = false): Promise<string> {
    if (!needsProxy({ ...profile, address })) return address;
    if (again) this.closeRelay();
    const { prefix } = await this.openRelay(profile);
    // An address that is openly at home only gets here when the user asks for it.
    const isForeign = !isLocal(address) && !mayReachHome(address, profile.address);
    return `${prefix}${isForeign ? '0/' : ''}${encodeURIComponent(address)}`;
  }

  /** Gets the service ready, which takes seconds to start when it was stopped. */
  prepareStreams(profile: Profile | undefined): void {
    if (!profile || !needsProxy(profile)) this.closeRelay();
    else this.openRelay(profile).catch(() => undefined);
  }

  private openRelay(profile: Profile): Promise<Relay> {
    const userAgent = profile.userAgent.trim() || navigator.userAgent;
    if (this.relay?.userAgent === userAgent) return this.relay.proxy;
    this.closeRelay();
    // The next one who needs it opens another.
    const forget = () => {
      if (this.relay?.proxy === proxy) this.relay = null;
    };
    const proxy = this.options.openProxy(userAgent, forget);
    this.relay = { userAgent, proxy };
    proxy.catch(forget);
    return proxy;
  }

  private closeRelay(): void {
    this.relay?.proxy.then(({ close }) => close()).catch(() => undefined);
    this.relay = null;
  }

  private cancel(profile: string): void {
    this.running.get(profile)?.forEach((controller) => controller.abort());
  }

  /** One import at a time: two of them would dispute memory and network. */
  private enqueue(
    task: ImportRequest['task'],
    profile: Profile,
    { onProgress, signal, source = null }: ImportOptions,
  ): Promise<CatalogManifest | GuideManifest> {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel);
    const running = this.running.get(profile.id) ?? new Set();
    this.running.set(profile.id, running.add(controller));
    let started = false;
    const given = this.inTurn(() => {
      started = true;
      return this.run(task, profile, source, controller.signal, onProgress).finally(() => {
        signal?.removeEventListener('abort', cancel);
        running.delete(controller);
      });
    });
    // Who gives up in the queue does not wait for the import in front.
    const givenUp = new Promise<never>((_, reject) => {
      const giveUp = () => {
        if (!started) reject(new Failure('cancelled'));
      };
      if (controller.signal.aborted) giveUp();
      else controller.signal.addEventListener('abort', giveUp);
    });
    return Promise.race([given, givenUp]);
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** For this long, an import on its way takes less of the TV. */
  giveWay(ms: number): void {
    this.importer?.postMessage({ task: 'rest', ms } satisfies RestRequest);
  }

  private async run(
    task: ImportRequest['task'],
    profile: Profile,
    source: string | null,
    signal: AbortSignal,
    onProgress?: (progress: Progress) => void,
  ): Promise<CatalogManifest | GuideManifest> {
    if (signal.aborted) throw new Failure('cancelled');
    // A file is already in this TV.
    const proxy = source === null ? await this.proxyFor(profile) : null;
    try {
      const request: ImportRequest = {
        task,
        database: this.database.name,
        job: { profile, proxy: proxy?.prefix ?? null, source, now: Date.now() },
      };
      return await this.work(request, signal, onProgress).catch(async (error: unknown) => {
        if (task !== 'catalog' || toFailure(error).code !== 'storage') throw error;
        await sweep(this.database);
        // The guides give their place to the lists, and come back later.
        const removed = await removeGuides(this.database);
        // The file would have to be sent again.
        if (removed === 0 || source !== null) throw error;
        return this.work(request, signal, onProgress);
      });
    } catch (error) {
      throw toFailure(error);
    } finally {
      proxy?.close();
      // The previous list, or what an import that failed left behind. If it
      // does not work now, it will when the app opens again.
      await sweep(this.database).catch(() => undefined);
    }
  }

  private work(
    request: ImportRequest,
    signal: AbortSignal,
    onProgress?: (progress: Progress) => void,
  ): Promise<CatalogManifest | GuideManifest> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Failure('cancelled'));
        return;
      }
      const worker = this.options.createWorker();
      this.importer = worker;
      // For the measures on the TV, which cannot see a worker.
      const mark = `sintonia:${request.task}`;
      performance.mark(mark);
      const finish = () => {
        signal.removeEventListener('abort', cancel);
        if (this.importer === worker) this.importer = null;
        performance.clearMarks(mark);
        worker.terminate();
      };
      const cancel = () => {
        finish();
        reject(new Failure('cancelled'));
      };
      signal.addEventListener('abort', cancel);
      worker.onmessage = ({ data }: MessageEvent<ImportReply>) => {
        if (data.type === 'progress') {
          onProgress?.(data.progress);
          return;
        }
        finish();
        if (data.type === 'done') resolve(data.manifest);
        else reject(new Failure(data.code, data.status));
      };
      worker.onerror = (event) => {
        // Its text may name an address, so it goes no further.
        event.preventDefault();
        finish();
        reject(new Failure('unknown'));
      };
      worker.postMessage(request);
    });
  }
}
