import type { Library } from '../data/library';
import { ownItem, type Episode, type Items } from '../domain/catalog';
import { Failure } from '../domain/failure';
import {
  episodeAfter,
  FAVORITES,
  isFinished,
  type Favorite,
  type FavoriteKind,
  type Mark,
  type Origin,
  type Progress,
  type TitleKind,
  type Watched,
  withoutAddress,
} from '../domain/marks';
import type { Profile } from '../domain/profile';
import { episodeUrl, movieUrl, type Details, type SeriesEpisode } from '../domain/xtream';
import type { Target } from '../player/target';
import type { Catalog, ListsState } from './lists';
import { NO_MARKS, sortMarks, withMark, withoutMark, type Marks } from './marks';
import { targetFor } from './targets';

/** What there is to know of a series. The details are null in M3U. */
export interface SeriesPage {
  details: Details | null;
  episodes: readonly SeriesEpisode[];
}

/** What is being watched. */
export type Subject = { list: string; origin: Origin; episode: SeriesEpisode | null } & (
  { kind: 'movies'; item: Items['movies'] } | { kind: 'series'; item: Items['series'] }
);

/** Before this, the user was only having a look. In seconds. */
const WORTH_SAVING = 30;
const MAX_WATCHED = 100;
/** A series may have a new episode. */
const PAGE_MS = 10 * 60 * 1000;
const MAX_PAGES = 20;
const MAX_RECENT = 100;

interface Owner {
  library: () => Library;
  getState: () => ListsState;
  setMarks: (marks: Marks) => void;
}

const keyOf = (kind: FavoriteKind, id: string): string => `${kind} ${id}`;

const fromList = ({ id, season, episode, name, logo, url }: Episode): SeriesEpisode => ({
  id,
  season,
  episode,
  name,
  logo,
  url,
  plot: '',
  minutes: null,
  extension: '',
});

/** Films and series of the list in use: their pages, the favorites and what was watched. */
export class Titles {
  /** What was just on the screen, for the next one to begin with it. */
  private readonly recent = new Map<string, Items[FavoriteKind]>();
  private readonly pages = new Map<
    string,
    { at: number; page: Promise<unknown>; value?: unknown }
  >();
  /** What left the favorites: since when it was there, and where it is in the list. */
  private readonly dropped = new Map<string, Pick<Favorite, 'at' | 'origin'>>();
  private changes = 0;

  constructor(private readonly owner: Owner) {}

  private get profile(): Profile | undefined {
    const { profiles, current } = this.owner.getState();
    return profiles.find(({ id }) => id === current);
  }

  /** Reads what was saved of a list. */
  async read(profile: string | null): Promise<Marks> {
    this.recent.clear();
    this.pages.clear();
    this.dropped.clear();
    if (profile === null) return NO_MARKS;
    // Without them, the list still plays.
    const all = await this.owner
      .library()
      .marks(profile)
      .catch((): Mark[] => []);
    return sortMarks(all);
  }

  /** Reads them again, after an import that may have taken them away. */
  async reread(profile: string): Promise<void> {
    const { changes } = this;
    const all = await this.owner.library().marks(profile);
    // What the user did meanwhile is newer.
    if (this.owner.getState().current !== profile || this.changes !== changes) return;
    this.owner.setMarks(sortMarks(all));
  }

  private put(mark: Mark): void {
    this.changes += 1;
    this.owner.setMarks(withMark(this.owner.getState().marks, mark));
    // Without room, it lasts until the app ends.
    this.owner
      .library()
      .saveMarks(mark.profile, [mark])
      .catch(() => undefined);
  }

  private remove(mark: Mark): void {
    this.changes += 1;
    this.owner.setMarks(withoutMark(this.owner.getState().marks, mark));
    this.owner
      .library()
      .removeMark(mark)
      .catch(() => undefined);
  }

  toggleFavorite<K extends FavoriteKind>(kind: K, item: Items[K], origin: Origin): void {
    const { profile } = this;
    if (!profile) return;
    const key = keyOf(kind, item.id);
    const marks = this.owner.getState().marks[kind] as readonly Favorite[];
    const old = marks.find(({ id }) => id === item.id);
    if (old) {
      this.dropped.set(key, { at: old.at, origin: old.origin });
      this.remove(old);
      return;
    }
    const added = {
      profile: profile.id,
      type: 'favorite',
      kind,
      id: item.id,
      item: ownItem(item),
      origin: this.placeOf(kind, item.id, origin),
      at: this.dropped.get(key)?.at ?? Date.now(),
    } as Favorite;
    this.put(added);
  }

  /** Writes down how far the user is. */
  noteProgress({ list, kind, item, origin, episode }: Subject, progress: Progress): void {
    const { current, marks } = this.owner.getState();
    if (current !== list || progress.position < WORTH_SAVING) return;
    const old = marks.watched.find((mark) => mark.kind === kind && mark.id === item.id);
    const isOver = isFinished(progress);
    if (!episode && isOver) {
      if (old) this.remove(old);
      return;
    }
    const isSameEpisode = episode !== null && old?.last.episode?.id === episode.id;
    const mark = {
      profile: list,
      type: 'watched',
      kind,
      id: item.id,
      item,
      origin: this.placeOf(kind, item.id, origin),
      at: Date.now(),
      last: { ...progress, episode },
      next: isOver && isSameEpisode ? old.next : null,
      seen: new Map(old?.seen),
    } as Watched;
    if (episode) mark.seen.set(episode.id, progress);
    this.put(mark);
    const oldest = this.owner.getState().marks.watched[MAX_WATCHED];
    if (oldest) this.remove(oldest);
    if (mark.kind === 'series' && isOver && !mark.next) {
      void this.noteNext(mark).catch(() => undefined);
    }
  }

  private async noteNext(mark: Watched & { kind: 'series' }): Promise<void> {
    const { episodes } = await this.seriesPage(mark.item);
    const next = episodeAfter(episodes, mark.last.episode?.id ?? '');
    // An update may have read it again, or the user may have taken it away.
    const now = this.watchedOf('series', mark.id);
    if (next && now?.profile === mark.profile && now.at === mark.at) this.put({ ...now, next });
  }

  /** Only takes it away from the home, or puts it back: how far the user was stays. */
  setHidden(kind: TitleKind, id: string, hidden: boolean): void {
    const mark = this.watchedOf(kind, id);
    if (mark) this.put({ ...mark, hidden });
  }

  watchedOf(kind: TitleKind, id: string): Watched | undefined {
    const { watched } = this.owner.getState().marks;
    return watched.find((mark) => mark.kind === kind && mark.id === id);
  }

  /** Something the next screen will need. */
  remember<K extends FavoriteKind>(kind: K, item: Items[K]): void {
    const key = keyOf(kind, item.id);
    this.recent.delete(key);
    this.recent.set(key, ownItem(item));
    const [oldest] = this.recent.keys();
    if (this.recent.size > MAX_RECENT && oldest !== undefined) this.recent.delete(oldest);
  }

  recall<K extends FavoriteKind>(kind: K, id: string): Items[K] | undefined {
    return this.recent.get(keyOf(kind, id)) as Items[K] | undefined;
  }

  /** Where a favorite, or something that was watched, is in the list. */
  originOf(kind: FavoriteKind, id: string): Origin | undefined {
    return this.savedOf(kind, id)?.origin ?? this.dropped.get(keyOf(kind, id))?.origin;
  }

  /** The favorites are not a place of the list: nothing would be found there after an update. */
  private placeOf(kind: FavoriteKind, id: string, origin: Origin): Origin {
    if (origin.category !== FAVORITES) return origin;
    return this.originOf(kind, id) ?? { category: null, index: 0, generation: 0 };
  }

  private savedOf(kind: FavoriteKind, id: string): Mark | undefined {
    const { marks } = this.owner.getState();
    const favorites = marks[kind] as readonly Mark[];
    return [...favorites, ...marks.watched].find((mark) => mark.kind === kind && mark.id === id);
  }

  /**
   * An item from its place, which the TV may have kept from another day. Null
   * when it left the list and nothing of it was saved.
   */
  async find<K extends FavoriteKind>(
    kind: K,
    id: string,
    origin: Origin,
  ): Promise<Items[K] | null> {
    const saved = this.savedOf(kind, id);
    const { catalog } = this.owner.getState();
    const place = origin.category === FAVORITES ? this.originOf(kind, id) : origin;
    const found = catalog && place ? await this.locate(catalog, kind, id, place) : null;
    const item = found?.item ?? (saved?.item as Items[K] | undefined);
    if (item) this.remember(kind, item);
    return item ?? null;
  }

  private async locate<K extends FavoriteKind>(
    catalog: Catalog,
    kind: K,
    id: string,
    { category, index, generation }: Origin,
  ): Promise<{ item: Items[K]; origin: Origin } | null> {
    const version = catalog.manifest.generation;
    const read = async (at: number) => (await catalog.items(kind, category, at, 1))[0];
    const first = generation === version ? await read(index) : undefined;
    if (first?.id === id) return { item: first, origin: { category, index, generation } };
    const place = await catalog.find(kind, category, id, index);
    const item = place === null ? undefined : await read(place);
    return place !== null && item
      ? { item, origin: { category, index: place, generation: version } }
      : null;
  }

  /**
   * In M3U, a new list may bring other addresses for the same items. Xtream
   * builds them when they are needed.
   */
  async refresh(): Promise<void> {
    const { profile } = this;
    const { catalog, marks } = this.owner.getState();
    // The list may have new episodes, or other addresses.
    this.pages.clear();
    this.recent.clear();
    if (!catalog || !profile || profile.type === 'xtream') return;
    const version = catalog.manifest.generation;
    const all: Mark[] = [...marks.channels, ...marks.movies, ...marks.series, ...marks.watched];
    const fresh: Mark[] = [];
    for (const mark of all.filter(({ origin }) => origin.generation !== version)) {
      const found = await this.locate(catalog, mark.kind, mark.id, mark.origin);
      if (this.owner.getState().catalog !== catalog) return;
      const old = withoutAddress(mark);
      const base = {
        ...old,
        item: found?.item ?? old.item,
        // What left the list is not looked for again until the next one.
        origin: found?.origin ?? { ...mark.origin, generation: version },
      } as Mark;
      fresh.push(
        base.type === 'watched' && base.kind === 'series'
          ? await this.withNewEpisodes(catalog, base)
          : base,
      );
    }
    if (fresh.length === 0) return;
    const now = this.owner.getState();
    if (now.catalog !== catalog) return;
    // Only those that the user did not change in the meantime.
    const kept = fresh.flatMap((mark): Mark[] => {
      const shelf: readonly Mark[] =
        mark.type === 'watched' ? now.marks.watched : now.marks[mark.kind];
      const same = shelf.find((other) => other.id === mark.id && other.at === mark.at);
      if (!same) return [];
      // Taking it away from the home does not change when it was watched.
      return mark.type === 'watched' && same.type === 'watched'
        ? [{ ...mark, hidden: same.hidden ?? false }]
        : [mark];
    });
    this.changes += 1;
    this.owner.setMarks(kept.reduce(withMark, now.marks));
    await this.owner.library().saveMarks(profile.id, kept);
  }

  private async withNewEpisodes(catalog: Catalog, mark: Watched): Promise<Watched> {
    const episodes = (await catalog.episodes(mark.id)).map(fromList);
    const newer = (old: SeriesEpisode | null) => episodes.find(({ id }) => id === old?.id) ?? old;
    return {
      ...mark,
      last: { ...mark.last, episode: newer(mark.last.episode) },
      next: newer(mark.next),
    };
  }

  private page<T>(key: string, load: () => Promise<T>): Promise<T> {
    const known = this.pages.get(key);
    if (known && Math.abs(Date.now() - known.at) < PAGE_MS) return known.page as Promise<T>;
    const page = load();
    const entry: { at: number; page: Promise<T>; value?: T } = { at: Date.now(), page };
    this.pages.delete(key);
    this.pages.set(key, entry);
    page.then(
      (value) => {
        entry.value = value;
      },
      () => {
        // The next time may be better.
        if (this.pages.get(key) === entry) this.pages.delete(key);
      },
    );
    const [oldest] = this.pages.keys();
    if (this.pages.size > MAX_PAGES && oldest !== undefined) this.pages.delete(oldest);
    return page;
  }

  /** What was read a moment ago, so that Back finds everything in its place. */
  knownDetails(id: string): Details | undefined {
    return this.pages.get(keyOf('movies', id))?.value as Details | undefined;
  }

  knownSeries(id: string): SeriesPage | undefined {
    return this.pages.get(keyOf('series', id))?.value as SeriesPage | undefined;
  }

  /** What the provider tells of a film. Null in M3U, which tells nothing. */
  movieDetails({ id }: Items['movies']): Promise<Details | null> {
    const { profile } = this;
    if (profile?.type !== 'xtream') return Promise.resolve(null);
    return this.page(keyOf('movies', id), () => this.owner.library().movieDetails(profile, id));
  }

  seriesPage({ id }: Items['series']): Promise<SeriesPage> {
    const { profile } = this;
    const { catalog } = this.owner.getState();
    if (!profile || !catalog) return Promise.reject(new Failure('outdated'));
    return this.page(keyOf('series', id), async () => {
      if (profile.type !== 'xtream') {
        return { details: null, episodes: (await catalog.episodes(id)).map(fromList) };
      }
      const { episodes, ...details } = await this.owner.library().seriesDetails(profile, id);
      return { details, episodes };
    });
  }

  movieTarget({ id, extension, url }: Items['movies']): Target | null {
    return this.target((profile) => movieUrl(profile, id, extension), url);
  }

  episodeTarget({ id, extension, url }: SeriesEpisode): Target | null {
    return this.target((profile) => episodeUrl(profile, id, extension), url);
  }

  /**
   * Where to read a piece of the file while it plays, or null when that could
   * end the film: many accounts only take one connection at a time.
   */
  async spareAddress(subject: Subject, signal: AbortSignal): Promise<string | null> {
    const { profile } = this;
    if (profile?.type !== 'xtream' || profile.id !== subject.list) return null;
    const { account } = await this.owner.library().test(profile, signal);
    if (!account) return null;
    const { connections, maxConnections } = account;
    // The panel may take a while to count the film, and to let go of the first
    // of the two pieces. Without a limit that is known, there is no way to tell.
    const used = Math.max(1, connections ?? 1);
    if (maxConnections === null || used + 2 > maxConnections) return null;
    const { episode, item } = subject;
    const address = episode
      ? episodeUrl(profile, episode.id, episode.extension)
      : 'extension' in item
        ? movieUrl(profile, item.id, item.extension)
        : null;
    return address && this.owner.library().streamAddress(profile, address);
  }

  private target(build: (profile: Profile) => string, url: string): Target | null {
    const { profile } = this;
    if (!profile) return null;
    const address = profile.type === 'xtream' ? build(profile) : url;
    return targetFor(this.owner.library, profile, address, { recorded: true });
  }
}
