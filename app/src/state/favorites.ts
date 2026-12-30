import { useMemo, useState } from 'react';
import type { Items, Kind } from '../domain/catalog';
import { FAVORITES, type FavoriteKind } from '../domain/marks';
import type { Catalog } from './lists';
import { useListsState } from './ListsContext';

/** The favorites in place of a category, for who reads a list by categories. */
export function favoritesIn(catalog: Catalog, items: readonly Items[FavoriteKind][]): Catalog {
  return {
    manifest: catalog.manifest,
    count: () => items.length,
    items: <K extends Kind>(_kind: K, _category: string | null, start: number, count: number) =>
      Promise.resolve(items.slice(start, start + count) as Items[K][]),
    find: (_kind, _category, id) => {
      const index = items.findIndex((item) => item.id === id);
      return Promise.resolve(index < 0 ? null : index);
    },
    episodes: (series) => catalog.episodes(series),
    close: () => undefined,
  };
}

type Item = Items[FavoriteKind];

/** What was just taken out stays in sight, or OK again would take out its neighbour. */
function keep(shown: readonly Item[], favorites: readonly Item[]): Item[] {
  const fresh = new Map(favorites.map((item) => [item.id, item]));
  const before = new Set(shown.map(({ id }) => id));
  return [
    ...shown.map((item) => fresh.get(item.id) ?? item),
    ...favorites.filter(({ id }) => !before.has(id)),
  ];
}

interface Shown {
  catalog: Catalog;
  favorites: readonly unknown[];
  items: readonly Item[];
}

/** Where to read a category from. Only the favorites change without an update. */
export function useSource(catalog: Catalog, kind: FavoriteKind, category: string | null): Catalog {
  const favorites = useListsState(({ marks }) => (category === FAVORITES ? marks[kind] : null));
  const [shown, setShown] = useState<Shown | null>(null);
  if (favorites === null) {
    if (shown) setShown(null);
  } else if (shown?.favorites !== favorites || shown.catalog !== catalog) {
    const items = [...favorites].map(({ item }) => item);
    const isSame = shown?.catalog === catalog;
    setShown({ catalog, favorites, items: isSame ? keep(shown.items, items) : items });
  }
  return useMemo(
    () => (shown ? favoritesIn(shown.catalog, shown.items) : catalog),
    [catalog, shown],
  );
}
