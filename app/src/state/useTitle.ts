import { useCallback, useEffect, useRef, useState } from 'react';
import type { Items } from '../domain/catalog';
import { toFailure, type FailureCode } from '../domain/failure';
import type { FavoriteKind, Origin } from '../domain/marks';
import type { Details } from '../domain/xtream';
import { useLists, useListsState } from './ListsContext';
import type { SeriesPage } from './titles';

/**
 * An item from its place in the list. Undefined until it is read, and null
 * when it is not there any more.
 */
export function useFound<K extends FavoriteKind>(
  kind: K,
  id: string | undefined,
  origin: Origin | undefined,
): Items[K] | null | undefined {
  const { titles } = useLists();
  const catalog = useListsState((state) => state.catalog);
  const [found, setFound] = useState<{ id: string; item: Items[K] | null } | null>(null);
  const place = useRef(origin);
  useEffect(() => {
    place.current = origin;
  });
  useEffect(() => {
    if (id === undefined || !place.current) return undefined;
    let isOver = false;
    const look = async (from: Origin) => {
      // What could not be read did not leave the list.
      const item = await titles.find(kind, id, from).catch(() => titles.recall(kind, id) ?? null);
      // What is already on the screen stays there.
      if (!isOver)
        setFound((before) => ({ id, item: item ?? (before?.id === id ? before.item : null) }));
    };
    void look(place.current);
    return () => {
      isOver = true;
    };
  }, [titles, catalog, kind, id]);
  if (id === undefined) return undefined;
  return found?.id === id ? found.item : titles.recall(kind, id);
}

/** Undefined until the provider answers. Null when it has nothing to tell. */
export function useMovieDetails(movie: Items['movies'] | undefined): Details | null | undefined {
  const { titles } = useLists();
  const [loaded, setLoaded] = useState<{ id: string; details: Details | null } | null>(null);
  const latest = useRef(movie);
  useEffect(() => {
    latest.current = movie;
  });
  const id = movie?.id;
  useEffect(() => {
    if (id === undefined || !latest.current) return undefined;
    let isOver = false;
    titles
      .movieDetails(latest.current)
      // The film plays without them.
      .catch(() => null)
      .then(
        (details) => {
          if (!isOver) setLoaded({ id, details });
        },
        () => undefined,
      );
    return () => {
      isOver = true;
    };
  }, [titles, id]);
  if (loaded && loaded.id === id) return loaded.details;
  return id === undefined ? undefined : titles.knownDetails(id);
}

interface Loaded {
  id: string;
  page: SeriesPage | null;
  failure: FailureCode | null;
}

/** The episodes of a series. */
export function useSeriesPage(series: Items['series'] | undefined) {
  const { titles } = useLists();
  const catalog = useListsState((state) => state.catalog);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(series);
  useEffect(() => {
    latest.current = series;
  });
  const id = series?.id;
  useEffect(() => {
    if (id === undefined || !latest.current) return undefined;
    let isOver = false;
    titles.seriesPage(latest.current).then(
      (page) => {
        if (!isOver) setLoaded({ id, page, failure: null });
      },
      (error: unknown) => {
        if (isOver) return;
        const { code } = toFailure(error);
        setLoaded((before) =>
          before?.id === id && before.page ? before : { id, page: null, failure: code },
        );
      },
    );
    return () => {
      isOver = true;
    };
  }, [titles, catalog, id, attempt]);
  const retry = useCallback(() => {
    setLoaded(null);
    setAttempt((count) => count + 1);
  }, []);
  const current = loaded && loaded.id === id ? loaded : null;
  const known = id === undefined || current ? undefined : titles.knownSeries(id);
  return { page: current?.page ?? known ?? null, failure: current?.failure ?? null, retry };
}
