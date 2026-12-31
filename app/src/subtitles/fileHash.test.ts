import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashFile, hashOf } from './fileHash';

const PART = 64 * 1024;
const signal = new AbortController().signal;

/** The same sum, in the slow and simple way. */
function expected(size: number, ...parts: Uint8Array[]): string {
  let sum = BigInt(size);
  for (const part of parts) {
    const view = new DataView(part.buffer);
    for (let at = 0; at < part.length; at += 8) sum += view.getBigUint64(at, true);
  }
  return BigInt.asUintN(64, sum).toString(16).padStart(16, '0');
}

const noise = (seed: number) =>
  Uint8Array.from({ length: PART }, (_, index) => (index * 7919 + seed * 104729) % 251);

afterEach(() => vi.unstubAllGlobals());

describe('hashOf', () => {
  it('adds in 64 bits', () => {
    const [first, last] = [noise(1), noise(2)];
    expect(hashOf(12_909_756_123, first, last)).toBe(expected(12_909_756_123, first, last));
    const full = new Uint8Array(PART).fill(255);
    expect(hashOf(5, full, full)).toBe(expected(5, full, full));
    const empty = new Uint8Array(PART);
    expect(hashOf(131_072, empty, empty)).toBe('0000000000020000');
  });
});

describe('hashFile', () => {
  const size = 1_000_000;
  const serve = (status: number, range = true) =>
    vi.fn((_: string, { headers }: { headers: { Range: string } }) => {
      const from = Number(/=(\d+)/.exec(headers.Range)?.[1]);
      const body = noise(from === 0 ? 1 : 2);
      const content = range ? { 'Content-Range': `bytes ${from}-${from + PART - 1}/${size}` } : {};
      return Promise.resolve(new Response(body, { status, headers: content as HeadersInit }));
    });

  it('reads only the two ends', async () => {
    const fetch = serve(206);
    vi.stubGlobal('fetch', fetch);
    expect(await hashFile('http://a.test/film', signal)).toBe(expected(size, noise(1), noise(2)));
    expect(fetch.mock.calls.map(([, { headers }]) => headers.Range)).toEqual([
      'bytes=0-65535',
      'bytes=934464-999999',
    ]);
  });

  it('lets go of a server that sends the whole film as a piece', async () => {
    let sent = 0;
    const film = () =>
      new ReadableStream({
        pull(controller) {
          sent += 1;
          controller.enqueue(new Uint8Array(16 * 1024));
        },
      });
    const answer = (range: string) => () =>
      Promise.resolve(
        new Response(film(), {
          status: 206,
          headers: { 'Content-Range': `bytes ${range}/${size}` },
        }),
      );
    vi.stubGlobal('fetch', answer(`0-${size - 1}`));
    expect(await hashFile('http://a.test/film', signal)).toBeNull();
    expect(sent).toBeLessThan(3);
    vi.stubGlobal('fetch', answer(`0-${PART - 1}`));
    expect(await hashFile('http://a.test/film', signal)).toBeNull();
    expect(sent).toBeLessThan(12);
  });

  it('gives up when the server does not send pieces', async () => {
    vi.stubGlobal('fetch', serve(200));
    expect(await hashFile('http://a.test/film', signal)).toBeNull();
    vi.stubGlobal('fetch', serve(206, false));
    expect(await hashFile('http://a.test/film', signal)).toBeNull();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError()));
    expect(await hashFile('http://a.test/film', signal)).toBeNull();
  });
});
