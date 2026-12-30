import { act, renderHook } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { SearchReply } from '../data/protocol';
import { useSearch, type Results } from './useSearch';

let reply: (message: SearchReply) => void = () => undefined;
vi.mock('./ListsContext', () => {
  const lists = {
    openSearch: (listener: typeof reply) => {
      reply = listener;
      return { ask: () => undefined, close: () => undefined };
    },
  };
  return { useLists: () => lists, useListsState: () => null };
});

const found = (kind: 'channels' | 'movies' | 'series', query: string, total: number) =>
  ({ type: 'found', kind, query, total, hits: [], generation: 1 }) as SearchReply;

it('keeps each row until the new one arrives', () => {
  const { result, rerender } = renderHook(
    ({ text }) => {
      const [results, setResults] = useState<Results | null>(null);
      const change = useCallback((next: (before: Results | null) => Results | null) => {
        setResults(next);
      }, []);
      return { results, ...useSearch(text, results, change) };
    },
    { initialProps: { text: 'ma' } },
  );
  const totals = () => {
    const { channels, movies, series } = result.current.results ?? {};
    return [channels?.total, movies?.total, series?.total];
  };
  act(() => {
    reply(found('channels', 'ma', 0));
    reply(found('movies', 'ma', 9));
    reply(found('series', 'ma', 4));
    reply({ type: 'end', query: 'ma' });
  });
  expect(result.current.isSearching).toBe(false);
  rerender({ text: 'mar' });
  act(() => reply(found('channels', 'mar', 0)));
  expect(totals()).toEqual([0, 9, 4]);
  expect(result.current.isSearching).toBe(true);
  act(() => reply(found('movies', 'mar', 3)));
  expect(totals()).toEqual([0, 3, 4]);
  act(() => {
    reply(found('series', 'mar', 0));
    reply({ type: 'end', query: 'mar' });
  });
  expect(totals()).toEqual([0, 3, 0]);
  expect(result.current.isSearching).toBe(false);
});

it('shows what arrives after a failure', () => {
  const { result } = renderHook(() => useSearch('ma', null, () => undefined));
  act(() => reply({ type: 'failed', code: 'storage' }));
  expect(result.current.failure).toBe('storage');
  act(() => reply(found('channels', 'ma', 1)));
  expect(result.current.failure).toBeNull();
});
