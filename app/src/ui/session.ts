import { version } from '../../package.json';
import { readSetting, writeSetting } from '../data/settings';
import type { Route } from './navigation';

/** A screen as it is written in the TV. */
export interface SavedEntry {
  route: Route;
  focusId: string | null;
  memory: [name: string, value: unknown][];
}

/**
 * After this long the app opens at Home, as the user expects. Before it, the
 * TV may have ended the app while the user only looked at something else.
 */
const RESUME_MS = 60 * 60 * 1000;
const WAIT_MS = 500;

export interface Session {
  /** Something moved. `read` tells where everything is. */
  changed: (read: () => SavedEntry[]) => void;
  /** Writes at once, for when the app leaves the front. */
  flush: () => void;
  /** Gives up what was not written yet. */
  stop: () => void;
}

/** Writes the place of the user from time to time, and not at every key. */
export function createSession(): Session {
  let read: (() => SavedEntry[]) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (read) {
      writeSetting('session', JSON.stringify({ version, at: Date.now(), stack: read() }));
    }
  };
  return {
    changed: (next) => {
      read = next;
      timer ??= setTimeout(flush, WAIT_MS);
    },
    flush,
    stop: () => {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isEntry = (value: unknown): value is SavedEntry =>
  isRecord(value) &&
  isRecord(value['route']) &&
  typeof value['route']['screen'] === 'string' &&
  Array.isArray(value['memory']);

/** Screens that can be shown again just from what was written. */
const LASTING =
  'home live movies series search settings profiles subtitles gallery language method'.split(' ');

/** A film or series, with all that is needed to find it again. */
function isTitle(route: Record<string, unknown>): boolean {
  const { screen, kind, id, origin, episode = null } = route;
  return (
    (kind === 'movies' || kind === 'series') &&
    typeof id === 'string' &&
    // A series only plays by its episodes.
    (typeof episode === 'string' ||
      (episode === null && !(screen === 'watch' && kind === 'series'))) &&
    isRecord(origin) &&
    (origin['category'] === null || typeof origin['category'] === 'string') &&
    Number.isInteger(origin['index']) &&
    typeof origin['generation'] === 'number'
  );
}

/**
 * Where the user was, or null to start from the beginning. Stops at the first
 * screen that no longer makes sense, such as the form of a deleted list.
 */
export function restoreSession(lists: readonly string[], now = Date.now()): SavedEntry[] | null {
  let saved: unknown;
  try {
    saved = JSON.parse(readSetting('session') ?? 'null');
  } catch {
    return null;
  }
  // Another version may have other screens.
  if (!isRecord(saved) || saved['version'] !== version) return null;
  if (typeof saved['at'] !== 'number' || Math.abs(now - saved['at']) > RESUME_MS) return null;
  const entries: unknown[] = Array.isArray(saved['stack']) ? saved['stack'] : [];
  const stack: SavedEntry[] = [];
  for (const entry of entries) {
    if (!isEntry(entry)) break;
    const { route } = entry;
    const isValid =
      LASTING.includes(route.screen) ||
      (route.screen === 'watch-live' && lists.includes(route.list)) ||
      ((route.screen === 'title' || route.screen === 'watch') &&
        lists.includes(route.list) &&
        isTitle(route)) ||
      (route.screen === 'profile' && (route.id === null || lists.includes(route.id)));
    if (!isValid) break;
    stack.push(entry);
  }
  const [first] = stack;
  // The first setup only goes on while there is no list.
  if (!first) return null;
  if (['language', 'method'].includes(first.route.screen) && lists.length > 0) return null;
  return stack;
}
