import { useEffect, useRef, useState } from 'react';
import type { Found, SearchKind } from '../data/protocol';
import type { FailureCode } from '../domain/failure';
import type { Search } from '../data/library';
import { wordsOf } from '../domain/search';
import { useLists, useListsState } from './ListsContext';

/** Between one letter and the next. */
const WAIT_MS = 300;

export type Results = { readonly [K in SearchKind]?: Extract<Found, { kind: K }> } & {
  readonly query: string;
  /** Nothing else is coming. */
  readonly isOver: boolean;
};

/**
 * Looks for what the user types. Each row of the previous text stays until the
 * same one of the next arrives, so that the screen does not blink.
 */
export function useSearch(
  text: string,
  results: Results | null,
  setResults: (change: (before: Results | null) => Results | null) => void,
) {
  const lists = useLists();
  const catalog = useListsState((state) => state.catalog);
  const [failure, setFailure] = useState<FailureCode | null>(null);
  const [attempt, setAttempt] = useState(0);
  const search = useRef<Search | null>(null);
  const query = wordsOf(text).join(' ');

  useEffect(() => {
    let isOver = false;
    const opened = lists.openSearch((reply) => {
      if (isOver) return;
      if (reply.type === 'failed') {
        if (reply.code !== 'outdated') {
          setFailure(reply.code);
          return;
        }
        // After an update, the new list opens another search.
        void lists
          .reopen()
          .catch(() => false)
          .then((isNew) => {
            if (!isOver && !isNew) setFailure('storage');
          });
        return;
      }
      setFailure(null);
      setResults((before) => {
        const base = { ...before, query: reply.query, isOver: reply.type === 'end' };
        return reply.type === 'end' ? base : { ...base, [reply.kind]: reply };
      });
    });
    search.current = opened;
    return () => {
      isOver = true;
      search.current = null;
      opened?.close();
    };
  }, [lists, catalog, setResults, attempt]);

  useEffect(() => {
    if (query === '') return undefined;
    const timer = setTimeout(() => search.current?.ask(query), WAIT_MS);
    return () => clearTimeout(timer);
  }, [query, catalog, attempt]);

  return {
    isShort: query === '',
    isSearching: query !== '' && failure === null && !(results?.query === query && results.isOver),
    failure,
    retry: () => {
      setFailure(null);
      setAttempt((count) => count + 1);
    },
  };
}
