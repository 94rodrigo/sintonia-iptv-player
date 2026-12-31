import { readFile } from './file';
import {
  SubtitleFailure,
  type Hit,
  type SubtitleLanguage,
  type SubtitleProvider,
  type Wanted,
} from './provider';
import { nextMidnight, validQuota, type Quota } from './quota';
import { ask, isRecord, jsonOf, pause, type Answer, type Json, type Question } from './request';

/** What is known of the user there. Has a password: it never leaves the storage of the app. */
export interface Session {
  username: string;
  /** Empty without an account, or when the provider refused it. */
  password: string;
  token: string;
  tokenUntil: number;
  /** The one that the provider chose for this account. */
  host: string;
  /** The provider refused this account, and must not be asked again with it. */
  isRejected: boolean;
  quota: Quota | null;
}

const HOST = 'api.opensubtitles.com';
/** The token goes with every request, so it goes nowhere else. */
const HOSTS: readonly unknown[] = [HOST, 'vip-api.opensubtitles.com'];

export const NO_SESSION: Session = {
  username: '',
  password: '',
  token: '',
  tokenUntil: 0,
  host: HOST,
  isRejected: false,
  quota: null,
};

const CODES: Record<SubtitleLanguage, string> = { 'pt-BR': 'pt-br', en: 'en' };
const TOKEN_MS = 23 * 60 * 60 * 1000;
/** Asked for by the provider, for its own failures. */
const AGAIN_MS = 1000;
/** Its limit is one a second. */
const LOGIN_EVERY_MS = 1000;
/** Lists often have the year of another country. */
const NEAR_YEARS = 1;
const MAX_HITS = 30;
const MAX_NAME = 200;

const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** In the only shape that the provider answers without a redirect. */
function searchQuery(parameters: Record<string, string>): string {
  const query = new URLSearchParams(
    Object.entries(parameters).map(([name, value]) => [name, value.toLowerCase()]),
  );
  query.sort();
  return query.toString();
}

const isOpen = ({ token, tokenUntil }: Session): boolean => token !== '' && tokenUntil > Date.now();

/** Whether it is of the film that was asked for, and not of another with the same name. */
function isOfYear(raw: unknown, year: number | null): boolean {
  const attributes = isRecord(raw) ? raw['attributes'] : null;
  const feature = isRecord(attributes) ? attributes['feature_details'] : null;
  const found = isRecord(feature) ? number(feature['year']) : null;
  return found !== null && year !== null && Math.abs(found - year) <= NEAR_YEARS;
}

/** Null when it is of no use here. */
function readHit(raw: unknown, language: SubtitleLanguage, { episode }: Wanted): Hit | null {
  const attributes = isRecord(raw) ? raw['attributes'] : null;
  if (!isRecord(attributes)) return null;
  const { files, feature_details: feature } = attributes;
  // One in several parts was made for a film in several files.
  const [file] = Array.isArray(files) && files.length === 1 ? (files as unknown[]) : [];
  const id = isRecord(file) ? number(file['file_id']) : null;
  if (id === null || !isRecord(file)) return null;
  // Only has the words that the film does not translate by itself.
  if (attributes['foreign_parts_only'] === true) return null;
  if (text(attributes['language']).toLowerCase() !== CODES[language]) return null;
  if (episode && isRecord(feature)) {
    const season = number(feature['season_number']);
    const place = number(feature['episode_number']);
    if ((season ?? episode.season) !== episode.season) return null;
    if ((place ?? episode.episode) !== episode.episode) return null;
  }
  const release = text(attributes['release']) || text(file['file_name']);
  return {
    provider: 'opensubtitles',
    id: String(id),
    language,
    release: release.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME),
    downloads: number(attributes['download_count']),
    forDeaf: attributes['hearing_impaired'] === true,
    automatic: attributes['ai_translated'] === true || attributes['machine_translated'] === true,
    exact: attributes['moviehash_match'] === true,
  };
}

const byWorth = (a: Hit, b: Hit): number =>
  Number(b.exact) - Number(a.exact) ||
  Number(a.automatic) - Number(b.automatic) ||
  (b.downloads ?? 0) - (a.downloads ?? 0);

interface Options {
  /** Of the app, and not of the user. */
  key: string;
  version: string;
  session: Session;
  /** Whatever changes here must still be there after the TV ends the app. */
  save: (session: Session) => Promise<void>;
  /** Milliseconds before another try. */
  pause?: number;
}

/** https://opensubtitles.stoplight.io/docs/opensubtitles-api */
export class OpenSubtitles implements SubtitleProvider {
  readonly id = 'opensubtitles';
  /** The provider does not accept the key of the app: asking again is no use. */
  isRefused = false;
  private session: Session;
  private readonly pause: number;
  private enteredAt = -Infinity;
  /** The last username and password that the provider did not accept. */
  private wrong: string | null = null;

  constructor(private readonly options: Options) {
    this.session = options.session;
    this.pause = options.pause ?? AGAIN_MS;
  }

  private get hasEntered(): boolean {
    return isOpen(this.session);
  }

  get quota(): Quota | null {
    return validQuota(this.session.quota, Date.now());
  }

  get account(): { username: string; isRejected: boolean } | null {
    const { username, isRejected } = this.session;
    return username === '' ? null : { username, isRejected };
  }

  private update(part: Partial<Session>): void {
    this.session = { ...this.session, ...part };
    // What was not saved still works until the app ends.
    this.options.save(this.session).catch(() => undefined);
  }

  private async send(
    path: string,
    question: Question = {},
    again = true,
    session = this.session,
  ): Promise<Answer> {
    if (this.isRefused) throw new SubtitleFailure('refused');
    const { key, version } = this.options;
    // That server only takes who has a session.
    const hasEntered = isOpen(session);
    const host = hasEntered ? session.host : HOST;
    const answer = await ask(`https://${host}/api/v1${path}`, {
      ...question,
      headers: {
        Accept: '*/*',
        'Api-Key': key,
        'X-User-Agent': `Sintonia v${version}`,
        ...(hasEntered && { Authorization: `Bearer ${session.token}` }),
      },
    });
    const { status } = answer;
    if (status === 403) {
      // The page of something on the way says nothing about the key.
      if (!jsonOf(answer)) throw new SubtitleFailure('unavailable');
      this.isRefused = true;
      throw new SubtitleFailure('refused');
    }
    if (status === 429 || (status >= 500 && !this.isTokenProblem(answer))) {
      if (!again) throw new SubtitleFailure(status === 429 ? 'busy' : 'unavailable');
      await pause(this.pause, question.signal);
      return this.send(path, question, false, session);
    }
    return answer;
  }

  /** Comes with several statuses, and once even as a failure of the server. */
  private isTokenProblem(answer: Answer): boolean {
    if (!this.hasEntered || answer.status < 400) return false;
    return answer.status === 401 || /invalid token/i.test(text(jsonOf(answer)?.['message']));
  }

  /** Enters with the account of the user, when there is one. */
  private async enter(signal?: AbortSignal): Promise<void> {
    const { username, password, isRejected } = this.session;
    if (username === '' || isRejected || this.hasEntered) return;
    const pair = JSON.stringify([username, password]);
    if (pair === this.wrong) throw new SubtitleFailure('credentials');
    const wait = this.enteredAt + LOGIN_EVERY_MS - Date.now();
    if (wait > 0) await pause(wait, signal);
    this.enteredAt = Date.now();
    const answer = await this.send('/login', {
      method: 'POST',
      content: { username, password },
      signal,
    });
    if (answer.status === 401 || answer.status === 400) {
      this.wrong = pair;
      this.update({ isRejected: true, password: '', quota: null });
      throw new SubtitleFailure('credentials');
    }
    const { token: given, base_url: host } = jsonOf(answer) ?? {};
    if (answer.status !== 200 || text(given) === '') throw new SubtitleFailure('unavailable');
    this.update({
      token: text(given),
      tokenUntil: Date.now() + TOKEN_MS,
      host: HOSTS.includes(host) ? text(host) : HOST,
    });
  }

  /** The same, once more if the provider ended the session before its time. */
  private async sendAsUser(path: string, question: Question): Promise<Answer> {
    await this.enter(question.signal);
    const answer = await this.send(path, question);
    if (!this.isTokenProblem(answer)) return answer;
    this.update({ token: '', tokenUntil: 0 });
    await this.enter(question.signal);
    return this.send(path, question);
  }

  /** Throws `credentials` when the provider does not know the account, and keeps nothing. */
  async signIn(username: string, password: string, signal?: AbortSignal): Promise<void> {
    const before = this.session;
    this.session = { ...NO_SESSION, username, password };
    try {
      await this.enter(signal);
    } catch (error) {
      this.update(before);
      throw error;
    }
    // Only to show it. It also comes with every file.
    const answer = await this.send('/infos/user', { signal }).catch(() => null);
    const data = answer && jsonOf(answer)?.['data'];
    const left = isRecord(data) ? number(data['remaining_downloads']) : null;
    if (left !== null) {
      this.update({ quota: { left: Math.max(0, left), resetsAt: nextMidnight(Date.now()) } });
    }
  }

  /** Throws `storage` when the account is still on the TV. */
  async signOut(): Promise<void> {
    const before = this.session;
    // First here: the TV may be turned off while the provider answers.
    this.session = NO_SESSION;
    try {
      await this.options.save(NO_SESSION);
    } catch {
      this.session = before;
      throw new SubtitleFailure('storage');
    }
    if (!isOpen(before)) return;
    this.send('/logout', { method: 'DELETE' }, false, before).catch(() => undefined);
  }

  private async find(
    parameters: Record<string, string>,
    wanted: Wanted,
    language: SubtitleLanguage,
    signal: AbortSignal,
    isNearYear = false,
  ): Promise<Hit[]> {
    const query = searchQuery({ ...parameters, languages: CODES[language] });
    let answer = await this.send(`/subtitles?${query}`, { signal });
    if (this.isTokenProblem(answer)) {
      // Searching needs no account.
      this.update({ token: '', tokenUntil: 0 });
      answer = await this.send(`/subtitles?${query}`, { signal });
    }
    const data = jsonOf(answer)?.['data'];
    if (answer.status !== 200 || !Array.isArray(data)) throw new SubtitleFailure('unavailable');
    const known = new Set<string>();
    return data
      .filter((raw: unknown) => !isNearYear || isOfYear(raw, wanted.year))
      .map((raw: unknown) => readHit(raw, language, wanted))
      .filter((hit): hit is Hit => {
        if (!hit || known.has(hit.id)) return false;
        known.add(hit.id);
        return true;
      })
      .sort(byWorth)
      .slice(0, MAX_HITS);
  }

  async search(wanted: Wanted, language: SubtitleLanguage, signal: AbortSignal): Promise<Hit[]> {
    const { title, year, episode, hash } = wanted;
    // Zeros at the start would only bring a redirect.
    const tmdb = /^\d+$/.test(wanted.tmdb) ? wanted.tmdb.replace(/^0+/, '') : '';
    const kind: Record<string, string> = {
      ...(episode && {
        season_number: String(episode.season),
        episode_number: String(episode.episode),
      }),
      ...(hash !== null && { moviehash: hash }),
    };
    if (tmdb !== '') {
      const name = episode ? 'parent_tmdb_id' : 'tmdb_id';
      const hits = await this.find({ ...kind, [name]: tmdb }, wanted, language, signal);
      // Some panels have the number of another title.
      if (hits.length > 0) return hits;
    }
    if (title === '') return [];
    const named = {
      ...kind,
      query: title,
      type: episode ? 'episode' : 'movie',
    };
    // Of a series, it would be the year of the episode.
    if (year === null || episode) return this.find(named, wanted, language, signal);
    const hits = await this.find({ ...named, year: String(year) }, wanted, language, signal);
    if (hits.length > 0) return hits;
    return this.find(named, wanted, language, signal, true);
  }

  private noteQuota(answer: Json): void {
    const left = number(answer['remaining']);
    if (left === null) return;
    const now = Date.now();
    const at = Date.parse(text(answer['reset_time_utc']));
    const resetsAt = Number.isFinite(at) && at > now ? at : nextMidnight(now);
    this.update({ quota: { left: Math.max(0, left), resetsAt } });
  }

  async download(hit: Hit, { episode }: Pick<Wanted, 'episode'>): Promise<string> {
    if (this.quota?.left === 0) throw new SubtitleFailure('quota');
    const answer = await this.sendAsUser('/download', {
      method: 'POST',
      content: { file_id: Number(hit.id) },
    });
    const content = jsonOf(answer) ?? {};
    this.noteQuota(content);
    if (answer.status !== 200) {
      const isOver = answer.status === 406 && number(content['remaining']) !== null;
      throw new SubtitleFailure(isOver ? 'quota' : 'unavailable');
    }
    const link = text(content['link']);
    if (!link.startsWith('https://')) throw new SubtitleFailure('format');
    return readFile(await this.fetchFile(link), episode);
  }

  /** It already counted in the quota, so one failure of the network is not the end. */
  private async fetchFile(link: string): Promise<Uint8Array> {
    for (let left = 2; ; left -= 1) {
      try {
        // Another server, which has nothing to do with the key or the account.
        const { status, body } = await ask(link, { mayRedirect: true });
        if (status === 200) return body;
        throw new SubtitleFailure('unavailable');
      } catch (error) {
        if (left === 0) throw error;
        await pause(this.pause);
      }
    }
  }
}
