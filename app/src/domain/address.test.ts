import { describe, expect, it } from 'vitest';
import {
  accountIn,
  isLocal,
  mayReachHome,
  needsProxy,
  normalizeAddress,
  problemsOf,
  secretsOf,
  withoutAccount,
  xtreamBase,
} from './address';
import { emptyProfile, needsRefresh, needsRefreshOnReturn } from './profile';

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

it.each([
  ['daily', 23, false],
  ['daily', 24, true],
  ['opening', 0.9, false],
  ['opening', 1, true],
  ['manual', 999, false],
] as const)('on the return to the app, %s after %s h: %s', (refresh, hours, expected) => {
  const now = Date.UTC(2026, 11, 27);
  expect(needsRefreshOnReturn(refresh, now - hours * 3_600_000, now)).toBe(expected);
  expect(needsRefreshOnReturn(refresh, null, now)).toBe(true);
});

it('leaves the password and the addresses with an account out of a draft', () => {
  const plain = {
    ...emptyProfile,
    name: 'Sala',
    address: 'http://tv.example.com',
    username: 'ana',
  };
  expect(withoutAccount(plain)).toEqual({ profile: plain, dropped: [] });
  for (const address of [
    'http://tv.example.com/get.php?username=ana&password=mar',
    'http://tv.example.com/list?k=mar',
    'http://ana:mar@tv.example.com/list',
    'http://tv.example.com/list#mar',
    'http://tv.example.com/ana/mar/list.m3u',
    'tv.example.com/p/mar.m3u',
    'http://ana:mar',
    // Still being typed.
    'ana:mar@tv.example',
  ]) {
    const { profile, dropped } = withoutAccount({
      ...plain,
      address,
      guide: address,
      password: 'mar',
    });
    expect(JSON.stringify(profile)).not.toContain('mar');
    expect(dropped).toEqual(['password', 'address', 'guide']);
  }
});

it('knows the account in the folders of a list', () => {
  const profile = { ...emptyProfile, address: 'http://tv.example.com/ana/m%26r/list.m3u' };
  expect(secretsOf(profile)).toEqual(['ana', 'm&r']);
});

it.each(['http://nas.local./x', 'http://localhost./x', 'http://tv.home.arpa/x'])(
  'takes %s for a device of the home',
  (address) => expect(isLocal(address)).toBe(true),
);

it.each([
  ['http://cdn.example.org/1.ts', 'http://tv.example.com/l', false],
  ['http://192.168.0.5/1.ts', 'http://tv.example.com/l', false],
  ['http://TV.example.com:81/1.ts', 'https://tv.example.com/l', true],
  ['http://cdn.example.org/1.ts', 'http://192.168.0.2/l', true],
  ['x', '', false],
])('knows whether %s, of the list %s, may lead home', (address, list, expected) => {
  expect(mayReachHome(address, list)).toBe(expected);
});
