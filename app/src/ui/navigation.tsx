import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { leaveApp, onBack } from '../platform/back';
import { currentScope, focusables, focusElement, focusFirst } from './focus/spatial';

export type Section = 'home' | 'live' | 'movies' | 'series' | 'search' | 'settings';
export type TitleKind = 'movie' | 'series';

export type Route =
  | { screen: Section }
  | { screen: 'language' | 'method' | 'pair' | 'profiles' | 'gallery' }
  | { screen: 'importing'; list: string }
  | { screen: 'profile'; id: string | null }
  | { screen: 'title'; kind: TitleKind; id: number }
  | { screen: 'watch-live'; channel: number; category?: string }
  | { screen: 'watch'; kind: TitleKind; id: number; episode?: number; restart?: boolean };

interface Entry {
  key: number;
  route: Route;
  focusId: string | null;
  memory: Map<string, unknown>;
}

interface Navigation {
  route: Route;
  /** Opens a screen. Back returns to the current one. */
  go: (route: Route) => void;
  /** Opens a section of the menu. Back returns to Home. */
  openSection: (section: Section) => void;
  /** Starts over from a screen, with nothing to go back to. */
  restart: (route: Route) => void;
  /** Puts another screen in place of this one. */
  replace: (route: Route) => void;
  /** Opens the lists with one of them in focus, as if reached through Settings. */
  openLists: (id: string) => void;
  back: () => void;
}

interface Internals extends Navigation {
  entry: Entry;
  /** Returns a function that removes the handler. */
  interceptBack: (handler: () => void) => () => void;
}

const NavigationContext = createContext<Internals | null>(null);

function useInternals(): Internals {
  const value = useContext(NavigationContext);
  if (!value) throw new Error('NavigationProvider is missing');
  return value;
}

let lastKey = 0;
const createEntry = (route: Route, focusId: string | null = null): Entry => {
  lastKey += 1;
  return { key: lastKey, route, focusId, memory: new Map() };
};

/** Home stays as it was left, so that Back finds it in place. */
const homeEntry = (stack: Entry[]): Entry => {
  const first = stack[0];
  return first?.route.screen === 'home' ? first : createEntry({ screen: 'home' });
};

export function NavigationProvider({ start, children }: { start: Route; children: ReactNode }) {
  const [stack, setStack] = useState<Entry[]>(() => [createEntry(start)]);
  const handlers = useRef<(() => void)[]>([]);
  const current = useRef(stack);
  const entry = stack[stack.length - 1] as Entry;

  const change = useCallback((next: Entry[]) => {
    const leaving = current.current[current.current.length - 1];
    // The menu, the panels and the dialogs know the item the user came from.
    const focused = document.activeElement?.closest<HTMLElement>('[data-focus-id]');
    const id = currentScope().dataset['focusId'] ?? focused?.dataset['focusId'];
    if (leaving) leaving.focusId = id ?? null;
    current.current = next;
    setStack(next);
  }, []);

  const actions = useMemo(
    () => ({
      go: (route: Route) => change([...current.current, createEntry(route)]),
      replace: (route: Route) => change([...current.current.slice(0, -1), createEntry(route)]),
      restart: (route: Route) => change([createEntry(route)]),
      openSection: (section: Section) =>
        change(
          section === 'home'
            ? [createEntry({ screen: 'home' })]
            : [homeEntry(current.current), createEntry({ screen: section })],
        ),
      openLists: (id: string) =>
        change([
          homeEntry(current.current),
          createEntry({ screen: 'settings' }, 'lists'),
          createEntry({ screen: 'profiles' }, id),
        ]),
      back: () => {
        if (current.current.length > 1) change(current.current.slice(0, -1));
        else leaveApp();
      },
      interceptBack: (handler: () => void) => {
        handlers.current.push(handler);
        return () => {
          handlers.current = handlers.current.filter((other) => other !== handler);
        };
      },
    }),
    [change],
  );

  useEffect(
    () =>
      onBack(() => {
        const handler = handlers.current[handlers.current.length - 1];
        if (handler) handler();
        else actions.back();
      }),
    [actions],
  );

  const value = useMemo(() => ({ ...actions, route: entry.route, entry }), [actions, entry]);
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export const useNavigation = (): Navigation => useInternals();

/** Handles Back before the navigation does, while the component is shown. */
export function useBack(handler: () => void, enabled = true) {
  const { interceptBack } = useInternals();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    return interceptBack(() => latest.current());
  }, [enabled, interceptBack]);
}

/** State that is still there when Back returns to this screen. */
export function useScreenState<T>(name: string, initial: T): [T, (value: T) => void] {
  const { memory } = useInternals().entry;
  const [value, setValue] = useState<T>(() =>
    memory.has(name) ? (memory.get(name) as T) : initial,
  );
  const save = useCallback(
    (next: T) => {
      memory.set(name, next);
      setValue(next);
    },
    [memory, name],
  );
  return [value, save];
}

/** One screen. Puts the focus where the user left it, or on the marked item. */
export function ScreenHost({ children }: { children: (route: Route) => ReactNode }) {
  const { entry } = useInternals();
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!host.current || currentScope() !== document.body) return;
    const left = focusables(host.current).find(
      (item) => entry.focusId !== null && item.dataset['focusId'] === entry.focusId,
    );
    if (left) focusElement(left);
    else focusFirst(host.current);
  }, [entry]);
  return (
    <div className="screen-host" ref={host} key={entry.key}>
      {children(entry.route)}
    </div>
  );
}
