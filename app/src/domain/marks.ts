import type { Items } from './catalog';
import type { SeriesEpisode } from './xtream';

/** What has a page of its own. */
export type TitleKind = 'movies' | 'series';
export type FavoriteKind = 'channels' | TitleKind;

/** Stands for a category that is not of the provider, whose names have no such letter. */
export const FAVORITES = '\u0001favorites';

/** Where an item was in the list. An update may move it. */
export interface Origin {
  category: string | null;
  index: number;
  /** Version of the list in which the index is right. */
  generation: number;
}

interface Saved {
  /** The list that it came from. */
  profile: string;
  id: string;
  origin: Origin;
  at: number;
}

type FavoriteOf<K extends FavoriteKind> = Saved & { type: 'favorite'; kind: K; item: Items[K] };
export type Favorite<K extends FavoriteKind = FavoriteKind> = { [P in K]: FavoriteOf<P> }[K];

/** In seconds. The length is null while the video does not say it. */
export interface Progress {
  position: number;
  duration: number | null;
}

interface Point extends Progress {
  /** Null in a film. */
  episode: SeriesEpisode | null;
}

/** What was watched of a film or series. */
export type Watched = Saved & {
  type: 'watched';
  last: Point;
  /** What comes after an episode seen to the end, once it is known. */
  next: SeriesEpisode | null;
  /** The user took it away from the home. Watching it again brings it back. */
  hidden?: boolean;
  /** Of each episode. A map, since the names come from the provider. */
  seen: Map<string, Progress>;
} & ({ kind: 'movies'; item: Items['movies'] } | { kind: 'series'; item: Items['series'] });

export type Mark = Favorite | Watched;

/**
 * A mark for when the list changes server or account. In M3U, the addresses
 * have the password in them, and only the new list has the right ones.
 */
export function withoutAddress(mark: Mark): Mark {
  const origin = { ...mark.origin, generation: 0 };
  const item = 'url' in mark.item ? { ...mark.item, url: '' } : mark.item;
  const clean = { ...mark, origin, item } as Mark;
  if (clean.type === 'favorite') return clean;
  const { last, next } = clean;
  return {
    ...clean,
    last: { ...last, episode: last.episode && { ...last.episode, url: '' } },
    next: next && { ...next, url: '' },
  };
}

/** The credits are not worth coming back to. */
const FINISHED = 0.95;
export const isFinished = ({ position, duration }: Progress): boolean =>
  duration !== null && duration > 0 && position >= duration * FINISHED;

/** From 0 to 1. */
export const partOf = ({ position, duration }: Progress): number =>
  duration ? Math.min(1, position / duration) : 0;

/** What to go on with, or null when there is nothing left. */
export function resumeOf({ last, next }: Watched): Point | null {
  if (!isFinished(last)) return last;
  return next ? { episode: next, position: 0, duration: null } : null;
}

/** What the home offers to go on with. */
export const isOffered = (mark: Watched): boolean => !mark.hidden && resumeOf(mark) !== null;

export function episodeAfter(episodes: readonly SeriesEpisode[], id: string): SeriesEpisode | null {
  const index = episodes.findIndex((episode) => episode.id === id);
  return (index >= 0 && episodes[index + 1]) || null;
}

/** The episode that the page of a series offers first. */
export function episodeToWatch(
  episodes: readonly SeriesEpisode[],
  watched: Watched | undefined,
): SeriesEpisode | null {
  const last = watched?.last.episode;
  const next =
    last && watched && isFinished(watched.last) ? episodeAfter(episodes, last.id) : (last ?? null);
  if (next) return episodes.find(({ id }) => id === next.id) ?? next;
  // The specials come in a season 0, which is not where a series begins.
  return episodes.find(({ season }) => season > 0) ?? episodes[0] ?? null;
}
