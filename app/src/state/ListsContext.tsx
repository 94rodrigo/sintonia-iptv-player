import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { Lists, ListsState } from './lists';

const ListsContext = createContext<Lists | null>(null);

export function ListsProvider({ lists, children }: { lists: Lists; children: ReactNode }) {
  return <ListsContext.Provider value={lists}>{children}</ListsContext.Provider>;
}

/** What can be done with the lists. */
export function useLists(): Lists {
  const lists = useContext(ListsContext);
  if (!lists) throw new Error('ListsProvider is missing');
  return lists;
}

const everything = (state: ListsState): ListsState => state;

/**
 * The lists as they are now, or only the part that `select` takes, so that the
 * progress of a download does not draw again what does not show it. The part
 * must come from the state, and not be created at each call.
 */
export function useListsState(): ListsState;
export function useListsState<T>(select: (state: ListsState) => T): T;
export function useListsState(select: (state: ListsState) => unknown = everything): unknown {
  const { subscribe, getState } = useLists();
  return useSyncExternalStore(subscribe, () => select(getState()));
}
