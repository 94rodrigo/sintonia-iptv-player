import { isOfEpisode, readFile } from './file';
import {
  SubtitleFailure,
  type Hit,
  type SubtitleLanguage,
  type SubtitleProvider,
  type Wanted,
} from './provider';
import { ask, isRecord, jsonOf, pause, type Answer, type Json } from './request';

/** The key of the user. It never leaves the storage of the app, but to go to SubDL. */
export interface SubdlAccount {
  key: string;
  /** The provider refused it, and must not be asked again with it. */
  isRejected: boolean;
}

const API = 'https://api.subdl.com/api/v1';
const FILES = 'https://dl.subdl.com';
/** The page with its list refuses programs. These are the ones that Bazarr uses. */
const CODES: Record<SubtitleLanguage, string> = { 'pt-BR': 'BR_PT', en: 'EN' };
const AGAIN_MS = 1000;
/** Lists often have the year of another country. */
const NEAR_YEARS = 1;
/** The most that it sends at once. */
const MAX_HITS = 30;
const MAX_NAME = 200;
/** A package, or one file out of it. */
const PLACE = /^\/subtitle\/[\w.-]{1,120}(\/[\w.-]{1,120})?$/;
const OVER = ['daily_limit', 'api_download_limit_exceeded', 'download_limit_exceeded'];

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
/** Null also for 0, which is how it says that it does not know. */
const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
const records = (value: unknown): Json[] =>
  Array.isArray(value) ? (value as unknown[]).filter(isRecord) : [];

/**
 * Where a file is, without what comes after the path: the provider puts the
 * key of the user there, and this is kept with what the user chose.
 */
function placeOf(value: unknown): string | null {
  const [place = ''] = text(value)
    .replace(/^https:\/\/dl\.subdl\.com(?=\/)/, '')
    .split(/[?#]/);
  return PLACE.test(place) && !place.includes('..') ? place : null;
}

/** Whether a number that may be missing is of another season or episode. */
const isOther = (found: unknown, wanted: number): boolean =>
  number(found) !== null && number(found) !== wanted;

/** Whether what was sent is of the episode, alone or among others. */
function hasEpisode(raw: Json, { season, episode }: NonNullable<Wanted['episode']>): boolean {
  if (isOther(raw['season'], season)) return false;
  if (raw['full_season'] === true) return true;
  const first = number(raw['episode_from']);
  const last = number(raw['episode_end']);
  if (first !== null && last !== null) return first <= episode && episode <= last;
  return !isOther(raw['episode'], episode);
}

/** Whether a file is known to be of another one, even alone in its package. */
const isOfOther = (file: Json, { season, episode }: NonNullable<Wanted['episode']>): boolean =>
  isOther(file['season'], season) || isOther(file['episode'], episode);

/** The file inside the package that is worth having, or null when none is. */
function fileOf(files: Json[], episode: Wanted['episode']): Json | null {
  const readable = files.filter(({ format, name }) =>
    /^(srt|vtt)$/i.test(text(format) || (text(name).split('.').pop() ?? '')),
  );
  const own = !episode
    ? readable
    : readable.filter((file) =>
        number(file['episode']) !== null
          ? number(file['episode']) === episode.episode && !isOther(file['season'], episode.season)
          : isOfEpisode(text(file['name']), episode),
      );
  // Alone, it may have a name that says nothing.
  const candidates =
    own.length > 0 || files.length > 1
      ? own
      : readable.filter((file) => !episode || !isOfOther(file, episode));
  // Specials have the numbers of the other episodes, and the season 0 of who does not know.
  const isSure = (file: Json) => Number(number(file['season']) === episode?.season);
  const size = (file: Json) => number(file['size']) ?? 0;
  return candidates.sort((a, b) => isSure(b) - isSure(a) || size(b) - size(a))[0] ?? null;
}

/** Null when it is of no use here. */
function readHit(raw: Json, language: SubtitleLanguage, wanted: Wanted): Hit | null {
  const { episode, title } = wanted;
  const code = text(raw['language']);
  // Not documented, so it only counts when it is plainly another one.
  if (/^[A-Z]{2}(_[A-Z]{2})?$/.test(code) && code !== CODES[language]) return null;
  if (episode && !hasEpisode(raw, episode)) return null;
  const files = records(raw['unpack_files']);
  const file = fileOf(files, episode);
  if (files.length > 0 && !file) return null;
  const place = placeOf((file ?? raw)['url']);
  const release = text(raw['release_name']) || text(raw['name']);
  const forced = /\bforced\b/i;
  // Only has the words that the film does not translate by itself.
  if (place === null || (forced.test(release) && !forced.test(title))) return null;
  // A package may have the whole season, and each episode has other words.
  const id = episode && !file ? `${place}#${episode.season}x${episode.episode}` : place;
  return {
    provider: 'subdl',
    id,
    language,
    release: release.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME),
    downloads: null,
    forDeaf: raw['hi'] === true || raw['hi'] === 1,
    automatic: raw['ai_translated'] === true,
    exact: false,
  };
}

interface Options {
  account: SubdlAccount;
  /** The provider does not accept the key any more. */
  onRejected: () => void;
  /** Milliseconds before another try. */
  pause?: number;
}

/** https://subdl.com/api-doc */
export class SubDl implements SubtitleProvider {
  readonly id = 'subdl';
  /** It does not say what is left, only when it is over. */
  readonly quota = null;
  private readonly key: string;
  private isRejected: boolean;
  private readonly pause: number;

  constructor(private readonly options: Options) {
    this.key = options.account.key;
    this.isRejected = options.account.isRejected;
    this.pause = options.pause ?? AGAIN_MS;
  }

  /**
   * The key goes in the address because that is what the documentation asks
   * for. No address is ever shown or written in a log.
   */
  private async send(address: string, signal?: AbortSignal, again = true): Promise<Answer> {
    if (this.isRejected) throw new SubtitleFailure('credentials');
    // Its files may be in another server, which it chooses.
    const mayRedirect = address.startsWith(`${FILES}/`);
    const mark = address.includes('?') ? '&' : '?';
    const whole = `${address}${mark}${new URLSearchParams([['api_key', this.key]]).toString()}`;
    const answer = await ask(whole, { signal, mayRedirect });
    const { status } = answer;
    const error = status >= 400 ? jsonOf(answer) : null;
    const name = text(error?.['error']);
    const isLimit = status === 429 || status === 403;
    if (isLimit && OVER.includes(name)) throw new SubtitleFailure('quota');
    if (status === 402 || (status === 403 && name === 'download_token_required')) {
      // The key does not give this file, and may still give others.
      throw new SubtitleFailure('denied');
    }
    if (status === 401 || status === 403) {
      // The page of something on the way says nothing about the key.
      if (!error) throw new SubtitleFailure('unavailable');
      // Nor does a refusal for another reason, which may be gone tomorrow.
      const reason = `${name} ${text(error['message'])}`;
      if (status === 403 && (!/key|auth/i.test(reason) || /limit/i.test(reason))) {
        throw new SubtitleFailure(mayRedirect ? 'denied' : 'unavailable');
      }
      this.isRejected = true;
      this.options.onRejected();
      throw new SubtitleFailure('credentials');
    }
    if (status === 429 || status >= 500) {
      if (!again) throw new SubtitleFailure(status === 429 ? 'busy' : 'unavailable');
      await pause(this.pause, signal);
      return this.send(address, signal, false);
    }
    return answer;
  }

  /** Throws `credentials` when the provider does not know the key. */
  async check(signal?: AbortSignal): Promise<void> {
    const answer = await this.send(`${API}/me`, signal);
    const content = jsonOf(answer);
    if (answer.status !== 200 || !content || content['status'] === false) {
      throw new SubtitleFailure('unavailable');
    }
  }

  private async find(
    parameters: Record<string, string>,
    wanted: Wanted,
    language: SubtitleLanguage,
    signal: AbortSignal,
    isNearYear = false,
  ): Promise<Hit[]> {
    const { episode, year } = wanted;
    const query = new URLSearchParams({
      ...parameters,
      type: episode ? 'tv' : 'movie',
      ...(episode && {
        season_number: String(episode.season),
        episode_number: String(episode.episode),
      }),
      languages: CODES[language],
      subs_per_page: String(MAX_HITS),
      unpack: '1',
      client: 'custom_integration',
    });
    const answer = await this.send(`${API}/subtitles?${query.toString()}`, signal);
    const content = answer.status === 404 ? null : jsonOf(answer);
    if (!content) throw new SubtitleFailure('unavailable');
    if (content['status'] !== true) {
      // Having nothing is also told as an error.
      if (/find|found/i.test(text(content['error']) || text(content['message']))) return [];
      throw new SubtitleFailure('unavailable');
    }
    if (isNearYear) {
      const found = number(records(content['results'])[0]?.['year']);
      if (found === null || year === null || Math.abs(found - year) > NEAR_YEARS) return [];
    }
    const known = new Set<string>();
    return records(content['subtitles'])
      .map((raw) => readHit(raw, language, wanted))
      .filter((hit): hit is Hit => {
        // The key has no business here, wherever the provider puts it.
        if (!hit || known.has(hit.id) || (hit.id + hit.release).includes(this.key)) return false;
        known.add(hit.id);
        return true;
      })
      .sort((a, b) => Number(a.automatic) - Number(b.automatic));
  }

  async search(wanted: Wanted, language: SubtitleLanguage, signal: AbortSignal): Promise<Hit[]> {
    const { title, year, episode, tmdb } = wanted;
    if (/^\d+$/.test(tmdb) && Number(tmdb) > 0) {
      const hits = await this.find({ tmdb_id: String(Number(tmdb)) }, wanted, language, signal);
      // Some panels have the number of another title.
      if (hits.length > 0) return hits;
    }
    if (title === '') return [];
    const named = { film_name: title };
    // Of a series, it would be the year of the episode.
    if (year === null || episode) return this.find(named, wanted, language, signal);
    const hits = await this.find({ ...named, year: String(year) }, wanted, language, signal);
    if (hits.length > 0) return hits;
    return this.find(named, wanted, language, signal, true);
  }

  async download(hit: Hit, { episode }: Pick<Wanted, 'episode'>): Promise<string> {
    const place = placeOf(hit.id);
    if (place === null) throw new SubtitleFailure('format');
    const { status, body } = await this.send(FILES + place);
    if (status !== 200) throw new SubtitleFailure('unavailable');
    return readFile(body, episode);
  }
}
