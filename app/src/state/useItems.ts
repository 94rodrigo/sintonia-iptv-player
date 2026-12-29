import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Items, Kind } from '../domain/catalog';
import { toFailure, type FailureCode } from '../domain/failure';
import type { Catalog } from './lists';
import { useLists } from './ListsContext';

const PAGE = 60;
/** Enough for what is on the screen and its surroundings. */
const KEPT = 8;

type Pages<K extends Kind> = ReadonlyMap<number, Items[K][]>;

interface Source {
  catalog: Catalog;
  kind: Kind;
  category: string | null;
  /** Pages already asked for. */
  asked: Set<number>;
}

interface Loaded<K extends Kind> {
  source: Source | null;
  pages: Pages<K>;
  failure: FailureCode | null;
}

const farthest = (pages: Iterable<number>, from: number): number =>
  [...pages].reduce((far, page) => (Math.abs(page - from) > Math.abs(far - from) ? page : far));

/**
 * The items of a category for a list on the screen. Reads only the stretch in
 * sight: `itemAt` is undefined while it does not arrive.
 */
export function useItems<K extends Kind>(catalog: Catalog, kind: K, category: string | null) {
  const lists = useLists();
  const source = useMemo<Source>(
    () => ({ catalog, kind, category, asked: new Set() }),
    [catalog, kind, category],
  );
  const [loaded, setLoaded] = useState<Loaded<K>>({
    source: null,
    pages: new Map(),
    failure: null,
  });
  const latest = useRef(source);
  useLayoutEffect(() => {
    latest.current = source;
  }, [source]);
  // What belongs to another list or category does not count.
  const current = loaded.source === source ? loaded : null;

  const show = useCallback(
    (first: number, last: number) => {
      const load = async (page: number) => {
        source.asked.add(page);
        try {
          const items = await source.catalog.items(kind, source.category, page * PAGE, PAGE);
          // Too late: another category is on the screen.
          if (latest.current !== source) return;
          setLoaded((before) => {
            const pages = new Map(before.source === source ? before.pages : null).set(page, items);
            if (pages.size > KEPT) {
              const far = farthest(pages.keys(), page);
              pages.delete(far);
              source.asked.delete(far);
            }
            return { source, pages, failure: null };
          });
        } catch (error) {
          source.asked.delete(page);
          const { code } = toFailure(error);
          // After an update, the new list comes with another source.
          if (code === 'outdated' && (await lists.reopen().catch(() => false))) return;
          if (latest.current !== source) return;
          setLoaded((before) => ({
            source,
            pages: before.source === source ? before.pages : new Map(),
            failure: 'storage',
          }));
        }
      };
      for (let page = Math.floor(first / PAGE); page * PAGE <= last; page += 1) {
        if (!source.asked.has(page)) void load(page);
      }
    },
    [lists, source, kind],
  );

  return {
    count: useMemo(() => catalog.count(kind, category), [catalog, kind, category]),
    itemAt: (index: number): Items[K] | undefined =>
      current?.pages.get(Math.floor(index / PAGE))?.[index % PAGE],
    failure: current?.failure ?? null,
    show,
  };
}
