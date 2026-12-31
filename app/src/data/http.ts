import { Gunzip, gzipSync } from 'fflate';
import { isInsecure, parseAddress } from '../domain/address';
import { Failure } from '../domain/failure';

const CONNECT_MS = 20_000;
/** Large lists take minutes, so only silence counts as a failure. */
const SILENCE_MS = 30_000;

export interface RequestOptions {
  signal?: AbortSignal | undefined;
  /** Address of the local proxy, for the lists with their own User-Agent. */
  proxy?: string | null;
  /** The proxy must not follow this address into the home. */
  isForeign?: boolean;
  onBytes?: (bytes: number) => void;
  /** Milliseconds spent waiting for the network. */
  onWait?: (ms: number) => void;
  /** Most bytes that the whole text may have, once unpacked. */
  limit?: number;
  /**
   * An `https` address led to an `http` one, where the account travels in the
   * open.
   */
  onInsecure?: () => void;
  /** Milliseconds of silence that are not a failure yet. */
  patience?: number;
  /** The same, until the server begins to answer. */
  connect?: number;
  /** Between two pieces of a text, for who must not take the whole processor. */
  rest?: (() => Promise<void>) | undefined;
  /** Where the redirects ended. */
  onAnswer?: (address: string) => void;
}

/** `fetch` refuses an address with an account in front of the server. */
function split(address: string): { url: string; headers: Record<string, string> } {
  const url = new URL(address);
  if (!url.username) return { url: address, headers: {} };
  const decode = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  const account = new TextEncoder().encode(`${decode(url.username)}:${decode(url.password)}`);
  url.username = '';
  url.password = '';
  const headers = { Authorization: `Basic ${btoa(String.fromCharCode(...account))}` };
  return { url: url.href, headers };
}

function failureOf(status: number): Failure {
  if (status === 401 || status === 403) return new Failure('credentials', status);
  return new Failure('unavailable', status);
}

const unreachable = () => new Failure(navigator.onLine === false ? 'offline' : 'unavailable');

/** Bytes as they arrive. Leaving the loop early also closes the connection. */
export async function* readBytes(
  address: string,
  options: RequestOptions = {},
): AsyncGenerator<Uint8Array> {
  const {
    signal,
    proxy = null,
    isForeign = false,
    onBytes,
    onWait,
    onInsecure,
    onAnswer,
  } = options;
  const { patience = SILENCE_MS, connect = CONNECT_MS } = options;
  if (!parseAddress(address)) throw new Failure('format');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let silent = false;
  const wait = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      silent = true;
      controller.abort();
    }, ms);
  };
  const cancel = () => controller.abort();
  const orElse = (failure: () => Failure) => () => {
    if (signal?.aborted) throw new Failure('cancelled');
    throw silent ? new Failure('timeout') : failure();
  };
  if (signal?.aborted) throw new Failure('cancelled');
  signal?.addEventListener('abort', cancel);
  try {
    wait(connect);
    let asked = performance.now();
    // The proxy reads the account from the address by itself.
    const { url, headers } = proxy
      ? { url: `${proxy}data/${isForeign ? '0/' : ''}${encodeURIComponent(address)}`, headers: {} }
      : split(address);
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    }).catch(orElse(unreachable));
    const isDowngraded = proxy
      ? response.headers.get('x-insecure') !== null
      : !isInsecure(url) && isInsecure(response.url);
    if (isDowngraded) onInsecure?.();
    onAnswer?.(response.url);
    if (!response.ok) throw failureOf(response.status);
    if (!response.body) return;
    const reader = response.body.getReader();
    for (;;) {
      wait(patience);
      asked = asked || performance.now();
      const { done, value } = await reader.read().catch(orElse(() => new Failure('interrupted')));
      onWait?.(performance.now() - asked);
      asked = 0;
      if (done) return;
      clearTimeout(timer);
      onBytes?.(value.length);
      yield value;
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
}

/** A packed file may grow a thousand times, so it is unpacked little by little. */
const PACKED_SLICE = 4096;

const EMPTY_FILE = gzipSync(new Uint8Array(0));

/**
 * Whether the file came to its end. The library does not say it, but another
 * file only begins where the previous one ended.
 */
function hasEnded(gunzip: Gunzip): boolean {
  let ended = false;
  gunzip.onmember = () => {
    ended = true;
  };
  try {
    gunzip.push(EMPTY_FILE);
  } catch {
    return false;
  }
  return ended;
}

/** Unpacks `.gz` files, which servers often send without saying so. */
async function* unpacked(chunks: AsyncGenerator<Uint8Array>): AsyncGenerator<Uint8Array> {
  let gunzip: Gunzip | null = null;
  let ready: Uint8Array[] = [];
  let first = true;
  for await (const chunk of chunks) {
    if (first && chunk[0] === 0x1f && (chunk.length === 1 || chunk[1] === 0x8b)) {
      gunzip = new Gunzip((data) => ready.push(data));
    }
    first = false;
    if (!gunzip) {
      yield chunk;
      continue;
    }
    for (let from = 0; from < chunk.length; from += PACKED_SLICE) {
      try {
        gunzip.push(chunk.subarray(from, from + PACKED_SLICE));
      } catch {
        throw new Failure('format');
      }
      const pieces = ready;
      ready = [];
      yield* pieces;
    }
  }
  if (gunzip && !hasEnded(gunzip)) throw new Failure('interrupted');
}

const HIGH = 0x80;
const isTail = (byte: number | undefined) => byte !== undefined && byte >> 6 === 2;

/** Bytes that a letter starting with this one has in UTF-8, or 0 if none does. */
function sizeOf(byte: number): number {
  if (byte >= 0xc2 && byte <= 0xdf) return 2;
  if (byte >= 0xe0 && byte <= 0xef) return 3;
  return byte >= 0xf0 && byte <= 0xf4 ? 4 : 0;
}

/**
 * UTF-8 when most of the letters are valid in it: providers cut names in the
 * middle of a letter, and one of those must not spoil the others. Empty when
 * there is no whole letter to tell.
 */
function guess(bytes: Uint8Array): string {
  let valid = 0;
  let broken = 0;
  let index = 0;
  while (index < bytes.length) {
    const byte = bytes[index] ?? 0;
    if (byte < HIGH) {
      index += 1;
      continue;
    }
    const size = sizeOf(byte);
    let length = 1;
    while (length < size && isTail(bytes[index + length])) length += 1;
    if (size > 0 && length === size) valid += 1;
    else if (size > 0 && index + length === bytes.length) break;
    else broken += 1;
    index += length;
  }
  if (valid === 0 && broken === 0) return '';
  return valid >= broken ? 'utf-8' : 'windows-1252';
}

const HEADER = 100;

/** The character set that an XML file says to have, or empty. */
function declared(bytes: Uint8Array): string {
  const start = String.fromCharCode(...bytes.subarray(0, HEADER));
  const name = /^<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(start)?.[1];
  try {
    return name ? new TextDecoder(name).encoding : '';
  } catch {
    // An unknown name. The bytes themselves decide.
    return '';
  }
}

function joined(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const all = new Uint8Array(a.length + b.length);
  all.set(a);
  all.set(b, a.length);
  return all;
}

/**
 * Text of any size, in pieces. Old lists come in Windows-1252 without saying
 * so: the first letters above ASCII show which one it is.
 */
export async function* readText(
  address: string,
  options: RequestOptions = {},
): AsyncGenerator<string> {
  let left = options.limit ?? Infinity;
  let decoder: TextDecoder | null = null;
  let isStart = true;
  /** What does not show the character set yet. */
  let held: Uint8Array = new Uint8Array(0);
  for await (const bytes of unpacked(readBytes(address, options))) {
    await options.rest?.();
    left -= bytes.length;
    if (left < 0) throw new Failure('too-large');
    if (decoder) {
      yield decoder.decode(bytes, { stream: true });
      continue;
    }
    held = joined(held, bytes);
    // `<?xml ... ?>` may come in several pieces.
    if (isStart && held[0] === 60 && held.length < HEADER && !held.includes(62)) continue;
    const charset: string = (isStart && declared(held)) || guess(held);
    isStart = false;
    if (charset) {
      decoder = new TextDecoder(charset);
      yield decoder.decode(held, { stream: true });
      continue;
    }
    // Up to here it is all ASCII, the same in both.
    const high = held.findIndex((byte) => byte >= HIGH);
    const plain = high < 0 ? held.length : high;
    yield new TextDecoder().decode(held.subarray(0, plain));
    held = held.slice(plain);
  }
  // Chromium 68 refuses decode(undefined).
  if (decoder) yield decoder.decode();
  else if (held.length > 0) yield new TextDecoder('windows-1252').decode(held);
}

const MAX_JSON = 16 * 1024 * 1024;

/** A small answer, read as a whole. */
export async function readJson(address: string, options: RequestOptions = {}): Promise<unknown> {
  let text = '';
  for await (const piece of readText(address, { limit: MAX_JSON, ...options })) text += piece;
  try {
    return JSON.parse(text);
  } catch {
    throw new Failure('format');
  }
}
