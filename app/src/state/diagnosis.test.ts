import { expect, it, vi } from 'vitest';
import type { Probe } from '../data/probe';
import { m3uProfile, xtreamProfile } from '../data/testing';
import { Failure } from '../domain/failure';
import type { Profile } from '../domain/profile';
import type { AccountInfo } from '../domain/xtream';
import { diagnose } from './diagnosis';

const panel = xtreamProfile('https://tv.example.com');
const list = m3uProfile('https://tv.example.com/list.m3u');
const home = { profile: m3uProfile(''), address: 'http://192.168.0.10/1.ts', internet: false };
const stream = { url: 'https://tv.example.com/live/demo/demo/1.m3u8', hasReserve: false };
const account: AccountInfo = {
  expiresAt: null,
  connections: 0,
  maxConnections: 1,
  outputs: ['m3u8', 'ts'],
};

interface Case {
  /** Of the channel. */
  address?: string;
  profile?: Profile;
  connected?: boolean;
  internet?: boolean;
  account?: Partial<AccountInfo> | Failure;
  answer?: Probe;
  hasStream?: boolean;
}

async function causeOf(given: Case) {
  const { profile = panel, connected = true, internet = true, answer = 'nothing' } = given;
  const probe = vi.fn(() => Promise.resolve(answer));
  const problem = await diagnose(
    profile,
    given.address ?? stream.url,
    given.hasStream === false ? null : stream,
    new AbortController().signal,
    {
      readNetwork: () => Promise.resolve({ connected, internet }),
      test: () =>
        given.account instanceof Failure
          ? Promise.reject(given.account)
          : Promise.resolve({ account: { ...account, ...given.account }, insecure: false }),
      probe,
    },
  );
  return { problem, probed: probe.mock.calls.length };
}

it.each([
  ['the network is down', { internet: false, connected: false }, 'offline', 0],
  ['only the internet is down', { internet: false, answer: 'silent' }, 'offline', 1],
  ['the TV is wrong about the internet', { internet: false }, 'unavailable', 1],
  ['a channel at home is off', { ...home, answer: 'silent' }, 'timeout', 1],
  ['the search breaks', { account: new Failure('storage') }, 'unavailable', 1],
  ['the password changed', { account: new Failure('credentials') }, 'credentials', 0],
  ['the account expired', { account: new Failure('expired') }, 'expired', 0],
  ['the service stopped', { account: new Failure('service') }, 'service', 0],
  ['the server is silent', { account: new Failure('timeout') }, 'timeout', 0],
  ['the server is out of reach', { account: new Failure('unavailable') }, 'timeout', 0],
  ['the account is not known', { account: new Failure('unavailable', 500) }, 'unavailable', 1],
  ['the panel does not send HLS', { account: { outputs: ['ts'] } }, 'format', 0],
  ['the panel sends no list of formats', { account: { outputs: [] } }, 'unavailable', 1],
  ['the account is in use', { account: { connections: 1 }, answer: 'refused' }, 'connections', 1],
  ['one of the channels is refused', { answer: 'refused' }, 'unavailable', 1],
  ['the video is there', { answer: 'video' }, 'format', 1],
  ['the video never comes', { answer: 'silent' }, 'timeout', 1],
  ['nothing was even opened', { hasStream: false }, 'unavailable', 0],
  ['an M3U list has no account', { profile: list, answer: 'refused' }, 'unavailable', 1],
] as [string, Case, string, number][])('knows the cause when %s', async (_, given, cause, asks) => {
  expect(await causeOf(given)).toEqual({ problem: cause, probed: asks });
});

it.each([
  [true, 'timeout'],
  [false, 'offline'],
])('does not wait long for a silent panel (internet: %s)', async (internet, expected) => {
  vi.useFakeTimers();
  let stopped = false;
  const cause = diagnose(panel, stream.url, stream, new AbortController().signal, {
    readNetwork: () => Promise.resolve({ connected: true, internet }),
    test: (_profile, signal) => {
      signal.addEventListener('abort', () => (stopped = true));
      return new Promise(() => undefined);
    },
    probe: () => Promise.resolve('nothing'),
  });
  await vi.advanceTimersByTimeAsync(5100);
  expect(await cause).toBe(expected);
  expect(stopped).toBe(true);
  vi.useRealTimers();
});
