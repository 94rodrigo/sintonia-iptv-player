import { isLocal, parseAddress } from '../domain/address';
import { toFailure } from '../domain/failure';
import { readBytes } from './http';

/** What a server sends in the place of a stream. */
export type Probe =
  | 'video'
  /** It answered, without a video. */
  | 'nothing'
  /** It did not let this account in. */
  | 'refused'
  /** It did not answer. */
  | 'silent';

const LOOPBACK = /^127\.0\.0\.1$/;
/** The mark that some text files begin with, as bytes. */
const BOM = '\u00ef\u00bb\u00bf';
const PLAYLIST_STARTS = ['#EXT', `${BOM}#EXT`];
const PATIENCE_MS = 8000;
const MAX_PLAYLIST = 256 * 1024;
/** A list of qualities, one of them, and a piece of video. */
const MAX_DEPTH = 3;
/** The local proxy says this when the server is out of reach. */
const BAD_GATEWAY = 502;

/** The next address to follow in an HLS playlist, or null when it has none. */
export function nextIn(playlist: string, base: string): string | null {
  const addresses = playlist
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  // The first quality, or the newest piece: the oldest one may be gone.
  const isMaster = playlist.includes('#EXT-X-STREAM-INF');
  const chosen = isMaster ? addresses[0] : addresses[addresses.length - 1];
  if (chosen === undefined) return null;
  try {
    const next = new URL(chosen, base).href;
    // The proxy says where a playlist may go, and all its addresses lead to it.
    if (LOOPBACK.test(new URL(base).hostname)) {
      return new URL(next).origin === new URL(base).origin ? next : null;
    }
    // Without the proxy, nobody else keeps a list of the internet out of the home.
    return isLocal(next) && !isLocal(base) ? null : next;
  } catch {
    return null;
  }
}

const startsWithText = (bytes: Uint8Array, text: string): boolean =>
  [...text].every((letter, index) => bytes[index] === letter.charCodeAt(0));

/** An error page or a message, and not a video. */
const isText = (bytes: Uint8Array): boolean =>
  ['<', '{', '[', '#', BOM, '\n', '\r'].some((start) => startsWithText(bytes, start));

/**
 * Asks for a stream as the player does, to tell what went wrong with it. Goes
 * down to the first piece of video and leaves.
 */
export async function probe(address: string, signal: AbortSignal, depth = 0): Promise<Probe> {
  if (!parseAddress(address)) return 'nothing';
  let base = address;
  let text: string | null = null;
  try {
    const options = {
      signal,
      connect: PATIENCE_MS,
      patience: PATIENCE_MS,
      onAnswer: (found: string) => {
        base = found || address;
      },
    };
    const decoder = new TextDecoder();
    for await (const bytes of readBytes(address, options)) {
      if (bytes.length === 0) continue;
      if (text === null) {
        // The same as in the proxy: what it does not recognize, this does not follow.
        const isPlaylist = PLAYLIST_STARTS.some((start) => startsWithText(bytes, start));
        if (!isPlaylist) return isText(bytes) ? 'nothing' : 'video';
        text = '';
      }
      text += decoder.decode(bytes, { stream: true });
      if (text.length > MAX_PLAYLIST) return 'nothing';
    }
  } catch (error) {
    const { code, status } = toFailure(error);
    if (code === 'credentials') return 'refused';
    return status === null || status === BAD_GATEWAY ? 'silent' : 'nothing';
  }
  const next = text === null || depth + 1 >= MAX_DEPTH ? null : nextIn(text, base);
  return next === null ? 'nothing' : probe(next, signal, depth + 1);
}
