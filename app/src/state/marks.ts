import type { Favorite, FavoriteKind, Mark, Watched } from '../domain/marks';

/** The favorites of the list in use, and what was watched of it. */
export type Marks = {
  readonly [K in FavoriteKind]: readonly Favorite<K>[];
} & { readonly watched: readonly Watched[] };

export const NO_MARKS: Marks = { channels: [], movies: [], series: [], watched: [] };

const shelfOf = (mark: Mark): keyof Marks => (mark.type === 'watched' ? 'watched' : mark.kind);
const isSame = (a: Mark, b: Mark): boolean => a.kind === b.kind && a.id === b.id;

/** Channels stay where the user put them. Of the others, the newest comes first. */
const compare = (a: Mark, b: Mark): number =>
  a.type === 'favorite' && a.kind === 'channels' ? a.at - b.at : b.at - a.at;

/** With a mark in the place of the one that it had. */
export const withMark = (marks: Marks, mark: Mark): Marks => {
  const shelf = shelfOf(mark);
  const others = (marks[shelf] as readonly Mark[]).filter((other) => !isSame(other, mark));
  return { ...marks, [shelf]: [...others, mark].sort(compare) };
};

export const withoutMark = (marks: Marks, mark: Mark): Marks => {
  const shelf = shelfOf(mark);
  return {
    ...marks,
    [shelf]: (marks[shelf] as readonly Mark[]).filter((other) => !isSame(other, mark)),
  };
};

export function sortMarks(all: readonly Mark[]): Marks {
  const of = (shelf: keyof Marks) => all.filter((mark) => shelfOf(mark) === shelf).sort(compare);
  return {
    channels: of('channels') as Favorite<'channels'>[],
    movies: of('movies') as Favorite<'movies'>[],
    series: of('series') as Favorite<'series'>[],
    watched: of('watched') as Watched[],
  };
}
