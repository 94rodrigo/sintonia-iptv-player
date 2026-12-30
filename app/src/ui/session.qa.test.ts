import { beforeEach, expect, it } from 'vitest';
import { version } from '../../package.json';
import { writeSetting } from '../data/settings';
import { restoreSession } from './session';

const origin = { category: null, index: 3, generation: 1 };
const home = { route: { screen: 'home' }, focusId: null, memory: [] };
const title = { screen: 'title', list: 'sala', kind: 'movies', id: '7', origin };
const restored = (stack: unknown) => {
  writeSetting('session', JSON.stringify({ version, at: 1000, stack }));
  return restoreSession(['sala'], 1000)?.map(({ route }) => route.screen) ?? null;
};

beforeEach(() => localStorage.clear());

it.each([
  [{ origin: { ...origin, category: 7 } }],
  [{ origin: { ...origin, index: '3' } }],
  [{ origin: { ...origin, index: 1.5 } }],
  [{ origin: { ...origin, generation: null } }],
  [{ origin: [] }],
  [{ origin: undefined }],
  [{ id: null }],
  [{ kind: 'episodes' }],
  [{ list: null }],
  [{ list: 'outra' }],
])('does not open a title with %j', (broken) => {
  expect(restored([home, { ...home, route: { ...title, ...broken } }])).toEqual(['home']);
});

// The screen would wait forever: there is no episode to look for.
it('does not open the player of a series without its episode', () => {
  const route = { ...title, screen: 'watch', kind: 'series', episode: null };
  expect(restored([home, { ...home, route }])).toEqual(['home']);
});
