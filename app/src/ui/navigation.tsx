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
import type { Place } from '../state/lastChannel';
import type { SavedEntry, Session } from './session';
import { currentScope, focusables, focusElement, focusFirst } from './focus/spatial';

export type Section = 'home' | 'live' | 'movies' | 'series' | 'search' | 'settings';
export type TitleKind = 'movie' | 'series';

export type Route =
  | { screen: Section }
  | { screen: 'language' | 'method' | 'profiles' | 'gallery' | 'demo' }
  /** In place of what this version does not have yet. */
  | { screen: 'soon'; name: string; kind?: 'movies' | 'series' }
  /** With `list`, to send its file again. */
  | { screen: 'pair'; list?: string }
  | { screen: 'importing'; list: string }
  | { screen: 'profile'; id: string | null }
  | { screen: 'title'; kind: TitleKind; id: number }
  /** With the place of the channel in its category. */
  | ({ screen: 'watch-live'; list: string; category: string | null } & Place)
  | { screen: 'watch'; kind: TitleKind; id: number; episode?: number; restart?: boolean };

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
  /** What the main menu offers. */
  sections: readonly Section[];
  /** The screens hold made-up content. */
  mock: boolean;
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

const SECTIONS: readonly Section[] = ['home', 'live', 'movies', 'series', 'search', 'settings'];

interface ProviderProps {
  start: Route | readonly SavedEntry[];
  sections?: readonly Section[];
  mock?: boolean;
  /** Keeps the place of the user for when the TV ends the app. */
  session?: Session;
  /** Back on the first screen. */
  onLeave?: () => void;
  children: ReactNode;
}

export function NavigationProvider(props: ProviderProps) {
  const { start, sections = SECTIONS, mock = false, session, onLeave = leaveApp, children } = props;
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

  const touch = useCallback(() => {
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

  const leave = useRef(onLeave);
  useEffect(() => {
    leave.current = onLeave;
  });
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
        else leave.current();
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
    () => ({ ...actions, route: entry.route, entry, sections, mock, touch }),
    [actions, entry, sections, mock, touch],
  );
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

/** For what ends later: the user may already be on another screen. */
export function useIsShown(): () => boolean {
  const shown = useRef(false);
  useEffect(() => {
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
