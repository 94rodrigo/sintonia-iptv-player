import type { CatalogReader, GuideReader } from '../data/catalogReader';
import {
  guideAddress,
  type CatalogManifest,
  type GuideManifest,
  type Progress,
} from '../data/importCatalog';
import type { Library, Search } from '../data/library';
import type { SearchReply } from '../data/protocol';
import type { Connection } from '../data/provider';
import { readSetting, writeSetting } from '../data/settings';
import { isLocal, parseAddress } from '../domain/address';
import type { Channel, Kind } from '../domain/catalog';
import { Failure, toFailure, type FailureCode } from '../domain/failure';
import type { Programme } from '../domain/guide';
import { hash } from '../domain/hash';
import {
  isSameList,
  isSameSource,
  needsRefresh,
  needsRefreshOnReturn,
  type Profile,
} from '../domain/profile';
import { liveUrl } from '../domain/xtream';
import type { Target } from '../player/target';
import { forgetChannel } from './lastChannel';
import { NO_MARKS, type Marks } from './marks';
import { targetFor } from './targets';
import { Titles } from './titles';

/** What the screens read. The favorites answer in the same way. */
export type Catalog = Pick<
  CatalogReader<CatalogManifest>,
  'manifest' | 'count' | 'items' | 'find' | 'episodes' | 'close'
>;
export type Guide = GuideReader<GuideManifest>;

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
  /** The programme guide of the list in use, or null when there is none yet. */
  guide: Guide | null;
  /** Favorites and what was watched, of the list in use. */
  marks: Marks;
  importing: Importing | null;
  /** Why the last update of each list failed. */
  failures: Readonly<Record<string, FailureCode>>;
  /** Of the lists that were already imported. */
  summaries: Readonly<Record<string, Summary>>;
  /** Lists whose update the TV interrupted, and that were not updated since. */
  interrupted: readonly string[];
  /** Servers of the home that the user let a list use, until the app ends. */
  allowed: readonly string[];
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

const HOUR_MS = 60 * 60 * 1000;
/** The guide has the next 36 hours. */
const GUIDE_AGE_MS = 12 * HOUR_MS;
/** After a try, good or bad: some guides take a lot of time and network. */
const GUIDE_PAUSE_MS = 3 * HOUR_MS;
/** What a panel said of one channel. */
const ASKED_MS = 10 * 60 * 1000;
/** Reading all the names takes a while, and Back returns to the search. */
const SEARCH_MS = 90 * 1000;

interface OpenSearch {
  catalog: Catalog;
  search: Search | null;
  /** Null while no screen is using it. */
  listener: ((reply: SearchReply) => void) | null;
  timer: ReturnType<typeof setTimeout> | undefined;
}
const MAX_ASKED = 100;

const NO_PROGRAMMES: readonly Programme[] = [];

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

/** Lines with `<time> <profile>`. */
function readTimes(name: 'unfinished' | 'guides'): Map<string, number> {
  const lines = (readSetting(name) ?? '').split('\n');
  return new Map(
    lines.flatMap((line) => {
      const [, at, profile] = /^(\d+) (.+)$/.exec(line) ?? [];
      return at && profile ? [[profile, Number(at)] as const] : [];
    }),
  );
}

function writeTimes(name: 'unfinished' | 'guides', times: ReadonlyMap<string, number>): void {
  const lines = [...times].map(([profile, at]) => `${at} ${profile}`);
  writeSetting(name, lines.length > 0 ? lines.join('\n') : null);
}

/** With the address of the list, since another one was not allowed anything. */
const serverOf = ({ id, address }: Profile, { url }: Pick<Channel, 'url'>): string =>
  `${id} ${hash([address, parseAddress(url)?.host ?? ''].join(' '))}`;

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

/** The lists as the screens see them. The only one that talks to the library. */
export class Lists {
  private state: ListsState = {
    status: 'opening',
    profiles: [],
    current: null,
    catalog: null,
    guide: null,
    marks: NO_MARKS,
    importing: null,
    failures: {},
    summaries: {},
    interrupted: [],
    allowed: [],
  };
  private readonly listeners = new Set<() => void>();
  private library: Library | null = null;
  private starting: Promise<void> | null = null;
  private running: Running | null = null;
  private offered: { id: string; upload: Upload } | null = null;
  /** Updates that did not get to the end. */
  private unfinished = readTimes('unfinished');
  /** The last time that the guide of each list was asked for. */
  private readonly guideTries = readTimes('guides');
  private guiding: { profile: string; controller: AbortController } | null = null;
  private readonly asked = new Map<string, { at: number; found: Promise<readonly Programme[]> }>();
  private searching: OpenSearch | null = null;
  private readonly tries = new Map<string, { at: number; failures: number }>();

  private isBusy: () => boolean = () => false;
  private isAwaited = false;
  readonly titles = new Titles({
    library: () => this.opened,
    getState: () => this.state,
    setMarks: (marks) => this.set({ marks }),
  });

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
    this.opened.prepareStreams(current);
    if (next === this.state.current) {
      this.set({ profiles });
      return;
    }
    const catalog = next === null ? null : await this.opened.catalog(next);
    const guide = next === null ? null : await this.opened.guide(next);
    const marks = await this.titles.read(next);
    const old = this.state;
    this.set({ profiles, current: next, catalog, guide, marks });
    old.catalog?.close();
    old.guide?.close();
    this.refreshMarks();
  }

  private refreshMarks(): void {
    this.titles.refresh().catch(() => undefined);
  }

  /**
   * The service must not go on with an open door while the app is hidden. On
   * the way back it takes a moment to start, so it does before the channel.
   */
  keepStreams(visible: boolean): void {
    const { current, profiles } = this.state;
    // Nobody is looking at it, so it only takes memory.
    if (!visible && this.searching?.listener === null) this.endSearch();
    this.library?.prepareStreams(visible ? profiles.find(({ id }) => id === current) : undefined);
  }

  /** Takes the guide that was just saved, or lets go of one that is gone. */
  private async reopenGuide(): Promise<void> {
    const { current, guide: old } = this.state;
    if (current === null) return;
    const guide = await this.opened.guide(current);
    const isSame = guide?.manifest.generation === old?.manifest.generation;
    if (this.state.current !== current || this.state.guide !== old || (isSame && guide)) {
      guide?.close();
      return;
    }
    this.set({ guide });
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
    this.refreshMarks();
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
        const { current, catalog, guide, failures, summaries } = this.state;
        const isCurrent = current === id;
        this.set({
          failures: without(failures, id),
          summaries: without(summaries, id),
          ...(isCurrent && { catalog: null, guide: null }),
        });
        if (isCurrent) {
          catalog?.close();
          guide?.close();
        }
      }
      if (old && !isSameSource(old, profile)) this.forgetAsked(id);
      if (old && !(isSameSource(old, profile) && old.guide === profile.guide)) {
        this.stopGuide(id);
        this.noteGuide(id, null);
      }
      await this.reload();
      // The library also changed the favorites.
      if (old && !isSameList(old, profile)) {
        await this.titles.reread(id).catch(() => undefined);
      }
    } catch (error) {
      throw toFailure(error);
    }
    this.refreshGuide();
  }

  async use(id: string): Promise<void> {
    try {
      await this.opened.setDefaultProfile(id);
      await this.reload();
    } catch (error) {
      throw toFailure(error);
    }
    this.refresh();
    this.refreshGuide();
  }

  /** Deletes the account and everything that came from it. */
  async remove(id: string): Promise<void> {
    // First, since the rest may take longer than the TV lets the app live.
    forgetChannel(id);
    this.cancel(id);
    this.stopGuide(id);
    // An open reader would hold the deletion.
    if (this.state.current === id) {
      this.state.catalog?.close();
      this.state.guide?.close();
    }
    let problem: unknown = null;
    try {
      await this.opened.removeProfile(id);
    } catch (error) {
      problem = error;
    }
    await this.reload();
    // Without the profile, the library finishes the cleaning by itself.
    if (problem && this.state.profiles.some((profile) => profile.id === id)) {
      if (this.state.current === id) {
        const catalog = await this.opened.catalog(id);
        this.set({ catalog, guide: await this.opened.guide(id) });
      }
      throw toFailure(problem);
    }
    this.finish(id);
    this.noteGuide(id, null);
    this.forgetAsked(id);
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
    // Another file may bring other channels, from whoever made it.
    if (upload) {
      this.set({ allowed: this.state.allowed.filter((server) => !server.startsWith(`${id} `)) });
    }
    // The list that the user asked for does not wait for another one.
    this.running?.controller.abort();
    if (this.guiding) this.stopGuide(this.guiding.profile);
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
    writeTimes('unfinished', this.unfinished);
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
    if (this.searching?.listener === null) this.endSearch();
    const failed = this.tries.get(id)?.failures ?? 0;
    this.tries.set(id, { at: now, failures: failed });
    this.unfinished.set(id, now);
    this.noteUnfinished();
    const file = upload?.size === undefined ? {} : { size: upload.size };
    // The phone knows at once, and does not wait for the cleaning.
    const letGo = () => {
      signal.removeEventListener('abort', letGo);
      upload?.close();
    };
    signal.addEventListener('abort', letGo);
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
      if (this.state.current === id) {
        await this.reopen();
        await this.titles.reread(id).catch(() => undefined);
      }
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
      if (!signal.aborted) letGo();
      // Another one may have taken its place, even of the same list.
      if (this.running?.controller === controller) {
        this.running = null;
        outcome = { ...outcome, importing: null };
      }
      this.set(outcome);
      if (this.running?.profile !== id) this.finish(id);
      if (!this.isBusy()) this.refreshGuide();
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

  private noteGuide(id: string, at: number | null): void {
    if (at === null) this.guideTries.delete(id);
    else this.guideTries.set(id, at);
    writeTimes('guides', this.guideTries);
  }

  /**
   * Somebody is using the TV: what is being updated behind the screen waits.
   * The first import of a list, a file on its way from a phone and what the
   * user is looking at do not.
   */
  giveWay(ms: number): void {
    const { importing, summaries, status } = this.state;
    if (status !== 'ready' || this.isAwaited) return;
    if (importing && (!summaries[importing.profile] || importing.size !== undefined)) return;
    this.opened.giveWay(ms);
  }

  /** While the user looks at an import, it gives way to nobody. */
  hurry(): () => void {
    this.isAwaited = true;
    return () => {
      this.isAwaited = false;
    };
  }

  /** Tells whether a download would dispute the TV with the picture. */
  waitFor(isBusy: () => boolean): () => void {
    this.isBusy = isBusy;
    return () => {
      this.isBusy = () => false;
    };
  }

  /** Gives up the guide that is on its way, which may come another time. */
  private stopGuide(id: string): void {
    if (this.guiding?.profile !== id) return;
    this.guiding.controller.abort();
    this.guiding = null;
    this.noteGuide(id, null);
  }

  /**
   * Downloads the guide of the list in use if it is time. The try is written
   * down before it starts: if it was what closed the app, it would close it
   * again every time.
   */
  refreshGuide(now = Date.now()): void {
    const { status, current, catalog, guide, profiles } = this.state;
    const profile = profiles.find(({ id }) => id === current);
    if (status !== 'ready' || !profile || !catalog || this.running || this.guiding) return;
    if (guideAddress(profile, catalog.manifest) === '') return;
    const tried = this.guideTries.get(profile.id) ?? null;
    // Without a try, the address of the guide may be another one.
    if (tried !== null) {
      const age = guide ? Math.abs(now - guide.manifest.updatedAt) : Infinity;
      if (age < GUIDE_AGE_MS || Math.abs(now - tried) < GUIDE_PAUSE_MS) return;
      // Who updates the list by hand does the same with the guide.
      if (profile.refresh === 'manual' && catalog.manifest.updatedAt < tried) return;
    }
    const controller = new AbortController();
    const guiding = { profile: profile.id, controller };
    this.guiding = guiding;
    this.noteGuide(profile.id, now);
    void this.opened
      .importGuide(profile, { signal: controller.signal })
      // Without it, the channels go on with what the panel says, or nothing.
      .catch(() => undefined)
      // A failure for lack of space takes the guides away.
      .then(() => this.reopenGuide())
      .catch(() => undefined)
      .then(() => {
        if (this.guiding === guiding) this.guiding = null;
      });
  }

  private forgetAsked(id: string): void {
    for (const key of this.asked.keys()) {
      if (key.startsWith(`${id} `)) this.asked.delete(key);
    }
  }

  /**
   * The programmes of a channel. With `ask`, a panel is asked for what the
   * guide does not have: one request, so only for the channel in focus.
   */
  async programmes(channel: Channel, { ask = false, now = Date.now() } = {}) {
    const { guide, current, profiles } = this.state;
    let found = NO_PROGRAMMES;
    if (guide) {
      found = await guide.programmes(channel).catch((error: unknown) => {
        if (toFailure(error).code === 'outdated') this.reopenGuide().catch(() => undefined);
        return NO_PROGRAMMES;
      });
    }
    const profile = profiles.find(({ id }) => id === current);
    if (!ask || profile?.type !== 'xtream' || found.some(({ stop }) => stop > now)) return found;
    const key = `${profile.id} ${channel.id}`;
    const known = this.asked.get(key);
    if (known && Math.abs(now - known.at) < ASKED_MS) return known.found;
    const answer: Promise<readonly Programme[]> = this.opened
      .channelGuide(profile, channel.id)
      .catch((): readonly Programme[] => {
        // It is not an answer: the next time may have one.
        if (this.asked.get(key)?.found === answer) this.asked.delete(key);
        return NO_PROGRAMMES;
      });
    this.asked.delete(key);
    this.asked.set(key, { at: now, found: answer });
    const [oldest] = this.asked.keys();
    if (this.asked.size > MAX_ASKED && oldest !== undefined) this.asked.delete(oldest);
    return answer;
  }

  /**
   * Whether a channel may play without the user asking for it. A list from the
   * internet must not make the TV call the devices of the home by itself.
   */
  mayPreview(channel: Pick<Channel, 'url'>): boolean {
    const profile = this.state.profiles.find(({ id }) => id === this.state.current);
    if (!profile) return false;
    if (!isLocal(channel.url) || isLocal(profile.address)) return true;
    return this.state.allowed.includes(serverOf(profile, channel));
  }

  /** The user was told where it comes from and pressed OK, which also counts for the others of that server. */
  allow(channel: Pick<Channel, 'url'>): void {
    const profile = this.state.profiles.find(({ id }) => id === this.state.current);
    if (!profile || this.mayPreview(channel)) return;
    this.set({ allowed: [...this.state.allowed, serverOf(profile, channel)] });
  }

  /**
   * What the player needs to show a channel of the list in use. `output` is for
   * trying another format before it is the one of the list.
   */
  targetOf(channel: Channel, output?: Profile['output']): Target | null {
    const saved = this.state.profiles.find(({ id }) => id === this.state.current);
    if (!saved) return null;
    const profile = output ? { ...saved, output } : saved;
    const address = profile.type === 'xtream' ? liveUrl(profile, channel.id) : channel.url;
    return targetFor(() => this.opened, profile, address);
  }

  /** Looks for names in the list in use, until it is closed. */
  openSearch(onReply: (reply: SearchReply) => void): Search | null {
    const { current, catalog } = this.state;
    if (current === null || !catalog) return null;
    if (this.searching?.catalog !== catalog) this.endSearch();
    if (!this.searching) {
      const searching: OpenSearch = { catalog, search: null, listener: null, timer: undefined };
      this.searching = searching;
      searching.search = this.opened.openSearch(current, (reply) => {
        const { listener } = searching;
        // It does not answer any more: the next one begins again.
        if (reply.type === 'failed' && this.searching === searching) this.endSearch();
        listener?.(reply);
      });
    }
    const { searching } = this;
    clearTimeout(searching.timer);
    searching.listener = onReply;
    return {
      ask: (query) => searching.search?.ask(query),
      close: () => {
        if (searching.listener !== onReply) return;
        searching.listener = null;
        searching.timer = setTimeout(() => {
          if (this.searching === searching) this.endSearch();
        }, SEARCH_MS);
      },
    };
  }

  private endSearch(): void {
    clearTimeout(this.searching?.timer);
    this.searching?.search?.close();
    this.searching = null;
  }
}
