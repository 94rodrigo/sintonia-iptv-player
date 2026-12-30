import type { Probe } from '../data/probe';
import type { Connection } from '../data/provider';
import { isLocal } from '../domain/address';
import { Failure, toFailure, type FailureCode } from '../domain/failure';
import type { Profile } from '../domain/profile';
import type { AccountInfo } from '../domain/xtream';
import type { Network } from '../platform/network';
import type { Problem, Stream } from '../player/target';

export interface Tools {
  readNetwork: () => Promise<Network>;
  test: (profile: Profile, signal: AbortSignal) => Promise<Connection>;
  probe: (address: string, signal: AbortSignal) => Promise<Probe>;
}

/** What the account alone explains. */
const OF_THE_ACCOUNT: Partial<Record<FailureCode, Problem>> = {
  offline: 'offline',
  credentials: 'credentials',
  expired: 'expired',
  service: 'service',
};

const isFull = (account: AccountInfo | null): boolean =>
  account !== null &&
  account.connections !== null &&
  account.maxConnections !== null &&
  account.connections >= account.maxConnections;

/** The panel says the formats that it sends, and this one is not there. */
const isLeftOut = ({ output }: Profile, account: AccountInfo | null): boolean =>
  account !== null &&
  account.outputs.length > 0 &&
  !account.outputs.includes(output === 'hls' ? 'm3u8' : 'ts');

/** The panel usually answers in less than a second, and the user is waiting. */
const ACCOUNT_MS = 5000;

/** The test of the account, which by itself would wait much longer. */
async function testInTime(
  profile: Profile,
  signal: AbortSignal,
  test: Tools['test'],
): Promise<Connection> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Failure('timeout')), ACCOUNT_MS);
  });
  try {
    return await Promise.race([test(profile, controller.signal), late]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    stop();
  }
}

async function findCause(
  profile: Profile,
  stream: Stream | null,
  signal: AbortSignal,
  { test, probe }: Tools,
  isLive: boolean,
): Promise<Problem> {
  let account: AccountInfo | null = null;
  if (profile.type === 'xtream') {
    try {
      ({ account } = await testInTime(profile, signal, test));
    } catch (error) {
      const { code, status } = toFailure(error);
      const known = OF_THE_ACCOUNT[code];
      if (known) return known;
      // The server of the account is the one of the streams.
      if (code === 'timeout' || (code === 'unavailable' && status === null)) return 'timeout';
    }
    if (isLive && isLeftOut(profile, account)) return 'format';
  }
  if (!stream) return 'unavailable';
  const answer = await probe(stream.url, signal);
  if (answer === 'video') return 'format';
  if (answer === 'silent') return 'timeout';
  if (isFull(account)) return 'connections';
  return 'unavailable';
}

/**
 * Finds out why a stream does not play. The player only says that it did not,
 * so this asks one by one: the network, the account and the stream itself.
 * `address` is the one of the channel, since the stream may go through the
 * local proxy.
 */
export async function diagnose(
  profile: Profile,
  address: string,
  stream: Stream | null,
  signal: AbortSignal,
  tools: Tools,
  isLive = true,
): Promise<Problem> {
  const network = await tools.readNetwork();
  if (!network.connected) return 'offline';
  const cause = await findCause(profile, stream, signal, tools, isLive);
  // The TV may be wrong about the internet, so only silence confirms it. A
  // server at home answers without it.
  const isAlone = !network.internet && !isLocal(address);
  return cause === 'timeout' && isAlone ? 'offline' : cause;
}
