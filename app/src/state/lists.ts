import type { CatalogReader } from '../data/catalogReader';
import type { CatalogManifest, Progress } from '../data/importCatalog';
import type { Library } from '../data/library';
import type { Connection } from '../data/provider';
import { readSetting, writeSetting } from '../data/settings';
import type { Kind } from '../domain/catalog';
import { Failure, toFailure, type FailureCode } from '../domain/failure';
import {
  isSameList,
  isSameSource,
  needsRefresh,
  needsRefreshOnReturn,
  type Profile,
} from '../domain/profile';

export type Catalog = CatalogReader<CatalogManifest>;

export interface Summary {
  updatedAt: number;
  channels: number;
  movies: number;
  series: number;
  /** Part of the way was without encryption, although the address asks for it. */
  insecure: boolean;
}

export interface Importing {
  profile: string;
  /** Null until the first items arrive. */
  progress: Progress | null;
  /** Bytes of the file, when it is one that is being sent. */
  size?: number;
}

export interface ListsState {
  status: 'opening' | 'ready' | 'failed';
  profiles: readonly Profile[];
  /** The list in use. */
  current: string | null;
  /** What was saved of the list in use, or null when it was never imported. */
  catalog: Catalog | null;
  importing: Importing | null;
  /** Why the last update of each list failed. */
  failures: Readonly<Record<string, FailureCode>>;
  /** Of the lists that were already imported. */
  summaries: Readonly<Record<string, Summary>>;
  /** Lists whose update the TV interrupted, and that were not updated since. */
  interrupted: readonly string[];
}

/** A file on its way from the phone or computer. */
export interface Upload {
  /** Can be read only once. */
  address: string;
  size?: number;
  close: () => void;
}

interface Running {
  profile: string;
  controller: AbortController;
  result: Promise<CatalogManifest>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Between two updates that the app starts by itself. */
const PAUSE_MS = 10 * 60 * 1000;
/** After the first failure of the network, which may only be waking up. */
const RETRY_MS = 60 * 1000;
/** With a file, these only mean that whoever was sending it stopped. */
const OF_THE_SENDER: readonly FailureCode[] = ['offline', 'timeout', 'unavailable'];
const OF_THE_NETWORK: readonly FailureCode[] = ['offline', 'timeout', 'unavailable', 'interrupted'];

export function countOf({ categories }: CatalogManifest, kind: Kind): number {
  return categories[kind].reduce((sum, { count }) => sum + count, 0);
}

const summaryOf = (manifest: CatalogManifest): Summary => ({
  updatedAt: manifest.updatedAt,
  channels: countOf(manifest, 'channels'),
  movies: countOf(manifest, 'movies'),
  series: countOf(manifest, 'series'),
  insecure: manifest.insecure,
});

/** Lines with `<time> <profile>`, of the updates that did not get to the end. */
function readUnfinished(): Map<string, number> {
  const lines = (readSetting('unfinished') ?? '').split('\n');
  return new Map(
    lines.flatMap((line) => {
      const [, at, profile] = /^(\d+) (.+)$/.exec(line) ?? [];
      return at && profile ? [[profile, Number(at)] as const] : [];
    }),
  );
}

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

/** The lists as the screens see them. The only one that talks to the library. */
export class Lists {
  private state: ListsState = {
    status: 'opening',
    profiles: [],
    current: null,
    catalog: null,
    importing: null,
    failures: {},
    summaries: {},
    interrupted: [],
  };
  private readonly listeners = new Set<() => void>();
  private library: Library | null = null;
  private starting: Promise<void> | null = null;
  private running: Running | null = null;
  private offered: { id: string; upload: Upload } | null = null;
  private unfinished = readUnfinished();
  private readonly tries = new Map<string, { at: number; failures: number }>();

  constructor(private readonly openLibrary: () => Promise<Library>) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): ListsState => this.state;

  private set(part: Partial<ListsState>): void {
    this.state = { ...this.state, ...part };
    this.listeners.forEach((listener) => listener());
  }

  /** Opens the storage. Calling it again only does something after a failure. */
  start(): Promise<void> {
    if (this.starting && this.state.status !== 'failed') return this.starting;
    this.set({ status: 'opening' });
    this.starting = this.open().catch(() => {
      // The next try begins with a new connection.
      this.library?.close();
      this.library = null;
      this.set({ status: 'failed' });
    });
    return this.starting;
  }

  private async open(): Promise<void> {
    this.library ??= await this.openLibrary();
    const manifests = await this.library.manifests();
    this.set({
      summaries: Object.fromEntries(
        manifests.map((manifest) => [manifest.profile, summaryOf(manifest)]),
      ),
      interrupted: [...this.unfinished.keys()],
    });
    await this.reload();
    this.set({ status: 'ready' });
  }

  private get opened(): Library {
    if (!this.library) throw new Failure('storage');
    return this.library;
  }

  /** Reads the profiles again, and the list in use if it changed. */
  private async reload(): Promise<void> {
    const profiles = await this.opened.profiles();
    const chosen = await this.opened.defaultProfile();
    const current = profiles.find(({ id }) => id === chosen) ?? profiles[0];
    const next = current?.id ?? null;
    if (next === this.state.current) {
      this.set({ profiles });
      return;
    }
    const catalog = next === null ? null : await this.opened.catalog(next);
    const old = this.state.catalog;
    this.set({ profiles, current: next, catalog });
    old?.close();
  }

  /**
   * Looks for a newer version of the list in use. Returns false when there is
   * none, and what could not be read will not be read by trying again.
   */
  async reopen(): Promise<boolean> {
    const { current, catalog: old } = this.state;
    if (current === null) return false;
    const catalog = await this.opened.catalog(current);
    if (this.state.current !== current || this.state.catalog !== old) {
      catalog?.close();
      return true;
    }
    if (catalog && catalog.manifest.generation === old?.manifest.generation) {
      catalog.close();
      return false;
    }
    this.set({ catalog });
    old?.close();
    return true;
  }

  async save(profile: Profile): Promise<void> {
    const { id } = profile;
    const old = this.state.profiles.find((other) => other.id === id);
    try {
      await this.opened.saveProfile(profile);
      // It was reading the old address, or with the old account.
      if (old && !isSameSource(old, profile)) this.cancel(id);
      if (old && !isSameList(old, profile)) {
        // The library deleted what came from the other address.
        const { current, catalog, failures, summaries } = this.state;
        const isCurrent = current === id;
        this.set({
          failures: without(failures, id),
          summaries: without(summaries, id),
          ...(isCurrent && { catalog: null }),
        });
        if (isCurrent) catalog?.close();
      }
      await this.reload();
    } catch (error) {
      throw toFailure(error);
    }
  }

  async use(id: string): Promise<void> {
    try {
      await this.opened.setDefaultProfile(id);
      await this.reload();
    } catch (error) {
      throw toFailure(error);
    }
    this.refresh();
  }

  /** Deletes the account and everything that came from it. */
  async remove(id: string): Promise<void> {
    this.cancel(id);
    // An open reader would hold the deletion.
    if (this.state.current === id) this.state.catalog?.close();
    let problem: unknown = null;
    try {
      await this.opened.removeProfile(id);
    } catch (error) {
      problem = error;
    }
    await this.reload();
    // Without the profile, the library finishes the cleaning by itself.
    if (problem && this.state.profiles.some((profile) => profile.id === id)) {
      if (this.state.current === id) this.set({ catalog: await this.opened.catalog(id) });
      throw toFailure(problem);
    }
    this.finish(id);
    const { failures, summaries } = this.state;
    this.set({ failures: without(failures, id), summaries: without(summaries, id) });
  }

  test(profile: Profile, signal?: AbortSignal): Promise<Connection> {
    return this.opened.test(profile, signal);
  }

  /** The file of a list, for the update that comes next. */
  offerFile(id: string, upload: Upload): void {
    this.offered?.upload.close();
    this.offered = { id, upload };
  }

  private takeFile(id: string): Upload | null {
    if (this.offered?.id !== id) return null;
    const { upload } = this.offered;
    this.offered = null;
    return upload;
  }

  /** Downloads a list. Whoever asks while it is running waits for the same one. */
  update(id: string): Promise<CatalogManifest> {
    const { running } = this;
    // Unless there is a newer file: it takes the place of the one being read.
    const isGoing = running?.profile === id && !running.controller.signal.aborted;
    if (isGoing && this.offered?.id !== id) return running.result;
    const profile = this.state.profiles.find((other) => other.id === id);
    if (!profile) return Promise.reject(new Failure('unknown'));
    const upload = this.takeFile(id);
    // Somebody has to send it again.
    if (profile.type === 'file' && !upload) return Promise.reject(new Failure('interrupted'));
    // The list that the user asked for does not wait for another one.
    this.running?.controller.abort();
    const controller = new AbortController();
    const result = this.run(profile, controller, upload);
    this.running = { profile: id, controller, result };
    return result;
  }

  cancel(id: string): void {
    if (this.running?.profile !== id) return;
    this.running.controller.abort();
    // The cleaning goes on for a moment, but for the user it is over.
    this.set({ importing: null });
  }

  /** Writes down the updates that are not finished, for the next opening. */
  private noteUnfinished(): void {
    const lines = [...this.unfinished].map(([profile, at]) => `${at} ${profile}`);
    writeSetting('unfinished', lines.length > 0 ? lines.join('\n') : null);
  }

  /** An update got to its end, good or bad, without closing the app. */
  private finish(id: string): void {
    this.unfinished.delete(id);
    this.noteUnfinished();
    this.set({ interrupted: this.state.interrupted.filter((other) => other !== id) });
  }

  private async run(
    profile: Profile,
    controller: AbortController,
    upload: Upload | null,
  ): Promise<CatalogManifest> {
    const { id } = profile;
    const { signal } = controller;
    const now = Date.now();
    const failed = this.tries.get(id)?.failures ?? 0;
    this.tries.set(id, { at: now, failures: failed });
    this.unfinished.set(id, now);
    this.noteUnfinished();
    const file = upload?.size === undefined ? {} : { size: upload.size };
    this.set({ importing: { profile: id, progress: null, ...file } });
    let outcome: Partial<ListsState> = {};
    try {
      const manifest = await this.opened.importCatalog(profile, {
        signal,
        source: upload?.address ?? null,
        onProgress: (progress) => {
          if (!signal.aborted) this.set({ importing: { profile: id, progress, ...file } });
        },
      });
      outcome = {
        failures: without(this.state.failures, id),
        summaries: { ...this.state.summaries, [id]: summaryOf(manifest) },
      };
      this.tries.set(id, { at: now, failures: 0 });
      if (this.state.current === id) await this.reopen();
      return manifest;
    } catch (error) {
      const known = toFailure(error);
      const isSender = upload !== null && OF_THE_SENDER.includes(known.code);
      const failure = isSender ? new Failure('interrupted') : known;
      if (failure.code !== 'cancelled') {
        this.tries.set(id, { at: now, failures: failed + 1 });
        outcome = { failures: { ...this.state.failures, [id]: failure.code } };
      }
      throw failure;
    } finally {
      upload?.close();
      // Another one may have taken its place, even of the same list.
      if (this.running?.controller === controller) {
        this.running = null;
        outcome = { ...outcome, importing: null };
      }
      this.set(outcome);
      if (this.running?.profile !== id) this.finish(id);
    }
  }

  /**
   * Updates the list in use if it is time. An update that did not get to the
   * end waits a day: if it was what closed the app, it would close it again
   * every time.
   */
  refresh({ returning = false, now = Date.now() } = {}): void {
    const { status, current, profiles, summaries } = this.state;
    const profile = profiles.find(({ id }) => id === current);
    if (status !== 'ready' || !profile || this.running) return;
    if (profile.type === 'file') return;
    const unfinished = this.unfinished.get(profile.id);
    if (unfinished !== undefined && Math.abs(now - unfinished) < DAY_MS) return;
    if (Math.abs(now - (this.tries.get(profile.id)?.at ?? -Infinity)) < PAUSE_MS) return;
    const updatedAt = summaries[profile.id]?.updatedAt ?? null;
    const isTime = returning ? needsRefreshOnReturn : needsRefresh;
    if (!isTime(profile.refresh, updatedAt, now)) return;
    // The state already tells what happened.
    this.update(profile.id).catch(() => undefined);
  }

  /**
   * Tries again after a failure of the network: soon after the first one, or
   * when the TV says that the network is back, and then every ten minutes.
   */
  retry({ online = false, now = Date.now() } = {}): void {
    const { status, current, failures } = this.state;
    if (status !== 'ready' || current === null || this.running) return;
    if (this.state.profiles.some(({ id, type }) => id === current && type === 'file')) return;
    const failure = failures[current];
    const last = this.tries.get(current);
    if (!failure || !last || !OF_THE_NETWORK.includes(failure)) return;
    const pause = last.failures > 1 ? PAUSE_MS : RETRY_MS;
    if (!online && Math.abs(now - last.at) < pause) return;
    this.update(current).catch(() => undefined);
  }
}
