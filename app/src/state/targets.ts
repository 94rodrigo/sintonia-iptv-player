import type { Library } from '../data/library';
import { probe } from '../data/probe';
import { Failure } from '../domain/failure';
import { hash } from '../domain/hash';
import type { Profile } from '../domain/profile';
import { readNetwork } from '../platform/network';
import type { Target } from '../player/target';
import { diagnose } from './diagnosis';

/** HLS is up to the TV. Everything else may be MPEG-TS, which has a reserve. */
const HLS = /\.m3u8$/i;
const FILE = /\.(mp4|mkv|avi|mov|webm|mp3|aac)$/i;

/** What the player needs to show an address of a list. */
export function targetFor(
  getLibrary: () => Library,
  profile: Profile,
  address: string,
  { recorded = false } = {},
): Target {
  // It left the list, which was the only one to know the address.
  if (address === '') {
    return {
      id: hash([profile.id, 'gone'].join(' ')),
      recorded,
      open: () => Promise.reject(new Failure('unavailable')),
      diagnose: () => Promise.resolve('unavailable'),
    };
  }
  const [path = ''] = address.split(/[?#]/);
  return {
    // The address may carry the account, so only its hash goes around.
    id: hash([profile.id, profile.userAgent, address].join(' ')),
    recorded,
    open: async (_signal, again) => ({
      url: await getLibrary().streamAddress(profile, address, again),
      hasReserve: !recorded && !HLS.test(path) && !FILE.test(path),
    }),
    diagnose: (stream, signal) =>
      diagnose(
        profile,
        address,
        stream,
        signal,
        {
          readNetwork,
          test: (tested, stop) => getLibrary().test(tested, stop),
          probe,
        },
        !recorded,
      ),
  };
}
