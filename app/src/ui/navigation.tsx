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
import type { Origin, TitleKind } from '../domain/marks';
import type { Place } from '../state/lastChannel';
import type { SavedEntry, Session } from './session';
import { currentScope, focusables, focusElement, focusFirst } from './focus/spatial';

export type Section = 'home' | 'live' | 'movies' | 'series' | 'search' | 'settings';

export type Route =
  | { screen: Section }
  | { screen: 'language' | 'method' | 'profiles' | 'gallery' | 'subtitles' }
  /** With `list`, to send its file again. */
  | { screen: 'pair'; list?: string }
  /** For the key of a provider of subtitles. */
  | { screen: 'pair-key' }
  | { screen: 'importing'; list: string }
  | { screen: 'profile'; id: string | null }
  /** A film or series, with its place in the list. */
  | { screen: 'title'; list: string; kind: TitleKind; id: string; origin: Origin }
  /** With the place of the channel in its category. */
  | ({ screen: 'watch-live'; list: string; category: string | null } & Place)
  /** The episode is null in a film. `restart` leaves out where the user stopped. */
  | {
      screen: 'watch';
      list: string;
      kind: TitleKind;
      id: string;
      origin: Origin;
      episode: string | null;
      restart?: boolean;
    };

interface Entry {
  key: number;
  route: Route;
  focusId: string | null;
  memory: Map<string, Remembered>;
}

interface Remembered {
  value: unknown;
  /** The part that may be saved in the TV. */
  saved: unknown;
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
  /**
   * Opens the lists with one of them in focus, as if reached through Settings.
   * With `next`, goes on to that screen, and Back returns to the lists.
   */
  openLists: (id: string, next?: Route, focusId?: string) => void;
  /** Opens a screen from which Back returns to Home. */
  openFromHome: (route: Route) => void;
  back: () => void;
}

interface Internals extends Navigation {
  entry: Entry;
  /** The place of the user changed, and is worth saving. */
  touch: () => void;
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
const createEntry = (
  route: Route,
  focusId: string | null = null,
  memory: SavedEntry['memory'] = [],
): Entry => {
  lastKey += 1;
  const remembered = memory.map(([name, value]) => [name, { value, saved: value }] as const);
  return { key: lastKey, route, focusId, memory: new Map(remembered) };
};

/**
 * The item in focus, or the one that opened the dialog in front. The menu, the
 * panels and the dialogs know the item the user came from.
 */
const focusedId = (): string | null =>
  currentScope().dataset['focusId'] ??
  document.activeElement?.closest<HTMLElement>('[data-focus-id]')?.dataset['focusId'] ??
  null;

/** Home stays as it was left, so that Back finds it in place. */
const homeEntry = (stack: Entry[]): Entry => {
  const first = stack[0];
  return first?.route.screen === 'home' ? first : createEntry({ screen: 'home' });
};

interface ProviderProps {
  start: Route | readonly SavedEntry[];
  /** Keeps the place of the user for when the TV ends the app. */
  session?: Session;
  children: ReactNode;
}

export function NavigationProvider(props: ProviderProps) {
  const { start, session, children } = props;
  const [stack, setStack] = useState<Entry[]>(() =>
    'screen' in start
      ? [createEntry(start)]
      : start.map(({ route, focusId, memory }) => createEntry(route, focusId, memory)),
  );
  const handlers = useRef<(() => void)[]>([]);
  const current = useRef(stack);
  const entry = stack[stack.length - 1] as Entry;

  const change = useCallback((next: Entry[]) => {
    const leaving = current.current[current.current.length - 1];
    if (leaving) leaving.focusId = focusedId();
    current.current = next;
    setStack(next);
  }, []);

  /** What ends after the app is gone has no place to write. */
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  const touch = useCallback(() => {
    if (isGone.current) return;
    session?.changed(() =>
      current.current.map(({ route, focusId, memory }, index) => ({
        route,
        focusId: index === current.current.length - 1 ? focusedId() : focusId,
        memory: [...memory]
          .filter(([, { saved }]) => saved !== undefined)
          .map(([name, { saved }]) => [name, saved]),
      })),
    );
  }, [session]);
  useEffect(() => {
    touch();
    document.addEventListener('focusin', touch);
    return () => document.removeEventListener('focusin', touch);
  }, [touch, stack]);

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
      openFromHome: (route: Route) => change([homeEntry(current.current), createEntry(route)]),
      openLists: (id: string, next?: Route, focusId?: string) =>
        change([
          homeEntry(current.current),
          createEntry({ screen: 'settings' }, 'lists'),
          createEntry({ screen: 'profiles' }, id),
          ...(next ? [createEntry(next, focusId)] : []),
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

  const value = useMemo(
    () => ({ ...actions, route: entry.route, entry, touch }),
    [actions, entry, touch],
  );
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export const useNavigation = (): Navigation => useInternals();

/**
 * Handles Back before the navigation does, while the component is shown. It
 * changes together with the screen: a moment later, the key would still go to
 * the one that is gone.
 */
export function useBack(handler: () => void, enabled = true) {
  const { interceptBack } = useInternals();
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  useLayoutEffect(() => {
    if (!enabled) return undefined;
    return interceptBack(() => latest.current());
  }, [enabled, interceptBack]);
}

/** For what ends later: the user may already be on another screen. */
export function useIsShown(): () => boolean {
  const shown = useRef(false);
  useLayoutEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return useCallback(() => shown.current, []);
}

const whole = (value: unknown): unknown => value;

/**
 * State that is still there when Back returns to this screen, and when the TV
 * ended the app a moment ago. `keep` leaves out what must not be saved.
 */
export function useScreenState<T>(
  name: string,
  initial: T | (() => T),
  keep: (value: T) => unknown = whole,
): [T, (value: T | ((before: T) => T)) => void] {
  const { entry, touch } = useInternals();
  const { memory } = entry;
  const [value, setValue] = useState<T>(() => {
    const remembered = memory.get(name);
    if (remembered) return remembered.value as T;
    return initial instanceof Function ? initial() : initial;
  });
  const [first] = useState(value);
  const latestKeep = useRef(keep);
  useEffect(() => {
    latestKeep.current = keep;
  });
  const save = useCallback(
    (change: T | ((before: T) => T)) => {
      // Not the drawn value: a key may have changed it since then.
      const before = memory.has(name) ? (memory.get(name)?.value as T) : first;
      const next = change instanceof Function ? change(before) : change;
      if (next === before && change instanceof Function) return;
      memory.set(name, { value: next, saved: latestKeep.current(next) });
      setValue(() => next);
      touch();
    },
    [memory, name, touch, first],
  );
  return [value, save];
}

/**
 * Changes what this screen remembers before it is drawn, for what happened
 * meanwhile in another one.
 */
export function useScreenUpdate(
  update: (remembered: (name: string) => unknown) => Readonly<Record<string, unknown>> | null,
): void {
  const { memory } = useInternals().entry;
  useState(() => {
    const changes = update((name) => memory.get(name)?.value) ?? {};
    Object.entries(changes).forEach(([name, value]) => memory.set(name, { value, saved: value }));
  });
}

function restoreFocus(host: HTMLElement, focusId: string | null): void {
  if (currentScope() !== document.body) return;
  const left = focusables(host).find(
    (item) => focusId !== null && item.dataset['focusId'] === focusId,
  );
  if (left) focusElement(left);
  else focusFirst(host);
}

/** For what takes the place of a screen that was still loading. */
export function useFocusOnArrival(): void {
  const { entry } = useInternals();
  const { focusId } = entry;
  useLayoutEffect(() => {
    const host = document.querySelector<HTMLElement>('.screen-host');
    if (host && document.activeElement === document.body) restoreFocus(host, focusId);
  }, [focusId]);
}

/**
 * For a part that arrives after the rest of the screen. If the user was in it,
 * takes the focus back from the item that stood in, which has the given id.
 */
export function useFocusOnLateArrival(standIn: string): void {
  const { entry } = useInternals();
  const { focusId } = entry;
  useLayoutEffect(() => {
    const host = document.querySelector<HTMLElement>('.screen-host');
    const active = document.activeElement;
    if (!host || focusId === null || focusId === standIn) return;
    if (!(active instanceof HTMLElement) || active.dataset['focusId'] !== standIn) return;
    const left = focusables(host).find((item) => item.dataset['focusId'] === focusId);
    if (left) focusElement(left);
  }, [focusId, standIn]);
}

/** One screen. Puts the focus where the user left it, or on the marked item. */
export function ScreenHost({ children }: { children: (route: Route) => ReactNode }) {
  const { entry } = useInternals();
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (host.current) restoreFocus(host.current, entry.focusId);
  }, [entry]);
  return (
    <div className="screen-host" ref={host} key={entry.key}>
      {children(entry.route)}
    </div>
  );
}
