import { describe, expect, it } from 'vitest';
import {
  accountIn,
  isLocal,
  needsProxy,
  normalizeAddress,
  problemsOf,
  secretsOf,
  xtreamBase,
} from './address';
import { emptyProfile, needsRefresh } from './profile';

const PANEL = 'http://tv.example.com:8080';
const query = new URLSearchParams({ username: 'ana', password: 'p&s' }).toString();

it.each([
  [' tv.example.com:8080/ ', 'http://tv.example.com:8080'],
  ['192.168.0.10:8080', 'http://192.168.0.10:8080'],
  ['HTTPS://tv.example.com/', 'HTTPS://tv.example.com'],
  ['http://tv.example.com/list.m3u?a=1', 'http://tv.example.com/list.m3u?a=1'],
  ['http://tv.example.com/folder/', 'http://tv.example.com/folder/'],
  ['not an address', 'not an address'],
  ['ftp://tv.example.com', 'ftp://tv.example.com'],
  ['', ''],
])('adjusts %j to %j', (typed, expected) => {
  expect(normalizeAddress(typed)).toBe(expected);
});

it.each([
  [`${PANEL}/player_api.php`, PANEL],
  [`${PANEL}/c/`, PANEL],
  [`${PANEL}/folder/c`, `${PANEL}/folder`],
  ['tv.example.com:8080/', PANEL],
])('leaves only the server of the panel in %j', (typed, expected) => {
  expect(normalizeAddress(typed, 'xtream')).toBe(expected);
});

it('keeps an address with an account, for the user to decide', () => {
  const pasted = `${PANEL}/get.php?${query}&type=m3u_plus`;
  expect(normalizeAddress(pasted, 'xtream')).toBe(pasted);
  expect(accountIn(pasted)).toEqual({
    type: 'xtream',
    address: PANEL,
    username: 'ana',
    password: 'p&s',
  });
  expect(accountIn(`${PANEL}/get.php?username=ana`)).toBeNull();
  expect(accountIn(`${PANEL}/other.php?${query}`)).toBeNull();
  const profile = { ...emptyProfile, name: 'x', address: pasted, username: 'a', password: 'b' };
  expect(problemsOf(profile)).toEqual({ address: 'profile.accountInAddress' });
  expect(secretsOf(profile)).toEqual(['a', 'b', 'ana', 'p&s']);
});

it('finds the accounts of every address of a profile', () => {
  const guide = 'http://tv.example.com/g.xml?token=t1&x=1';
  const profile = { ...emptyProfile, address: 'http://us%20er:pw@tv.example.com/', guide };
  expect(secretsOf(profile)).toEqual(['us er', 'pw', 't1']);
  expect(needsProxy(profile)).toBe(true);
  expect(needsProxy({ ...profile, address: PANEL })).toBe(false);
  expect(needsProxy({ ...profile, address: PANEL, userAgent: 'x' })).toBe(true);
});

it.each([
  ['http://192.168.0.1/a', true],
  ['http://10.0.0.1:80/', true],
  ['http://172.20.1.1/', true],
  ['http://172.40.1.1/', false],
  ['http://127.0.0.1/', true],
  // The browser writes these forms as 127.0.0.1.
  ['http://2130706433/', true],
  ['http://[::1]/', true],
  ['http://[fd00::1]/', true],
  ['http://router/', true],
  ['http://nas.local/', true],
  ['http://tv.example.com/', false],
  ['http://10.example.com/', false],
  ['http://[2001:db8::1]/', false],
])('%s is of the home: %s', (address, expected) => {
  expect(isLocal(address)).toBe(expected);
});

it('accepts only http and https', () => {
  expect(xtreamBase('file:///etc/passwd')).toBeNull();
  const profile = { ...emptyProfile, type: 'm3u' as const, name: 'x' };
  expect(problemsOf({ ...profile, address: 'rtmp://tv.example.com/a' })).toHaveProperty('address');
  expect(problemsOf({ ...profile, address: PANEL, guide: 'x' })).toHaveProperty('guide');
});

describe('needsRefresh', () => {
  const now = Date.UTC(2026, 11, 27);
  const hour = 3_600_000;
  it.each([
    ['daily', null, true],
    ['daily', now - 23 * hour, false],
    ['daily', now - 24 * hour, true],
    // The clock of the TV was in the future when the list was saved.
    ['daily', now + 48 * hour, true],
    ['manual', now - 999 * hour, false],
    ['manual', null, true],
    ['opening', now, true],
  ] as const)('%s, updated at %s: %s', (refresh, updatedAt, expected) => {
    expect(needsRefresh(refresh, updatedAt, now)).toBe(expected);
  });
});
