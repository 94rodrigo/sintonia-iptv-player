import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { version } from '../../package.json';
import { readSetting, writeSetting } from '../data/settings';
import type { Route } from './navigation';
import { createSession, restoreSession, type SavedEntry } from './session';

const NOW = Date.UTC(2026, 11, 27);
const entry = (route: Route): SavedEntry => ({ route, focusId: null, memory: [] });
const save = (stack: unknown, part = {}) =>
  writeSetting('session', JSON.stringify({ version, at: NOW, stack, ...part }));
const screens = (lists: string[] = ['sala'], now = NOW) =>
  restoreSession(lists, now)?.map(({ route }) => route.screen) ?? null;

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

it('writes at most twice a second, and at once when asked', () => {
  vi.useFakeTimers({ now: NOW });
  const session = createSession();
  session.flush();
  expect(readSetting('session')).toBeNull();
  const read = vi.fn(() => [entry({ screen: 'home' })]);
  for (let key = 0; key < 20; key += 1) session.changed(read);
  expect(read).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  expect(read).toHaveBeenCalledOnce();
  expect(screens()).toEqual(['home']);
  session.changed(() => [entry({ screen: 'live' })]);
  session.flush();
  expect(screens()).toEqual(['live']);
  session.changed(() => [entry({ screen: 'movies' })]);
  session.stop();
  vi.advanceTimersByTime(5000);
  expect(screens()).toEqual(['live']);
});

it('forgets the place after an hour, in another version or with a clock that jumped', () => {
  save([entry({ screen: 'live' })]);
  expect(screens(['sala'], NOW + 59 * 60_000)).toEqual(['live']);
  expect(screens(['sala'], NOW + 61 * 60_000)).toBeNull();
  expect(screens(['sala'], NOW - 61 * 60_000)).toBeNull();
  save([entry({ screen: 'live' })], { version: '0.0.0' });
  expect(screens()).toBeNull();
});

it.each(['{', '7', 'null', '{"version":1}'])('starts over with %s in the storage', (text) => {
  writeSetting('session', text);
  expect(screens()).toBeNull();
});

it('ignores a stack with something else inside', () => {
  save('home');
  expect(screens()).toBeNull();
  save([{ route: 7, memory: [] }]);
  expect(screens()).toBeNull();
  save([entry({ screen: 'home' }), { route: { screen: 'live' } }]);
  expect(screens()).toEqual(['home']);
});

it('stops before the screens that do not come back', () => {
  save([entry({ screen: 'home' }), entry({ screen: 'live' }), entry({ screen: 'pair' })]);
  expect(screens()).toEqual(['home', 'live']);
  save([entry({ screen: 'settings' }), entry({ screen: 'pair' })]);
  expect(screens()).toEqual(['settings']);
});

it('opens the form again only while its list exists', () => {
  save([entry({ screen: 'profiles' }), entry({ screen: 'profile', id: 'sala' })]);
  expect(screens()).toEqual(['profiles', 'profile']);
  expect(screens(['viagem'])).toEqual(['profiles']);
});

it('does not go back to the first setup once there is a list', () => {
  save([entry({ screen: 'method' }), entry({ screen: 'profile', id: null })]);
  expect(screens([])).toEqual(['method', 'profile']);
  expect(screens()).toBeNull();
  save([entry({ screen: 'home' }), entry({ screen: 'importing', list: 'sala' })]);
  expect(screens()).toEqual(['home']);
});

it('opens a title again from its place, and only of a list that exists', () => {
  const origin = { category: null, index: 3, generation: 1 };
  const title = { screen: 'title', list: 'sala', kind: 'movies', id: '7', origin } as const;
  save([
    entry({ screen: 'movies' }),
    entry(title),
    entry({ ...title, screen: 'watch', episode: null }),
  ]);
  expect(screens()).toEqual(['movies', 'title', 'watch']);
  expect(screens(['viagem'])).toEqual(['movies']);
  for (const broken of [{ origin: null }, { kind: 'channels' }, { id: 7 }, { episode: 7 }]) {
    save([entry({ screen: 'movies' }), { route: { ...title, ...broken }, memory: [] }]);
    expect(screens()).toEqual(['movies']);
  }
});
