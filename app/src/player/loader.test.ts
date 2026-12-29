import mpegts from 'mpegts.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StreamLoader } from './loader';
import './media';

const { LoaderStatus } = mpegts;
const ADDRESS = 'http://tv.example.com/live/demo/secret/1.ts';

let loader: StreamLoader;
let events: unknown[];
let signal: AbortSignal | undefined;
let send: ReadableStreamDefaultController<Uint8Array>;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function answer(status = 200) {
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      send = controller;
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return Promise.resolve(new Response(body, { status }));
    }),
  );
}

beforeEach(() => {
  events = [];
  loader = new StreamLoader();
  loader.onDataArrival = (chunk, start, received) =>
    events.push([[...new Uint8Array(chunk)], start, received]);
  loader.onError = (type, info) => events.push([type, info]);
  loader.onComplete = (from, to) => events.push(['complete', from, to]);
});

afterEach(() => vi.unstubAllGlobals());

it('gives each piece with its place in the stream', async () => {
  answer();
  loader.open({ url: ADDRESS }, { from: 0 });
  expect(loader.isWorking()).toBe(true);
  await settle();
  send.enqueue(new Uint8Array([1, 2, 3]));
  // A piece may be part of a larger buffer.
  send.enqueue(new Uint8Array([9, 4, 5, 9]).subarray(1, 3));
  await settle();
  expect(loader.status).toBe(LoaderStatus.kBuffering);
  send.close();
  await settle();
  expect(events).toEqual([
    [[1, 2, 3], 0, 3],
    [[4, 5], 3, 5],
    ['complete', 0, 4],
  ]);
  expect(loader.isWorking()).toBe(false);
});

it('closes the connection at once, even when nothing arrives', async () => {
  answer();
  loader.open({ url: ADDRESS }, { from: 0 });
  await settle();
  send.enqueue(new Uint8Array([1]));
  await settle();
  const seen = events.length;
  loader.destroy();
  expect(signal?.aborted).toBe(true);
  await settle();
  expect(events).toHaveLength(seen);
});

it.each([
  ['a refusal', () => answer(403), ['HttpStatusCodeInvalid', { code: 403, msg: '' }]],
  [
    'a failure of the network',
    () => vi.stubGlobal('fetch', () => Promise.reject(new TypeError(ADDRESS))),
    ['Exception', { code: -1, msg: '' }],
  ],
])('tells %s without the address', async (_name, prepare, expected) => {
  prepare();
  loader.open({ url: ADDRESS }, { from: 0 });
  await settle();
  expect(events).toEqual([expected]);
  expect(loader.status).toBe(LoaderStatus.kError);
});

it('does not write in the console of the TV', () => {
  expect(mpegts.LoggingControl.enableAll).toBe(false);
  expect(mpegts.LoggingControl.enableError).toBe(false);
});
