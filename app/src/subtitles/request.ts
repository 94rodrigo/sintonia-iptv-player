import { SubtitleFailure } from './provider';

export interface Answer {
  status: number;
  body: Uint8Array;
}

export interface Question {
  method?: 'GET' | 'POST' | 'DELETE';
  headers?: Record<string, string>;
  /** Sent as JSON. */
  content?: object;
  /**
   * Only without headers that have a key or an account: they would go there too.
   * What is in the address only goes if the provider puts it in the new one.
   */
  mayRedirect?: boolean;
  signal?: AbortSignal | undefined;
}

/** The user is looking at the panel. */
const LIMIT_MS = 20_000;
/** Packed seasons included. */
const MAX_ANSWER = 8 * 1024 * 1024;

async function readAll(response: Response): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_ANSWER) throw new SubtitleFailure('format');
    pieces.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    body.set(piece, at);
    at += piece.length;
  }
  return body;
}

/** Asks a provider. Any status is an answer: what it means is up to the provider. */
export async function ask(address: string, question: Question = {}): Promise<Answer> {
  const { method = 'GET', headers = {}, content, mayRedirect = false, signal } = question;
  if (signal?.aborted) throw new SubtitleFailure('cancelled');
  const controller = new AbortController();
  let isLate = false;
  const timer = setTimeout(() => {
    isLate = true;
    controller.abort();
  }, LIMIT_MS);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  try {
    const response = await fetch(address, {
      method,
      headers: { ...headers, ...(content && { 'Content-Type': 'application/json' }) },
      ...(content && { body: JSON.stringify(content) }),
      redirect: mayRedirect ? 'follow' : 'error',
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    return { status: response.status, body: await readAll(response) };
  } catch (error) {
    if (signal?.aborted) throw new SubtitleFailure('cancelled');
    if (isLate) throw new SubtitleFailure('timeout');
    if (error instanceof SubtitleFailure) throw error;
    // The original error may name the address, so it goes no further.
    throw new SubtitleFailure(navigator.onLine === false ? 'offline' : 'unavailable');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
}

/** Waits, unless the user gives up. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new SubtitleFailure('cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop);
  });
}

export type Json = Record<string, unknown>;

export const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Null when it is not JSON, as in the page of a proxy on the way. */
export function jsonOf({ body }: Answer): Json | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(body));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}
