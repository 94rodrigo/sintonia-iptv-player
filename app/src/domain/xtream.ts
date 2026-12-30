import { parseAddress, xtreamBase } from './address';
import { MAX_ADDRESS, MAX_NAME } from './blocks';
import type { Channel, Movie, Series } from './catalog';
import type { Programme } from './guide';
import type { LiveOutput, Profile } from './profile';

/** What a panel answers. Numbers come as text, and any field may be missing. */
export type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, limit = MAX_ADDRESS): string =>
  typeof value === 'string'
    ? value.slice(0, limit).trim()
    : typeof value === 'number'
      ? String(value)
      : '';
const short = (value: unknown): string => text(value, MAX_NAME);

function number(value: unknown): number | null {
  const found = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof found === 'number' && Number.isFinite(found) ? found : null;
}

const image = (value: unknown): string => {
  const address = text(value);
  return /^https?:\/\//i.test(address) && address.length < MAX_ADDRESS ? address : '';
};

/** Zero means that nobody rated it. */
const rating = (value: unknown): number | null => number(value) || null;

const year = (...values: unknown[]): number | null => {
  for (const value of values) {
    const [found] = /\b(19|20)\d\d\b/.exec(text(value)) ?? [];
    if (found) return Number(found);
  }
  return null;
};

/** Safe in an address: the panel chooses it, and it ends up in the path. */
const extension = (value: unknown): string =>
  /^[a-z0-9]{1,5}$/i.test(text(value)) ? text(value).toLowerCase() : 'mp4';

export type Action =
  | 'get_live_categories'
  | 'get_vod_categories'
  | 'get_series_categories'
  | 'get_live_streams'
  | 'get_vod_streams'
  | 'get_series'
  | 'get_vod_info'
  | 'get_series_info'
  | 'get_short_epg';

type Account = Pick<Profile, 'address' | 'username' | 'password'>;

export function apiUrl(
  profile: Account,
  action?: Action,
  parameters: Record<string, string> = {},
): string {
  const query = new URLSearchParams({
    username: profile.username,
    password: profile.password,
    ...(action ? { action } : {}),
    ...parameters,
  });
  return `${xtreamBase(profile.address) ?? ''}/player_api.php?${query.toString()}`;
}

const streamUrl = (profile: Account, folder: string, id: string, ending: string) =>
  [xtreamBase(profile.address) ?? '', folder, profile.username, profile.password, id]
    .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
    .join('/') + `.${ending}`;

/** Addresses with the password inside: never log or show them. */
export const liveUrl = (profile: Account & { output: LiveOutput }, id: string): string =>
  streamUrl(profile, 'live', id, profile.output === 'ts' ? 'ts' : 'm3u8');
export const movieUrl = (profile: Account, id: string, ending: string): string =>
  streamUrl(profile, 'movie', id, ending);
export const episodeUrl = (profile: Account, id: string, ending: string): string =>
  streamUrl(profile, 'series', id, ending);

export interface AccountInfo {
  /** Null when the account does not expire or the panel does not say. */
  expiresAt: number | null;
  connections: number | null;
  maxConnections: number | null;
  /** Ways in which the panel sends live TV. Empty when it does not say. */
  outputs: string[];
}

export type AccountProblem = 'credentials' | 'expired' | 'format';

/** The account, or why it cannot be used. */
export function readAccount(value: unknown, now: number): AccountInfo | AccountProblem {
  if (!isRecord(value) || !isRecord(value['user_info'])) return 'format';
  const user = value['user_info'];
  if (number(user['auth']) === 0 || user['auth'] === false) return 'credentials';
  const status = text(user['status']).toLowerCase();
  const seconds = number(user['exp_date']);
  const server = isRecord(value['server_info']) ? value['server_info'] : {};
  // The clock of the server decides: the one of the TV may be wrong.
  const clock = number(server['timestamp_now']);
  const present = clock ? clock * 1000 : now;
  const expiresAt = seconds ? seconds * 1000 : null;
  if (status === 'expired' || (expiresAt !== null && expiresAt <= present)) return 'expired';
  if (status === 'banned' || status === 'disabled') return 'credentials';
  const outputs = user['allowed_output_formats'];
  return {
    expiresAt,
    connections: number(user['active_cons']),
    maxConnections: number(user['max_connections']) || null,
    outputs: Array.isArray(outputs) ? outputs.map((output) => short(output)).filter(Boolean) : [],
  };
}

export const readCategory = (raw: Raw): { id: string; name: string } | null => {
  const id = short(raw['category_id']);
  return id ? { id, name: short(raw['category_name']) } : null;
};

/** Some panels give only the list of categories, and not the first one. */
export const categoryOf = (raw: Raw): string => {
  const ids = raw['category_ids'];
  return short(raw['category_id']) || (Array.isArray(ids) ? short(ids[0]) : '');
};

export function readChannel(raw: Raw): Channel | null {
  const id = short(raw['stream_id']);
  const name = short(raw['name']);
  if (!id || !name) return null;
  return {
    id,
    name,
    logo: image(raw['stream_icon']),
    number: number(raw['num']),
    guide: short(raw['epg_channel_id']),
    url: '',
  };
}

export function readMovie(raw: Raw): Movie | null {
  const id = short(raw['stream_id']);
  const name = short(raw['name']);
  if (!id || !name) return null;
  return {
    id,
    name,
    logo: image(raw['stream_icon']),
    rating: rating(raw['rating']),
    year: year(raw['year'], raw['releaseDate'], /\((?:19|20)\d\d\)/.exec(name)?.[0]),
    extension: extension(raw['container_extension']),
    url: '',
  };
}

export function readSeries(raw: Raw): Series | null {
  const id = short(raw['series_id']);
  const name = short(raw['name']);
  if (!id || !name) return null;
  return {
    id,
    name,
    logo: image(raw['cover']),
    rating: rating(raw['rating']),
    year: year(raw['year'], raw['releaseDate'], raw['release_date']),
  };
}

/** What the page of a film or series shows. Empty text for what is missing. */
export interface Details {
  plot: string;
  genre: string;
  cast: string;
  director: string;
  backdrop: string;
  rating: number | null;
  year: number | null;
  minutes: number | null;
  /** Finds the subtitles. */
  tmdb: string;
}

const minutesOf = (info: Raw): number | null => {
  const seconds = number(info['duration_secs']);
  return seconds && seconds > 0 ? Math.round(seconds / 60) : null;
};

function readDetails(info: Raw): Details {
  const backdrops = info['backdrop_path'];
  return {
    plot: text(info['plot']) || text(info['description']),
    genre: text(info['genre']),
    cast: text(info['cast']) || text(info['actors']),
    director: text(info['director']),
    backdrop: image(Array.isArray(backdrops) ? backdrops[0] : backdrops),
    rating: rating(info['rating']),
    year: year(info['releasedate'], info['releaseDate'], info['release_date']),
    minutes: minutesOf(info),
    tmdb: text(info['tmdb_id']) || text(info['tmdb']),
  };
}

export const readMovieDetails = (value: unknown): Details =>
  readDetails(isRecord(value) && isRecord(value['info']) ? value['info'] : {});

export interface SeriesEpisode {
  id: string;
  season: number;
  episode: number;
  name: string;
  plot: string;
  logo: string;
  minutes: number | null;
  extension: string;
  /** Empty in Xtream: that address is built when it is needed. */
  url: string;
}

/** Far beyond any real series. */
const MAX_EPISODES = 10_000;

/** Some panels send numbers that make no sense. */
const order = (value: unknown): number | null => {
  const found = number(value);
  return found === null ? null : Math.max(0, Math.trunc(found));
};

/** Half of a pair of characters cannot go in an address. */
const fitsAddress = (id: string): boolean => {
  try {
    return encodeURIComponent(id) !== '';
  } catch {
    return false;
  }
};

/** Seasons come as an object of lists or as a list of lists. */
export function readSeriesDetails(value: unknown): Details & { episodes: SeriesEpisode[] } {
  const answer = isRecord(value) ? value : {};
  const found = answer['episodes'] ?? {};
  const seasons = Object.entries(found).flatMap(([key, list]) => {
    // The position in a list says nothing: it may begin with the specials.
    const season = Array.isArray(found) ? null : order(key);
    return [list].flat().map((raw: unknown) => ({ raw, season }));
  });
  // A repeated one would come after itself, and the series would never go on.
  const known = new Set<string>();
  const episodes = seasons.slice(0, MAX_EPISODES).flatMap(({ raw, season }) => {
    if (!isRecord(raw)) return [];
    const id = short(raw['id']);
    const info = isRecord(raw['info']) ? raw['info'] : {};
    if (!fitsAddress(id) || known.has(id)) return [];
    known.add(id);
    return [
      {
        id,
        season: order(raw['season']) ?? season ?? 1,
        episode: order(raw['episode_num']) ?? 0,
        name: short(raw['title']),
        plot: text(info['plot']),
        logo: image(info['movie_image']),
        minutes: minutesOf(info),
        extension: extension(raw['container_extension']),
        url: '',
      },
    ];
  });
  episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return { ...readDetails(isRecord(answer['info']) ? answer['info'] : {}), episodes };
}

/** The panel encodes the texts of the guide in base64. */
function fromBase64(value: unknown): string {
  const encoded = text(value);
  try {
    const bytes = Uint8Array.from(atob(encoded), (letter) => letter.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
  } catch {
    // Some panels send plain text.
    return encoded;
  }
}

/** The panel is asked for ten. */
const MAX_LISTINGS = 20;

export function readShortGuide(value: unknown): Programme[] {
  const listings = isRecord(value) ? value['epg_listings'] : null;
  if (!Array.isArray(listings)) return [];
  return listings
    .slice(0, MAX_LISTINGS)
    .filter(isRecord)
    .map((raw) => ({
      start: (number(raw['start_timestamp']) ?? 0) * 1000,
      stop: (number(raw['stop_timestamp']) ?? 0) * 1000,
      title: fromBase64(raw['title']),
      description: fromBase64(raw['description']),
    }))
    .filter(({ start, stop, title }) => start > 0 && stop > start && title !== '')
    .sort((a, b) => a.start - b.start);
}

/** Guide of the whole panel, for the lists that do not name another one. */
export const panelGuide = (profile: Account): string => {
  const base = parseAddress(profile.address) ? (xtreamBase(profile.address) ?? '') : '';
  const query = new URLSearchParams({ username: profile.username, password: profile.password });
  return `${base}/xmltv.php?${query.toString()}`;
};
