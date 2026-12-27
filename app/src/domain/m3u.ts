import { MAX_ADDRESS, MAX_NAME } from './blocks';
import { shelfOf, type CatalogBuilder } from './catalog';
import { hash } from './hash';
import { isSecretName } from './secrets';

export interface M3uEntry {
  name: string;
  url: string;
  logo: string;
  guide: string;
  group: string;
}

/** The text is not a list: a web page, a video or a single HLS stream. */
export class NotAList extends Error {
  override name = 'NotAList';
}

const MAX_LINE = 1024 * 1024;
const MAX_KEY = 40;
/** Tags that only the playlist of one stream has. */
const STREAM_TAG = /^#EXT-X-(TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE)/;

const isKeyLetter = (letter: string | undefined) => letter !== undefined && /[\w-]/.test(letter);

/**
 * `tvg-id="a"` and also `tvg-id=a`, which some lists use. Walks the line only
 * once, whatever is in it.
 */
function attributes(line: string, from: number): { values: Map<string, string>; end: number } {
  const values = new Map<string, string>();
  const keep = (key: string, value: string) => {
    if (!values.has(key.toLowerCase())) values.set(key.toLowerCase(), value);
  };
  let end = from;
  for (;;) {
    const equals = line.indexOf('="', end);
    if (equals < 0) break;
    const close = line.indexOf('"', equals + 2);
    if (close < 0) break;
    let start = equals;
    while (start > end && equals - start < MAX_KEY && isKeyLetter(line[start - 1])) start -= 1;
    keep(line.slice(start, equals), line.slice(equals + 2, close));
    end = close + 1;
  }
  const comma = line.indexOf(',', end);
  const rest = line.slice(end, comma < 0 ? undefined : comma).slice(0, MAX_ADDRESS);
  for (const piece of rest.split(/\s+/)) {
    const equals = piece.indexOf('=');
    if (equals > 0) keep(piece.slice(0, equals), piece.slice(equals + 1));
  }
  return { values, end };
}

/** One line of text, without the excess that would weigh on every screen. */
const short = (text: string | undefined): string =>
  (text ?? '')
    .slice(0, 2 * MAX_NAME)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME);

const isWebAddress = (text: string) => /^https?:\/\/[^\s/]/i.test(text);

/**
 * Whether the text starts like a list. Null when it is still too short to
 * tell. Quick, for the screens that cannot wait for a whole list.
 */
export function startsLikeList(text: string): boolean | null {
  const start = text
    .slice(0, 4096)
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (start.length < 10) return null;
  return /^#EXT(M3U|INF)/i.test(start) && !/#EXT-X-(TARGETDURATION|STREAM-INF)/.test(start);
}

/**
 * Reads a list in pieces of any size. A malformed entry is counted and
 * skipped, and the reading goes on.
 */
export class M3uReader {
  /** Address of the programme guide in the header, or empty. */
  guide = '';
  ignored = 0;
  private started = false;
  private found = false;
  private rest = '';
  private info: Omit<M3uEntry, 'url'> | null = null;
  private group = '';

  constructor(private readonly onEntry: (entry: M3uEntry) => void) {}

  push(text: string): void {
    const all = this.rest + text;
    let from = 0;
    for (;;) {
      const end = all.indexOf('\n', from);
      if (end < 0) break;
      this.line(all.slice(from, end));
      from = end + 1;
    }
    this.rest = all.slice(from);
    // Files with the old "\r" line break have no other.
    const old = this.rest.lastIndexOf('\r');
    if (old >= 0) {
      this.line(this.rest.slice(0, old));
      this.rest = this.rest.slice(old + 1);
    }
    // A video has no lines, and would grow here forever.
    if (this.rest.length > (this.started ? MAX_LINE : MAX_LINE / 16)) throw new NotAList();
  }

  end(): void {
    this.line(this.rest);
    this.rest = '';
    if (this.info) this.ignored += 1;
    this.info = null;
    if (!this.started) throw new NotAList();
  }

  private line(raw: string): void {
    if (raw.includes('\r') && raw.trim().includes('\r')) {
      raw.split('\r').forEach((line) => this.line(line));
      return;
    }
    const line = raw.replace(/^\uFEFF/, '').trim();
    if (line === '') return;
    if (!this.started) {
      if (!/^#EXT(M3U|INF)/i.test(line)) throw new NotAList();
      this.started = true;
    }
    if (line[0] !== '#') this.address(line);
    else if (/^#EXTINF:/i.test(line)) this.entry(line);
    else if (/^#EXTM3U/i.test(line)) this.header(line);
    else if (/^#EXTGRP:/i.test(line)) this.group = short(line.slice(8));
    // Among the entries of a list, it is only a line out of place.
    else if (!this.found && STREAM_TAG.test(line)) throw new NotAList();
  }

  private header(line: string): void {
    const { values } = attributes(line, 7);
    const guide = values.get('url-tvg') ?? values.get('x-tvg-url') ?? values.get('tvg-url') ?? '';
    // Some lists give several, separated by commas.
    const all = guide.slice(0, 4 * MAX_ADDRESS);
    // Lists put together from others have more than one header.
    this.guide ||=
      all
        .split(',')
        .map((address) => address.trim())
        .find((address) => isWebAddress(address) && address.length <= MAX_ADDRESS) ?? '';
  }

  private entry(line: string): void {
    if (this.info) this.ignored += 1;
    const { values, end } = attributes(line, 8);
    const comma = line.indexOf(',', end);
    const title = comma < 0 ? '' : short(line.slice(comma + 1));
    const logo = values.get('tvg-logo') ?? '';
    this.info = {
      name: title || short(values.get('tvg-name')),
      // Some lists carry the whole image here, which would fill the storage.
      logo: isWebAddress(logo) && logo.length <= MAX_ADDRESS ? logo : '',
      guide: short(values.get('tvg-id')),
      group: short(values.get('group-title')),
    };
  }

  private address(line: string): void {
    const { info, group } = this;
    this.info = null;
    this.group = '';
    // Kodi adds the headers to the address, after a bar.
    const url = line.split('|')[0]?.trim() ?? '';
    if (!info || info.name === '' || !isWebAddress(url) || url.length > MAX_ADDRESS) {
      this.ignored += 1;
      return;
    }
    this.found = true;
    this.onEntry({ ...info, group: info.group || group, url });
  }
}

const FILE = /\.(mp4|mkv|avi|mov|m4v|wmv|flv|mpe?g|webm|divx|3gp)$/i;
/** Also `S2024E05`, and `S01E01E02` for two in one file. */
const EPISODE = /\bS(\d{1,4})[\s._-]{0,3}E(\d{1,4})(?:[\s._-]{0,3}E\d{1,4})*\b/i;
/** `/live/user/password/1.ts`, or the same without the first folder. */
const ACCOUNT_PATH = /^(\/(?:live|movie|series|timeshift)|)\/([^/]+)\/([^/]+)\/([^/]+)$/i;

/**
 * Identifies an entry by its address without the account, so that favorites
 * survive a new password. Without `/live` or the like, the folders are taken
 * out only if they are the account of the list: they could be the only
 * difference between two channels.
 */
export function entryId(url: string, account: readonly string[] = []): string {
  const [, start = '', path = '', query = ''] = /^([^/]*\/\/[^/?#]*)([^?#]*)(.*)$/.exec(url) ?? [];
  // An account may also come before the server.
  const server = start.slice(start.lastIndexOf('@') + 1);
  const [, folder = '', user = '', password = '', file = ''] = ACCOUNT_PATH.exec(path) ?? [];
  const isAccount = [user, password].every((part) =>
    account.some((value) => value === part || encodeURIComponent(value) === part),
  );
  const place = file && (folder || isAccount) ? `${folder}/${file.split('.')[0]}` : path;
  const parameters = query
    .split(/[?&]/)
    .filter((parameter) => !isSecretName(parameter.split('=')[0] ?? ''));
  return hash([server, place, ...parameters].join('\n'));
}

const yearIn = (name: string): number | null => {
  const [, year] = /\((19\d\d|20\d\d)\)/.exec(name) ?? [];
  return year ? Number(year) : null;
};

/** Tells channels, films and episodes apart, since the list does not say it. */
export function m3uSorter(
  builder: CatalogBuilder,
  account: readonly string[] = [],
): (entry: M3uEntry) => void {
  /** How many entries had each identifier. */
  const copies = new Map<string, number>();
  const shows = new Set<string>();
  const unique = (url: string) => {
    const id = entryId(url, account);
    const copy = (copies.get(id) ?? 0) + 1;
    copies.set(id, copy);
    // The hash has no dash, so this is never the identifier of another entry.
    return copy === 1 ? id : `${id}-${copy}`;
  };
  let number = 0;
  return ({ name, url, logo, guide, group }) => {
    const id = unique(url);
    const path = url.replace(/[?#].*$/, '');
    const [, extension = ''] = FILE.exec(path) ?? [];
    const onDemand = extension !== '' || /^https?:\/\/[^/]+\/(movie|series)\//i.test(path);
    if (!onDemand) {
      number += 1;
      builder.add('channels', group, { id, name, logo, number, guide, url }, group);
      return;
    }
    const mark = EPISODE.exec(name);
    const show = mark ? name.slice(0, mark.index).replace(/[\s._-]+$/, '') : '';
    if (!mark || show === '') {
      const year = yearIn(name);
      builder.add('movies', group, { id, name, logo, rating: null, year, extension, url }, group);
      return;
    }
    const [found, season, episode] = mark;
    const title = name.slice(mark.index + found.length).replace(/^[\s._:-]+/, '');
    const series = hash(`${group}\n${show.toLowerCase()}`);
    if (!shows.has(series)) {
      shows.add(series);
      const item = { id: series, name: show, logo, rating: null, year: yearIn(show) };
      builder.add('series', group, item, group);
    }
    builder.add('episodes', shelfOf(series), {
      id,
      series,
      season: Number(season),
      episode: Number(episode),
      name: title,
      logo,
      url,
    });
  };
}
