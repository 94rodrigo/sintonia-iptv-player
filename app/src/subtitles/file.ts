import { Unzip, UnzipInflate, unzipSync } from 'fflate';
import { SubtitleFailure } from './provider';

/** A film has around 100 KB of words. */
export const MAX_FILE = 2 * 1024 * 1024;

/** Old files come in Windows-1252 without saying so. */
export function decodeText(bytes: Uint8Array): string {
  const [first, second, third] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const isMarked = first === 0xef && second === 0xbb && third === 0xbf;
  try {
    return new TextDecoder('utf-8', { fatal: !isMarked }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export interface EpisodeNumber {
  season: number;
  episode: number;
}

/** Whether the name of a file says that it is of this episode. */
export function isOfEpisode(name: string, { season, episode }: EpisodeNumber): boolean {
  const pair = /s(?:eason)?[ ._-]*(\d+)[ ._-]*e(?:p(?:isode)?)?[ ._-]*(\d+)/i.exec(name);
  const [, foundSeason, foundEpisode] = pair ?? /(?:^|\D)(\d{1,2})x(\d+)(?!\d)/i.exec(name) ?? [];
  return Number(foundSeason) === season && Number(foundEpisode) === episode;
}

const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b;

/** A little at a time, since a few bytes may open into a lot. */
const PIECE = 16 * 1024;
const MAX_NAME = 255;

/** Opens one file of the package. What the package says about its size may be false. */
function openOne(bytes: Uint8Array, wanted: string): Uint8Array | null {
  const pieces: Uint8Array[] = [];
  let size = 0;
  let isFound = false;
  let isDone = false;
  const unzip = new Unzip((file) => {
    if (isFound || file.name !== wanted) return;
    isFound = true;
    file.ondata = (error, piece, isLast) => {
      if (error) throw error;
      pieces.push(piece);
      size += piece.length;
      isDone = isLast;
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let at = 0; at < bytes.length && !isDone && size <= MAX_FILE; at += PIECE) {
    unzip.push(bytes.subarray(at, at + PIECE), at + PIECE >= bytes.length);
  }
  if (!isDone || size > MAX_FILE) return null;
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  return whole;
}

/** The one file that is wanted, out of a package that may have a whole season. */
function unpack(bytes: Uint8Array, wanted: EpisodeNumber | null): Uint8Array {
  const found: { name: string; size: number }[] = [];
  try {
    // First only looks at the names, without opening anything.
    unzipSync(bytes, {
      filter: ({ name, originalSize: size }) => {
        if (name.length > MAX_NAME || size > MAX_FILE) return false;
        // macOS leaves copies in the packages.
        const isCopy = /(^|\/)(__MACOSX\/|\._)/.test(name);
        if (/\.(srt|vtt)$/i.test(name) && !isCopy) found.push({ name, size });
        return false;
      },
    });
    const own = wanted
      ? found.filter(({ name }) => isOfEpisode(name.split('/').pop() ?? '', wanted))
      : found;
    // Alone, it may have a name that says nothing.
    const candidates = own.length > 0 ? own : found.length === 1 ? found : [];
    const [largest] = candidates.sort((a, b) => b.size - a.size);
    const file = largest && openOne(bytes, largest.name);
    if (file) return file;
  } catch {
    // Broken, or packed in a way that the library does not know.
  }
  throw new SubtitleFailure('format');
}

/** The text of a subtitle, packed or not. */
export function readFile(bytes: Uint8Array, wanted: EpisodeNumber | null): string {
  const file = isZip(bytes) ? unpack(bytes, wanted) : bytes;
  if (file.length > MAX_FILE) throw new SubtitleFailure('format');
  return decodeText(file);
}
