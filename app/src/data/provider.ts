import { Failure, toFailure } from '../domain/failure';
import type { Programme } from '../domain/guide';
import { startsLikeList } from '../domain/m3u';
import type { Profile } from '../domain/profile';
import * as xtream from '../domain/xtream';
import { readJson, readText, type RequestOptions } from './http';

async function ask(
  profile: Profile,
  action: xtream.Action,
  parameters: Record<string, string>,
  options?: RequestOptions,
): Promise<unknown> {
  try {
    return await readJson(xtream.apiUrl(profile, action, parameters), options);
  } catch (error) {
    throw toFailure(error);
  }
}

/** The user is looking at the page, so they do not wait for minutes either. */
const MOVIE_PAGE: RequestOptions = { limit: 512 * 1024, connect: 15_000, patience: 15_000 };
/** Some series have thousands of episodes. */
const SERIES_PAGE: RequestOptions = { ...MOVIE_PAGE, limit: 8 * 1024 * 1024 };

/** Page of a film of an Xtream list. */
export const movieDetails = async (profile: Profile, id: string, options?: RequestOptions) =>
  xtream.readMovieDetails(
    await ask(profile, 'get_vod_info', { vod_id: id }, { ...MOVIE_PAGE, ...options }),
  );

/** Page of a series of an Xtream list, with its episodes in order. */
export async function seriesDetails(profile: Profile, id: string, options?: RequestOptions) {
  const answer = await ask(
    profile,
    'get_series_info',
    { series_id: id },
    { ...SERIES_PAGE, ...options },
  );
  // Many panels refuse an account like this, and not with the status of HTTP.
  if (typeof answer === 'object' && answer !== null && 'user_info' in answer) {
    const account = xtream.readAccount(answer, Date.now());
    if (typeof account === 'string') throw new Failure(account);
  }
  return xtream.readSeriesDetails(answer);
}

const MAX_SHORT_GUIDE = 256 * 1024;

/** Next programmes of one channel, for when the whole guide has none of it. */
export const channelGuide = async (
  profile: Profile,
  id: string,
  options?: RequestOptions,
): Promise<Programme[]> =>
  xtream.readShortGuide(
    // It is asked for channel after channel, so a panel cannot send whatever it wants.
    await ask(
      profile,
      'get_short_epg',
      { stream_id: id, limit: '10' },
      { limit: MAX_SHORT_GUIDE, ...options },
    ),
  );

export interface Connection {
  /** Null in M3U, which has none. */
  account: xtream.AccountInfo | null;
  /** The server led to an address without encryption. */
  insecure: boolean;
}

/** Tries the address and the account without saving anything. */
export async function testConnection(
  profile: Profile,
  options: RequestOptions = {},
): Promise<Connection> {
  let insecure = false;
  const watched: RequestOptions = {
    ...options,
    onInsecure: () => {
      insecure = true;
    },
  };
  try {
    if (profile.type === 'xtream') {
      const answer = await readJson(xtream.apiUrl(profile), watched);
      const account = xtream.readAccount(answer, Date.now());
      if (typeof account === 'string') throw new Failure(account);
      return { account, insecure };
    }
    let start = '';
    for await (const text of readText(profile.address.trim(), watched)) {
      start += text.slice(0, 4096);
      const list = startsLikeList(start);
      if (list) return { account: null, insecure };
      if (list === false) break;
    }
    throw new Failure('format');
  } catch (error) {
    throw toFailure(error);
  }
}
