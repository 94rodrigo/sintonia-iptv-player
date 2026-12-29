// @vitest-environment node
import { request as rawRequest } from 'node:http';
import { createRequire } from 'node:module';
import { gzipSync } from 'fflate';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readText } from '../data/http';
import type { ReceivedList } from '../domain/received';
import { Tv, TvError } from './tv';

// The real service, against what an unstable network and other pages do.
const { createPairing } = createRequire(import.meta.url)('../../../service/src/pairing.js') as {
  createPairing: (options: {
    files: object;
    onEvent: (event: Record<string, unknown>) => void;
    limits?: object;
  }) => {
    listen: (ports: number[]) => Promise<number>;
    accept: () => Promise<string | null>;
    close: (reason: string) => void;
  };
};

const PIECE = 256 * 1024;
const LINK: ReceivedList = {
  type: 'm3u',
  name: 'Sala',
  address: 'https://tv.example.com/a.m3u',
  username: '',
  password: '',
  output: 'hls',
  guide: '',
  userAgent: '',
};
const fileOf = (size: number, name = 'Arquivo'): ReceivedList => ({
  ...LINK,
  type: 'file',
  name,
  address: '',
  size,
});

let events: Record<string, unknown>[];
let service: ReturnType<typeof createPairing>;
let base: string;
const lastOf = (name: string) => events.filter(({ type }) => type === name).pop();
const nameShown = () => (lastOf('received')?.['list'] as ReceivedList | undefined)?.name;
const codeOf = (error: unknown) => (error instanceof TvError ? error.code : 'other');

const request: typeof fetch = (path, init) =>
  fetch(`${base}${String(path)}`, { ...init, headers: { ...init?.headers, Origin: base } });
const memory = (values = new Map<string, string>()) => ({
  getItem: (name: string) => values.get(name) ?? null,
  setItem: (name: string, value: string) => void values.set(name, value),
  copy: () => memory(new Map(values)),
});

beforeEach(async () => {
  events = [];
  service = createPairing({
    files: {},
    onEvent: (event) => events.push(event),
    limits: { farewell: 50, firstWait: 10 },
  });
  base = `http://127.0.0.1:${await service.listen([])}`;
});
afterEach(() => service.close('test'));

async function paired(options: ConstructorParameters<typeof Tv>[0] = {}) {
  const tv = new Tv({ fetch: request, pause: 5, ...options });
  await tv.connect();
  await tv.pair(String(lastOf('pin')?.['pin']));
  return tv;
}

it('never says that a list arrived when the TV is showing another one', async () => {
  let isLost = false;
  const tv = await paired({
    fetch: async (path, init) => {
      const response = await request(path, init);
      if (isLost) throw new TypeError('Failed to fetch');
      return response;
    },
  });
  isLost = true;
  // It arrives, but the page only hears that the TV did not answer.
  await expect(tv.sendList(LINK)).rejects.toMatchObject({ code: 'unreachable' });
  isLost = false;
  // The user corrects something before sending it again.
  const answer = await tv.sendList({ ...LINK, name: 'Quarto' }).then(() => 'ok', codeOf);
  expect({ answer, shown: nameShown() }).not.toEqual({ answer: 'ok', shown: 'Sala' });
});

it('does not mix the files of two tabs that have the same key', async () => {
  const [first, second] = ['a', 'b'].map((letter) => letter.repeat(2 * PIECE + 10)) as [
    string,
    string,
  ];
  const storage = memory();
  let release: () => void = () => undefined;
  const others = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tab = await paired({
    storage,
    fetch: async (path, init) => {
      if (path === '/pieces/1') await others;
      return request(path, init);
    },
  });
  // "Duplicate tab" also copies what the page keeps.
  const copy = new Tv({ fetch: request, pause: 5, storage: storage.copy() });
  expect(await copy.connect()).toBe(true);
  await tab.sendList(fileOf(first.length));
  const isTaken = await copy.sendList(fileOf(second.length, 'Outro')).then(
    () => true,
    () => false,
  );
  const address = String(await service.accept());
  const reading = fetch(address).then((response) => response.text());
  let sent = 0;
  const uploading = tab
    .upload(new Blob([first]), () => {
      sent += 1;
      if (sent === 1) void copying();
    })
    .catch(codeOf);
  const copying = async () => {
    if (isTaken) await copy.upload(new Blob([second]), () => undefined).catch(codeOf);
    release();
  };
  await uploading;
  const letters = [...new Set(await reading)];
  expect(letters).toHaveLength(1);
});

it('refuses another tab without spending the tries of the device', async () => {
  const tv = await paired();
  const other = new Tv({ fetch: request });
  expect(await other.connect()).toBe(false);
  for (let tried = 0; tried < 6; tried += 1) {
    await expect(other.pair('000000')).rejects.toMatchObject({ code: 'taken' });
  }
  await tv.sendList(LINK);
  expect(nameShown()).toBe('Sala');
});

it('accepts once, even when the TV asks twice', async () => {
  const tv = await paired();
  const text = '#EXTM3U\n';
  await tv.sendList(fileOf(text.length));
  const order: string[] = [];
  const first = service.accept().finally(() => order.push('first'));
  const second = service.accept().finally(() => order.push('second'));
  await expect(second).rejects.toThrow('nothing-to-accept');
  const address = String(await first);
  // The refusal of the second comes before the address of the first.
  expect(order).toEqual(['second', 'first']);
  const reading = fetch(address).then((response) => response.text());
  await tv.upload(new Blob([text]), () => undefined);
  expect(await reading).toBe(text);
});

it('takes a piece again while its first copy is stuck on the way', async () => {
  const text = 'x'.repeat(PIECE + 10);
  const tv = await paired();
  await tv.sendList(fileOf(text.length));
  const address = String(await service.accept());
  const stuck = rawRequest(`${base}/pieces/0`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': 1000, Origin: base },
  });
  stuck.on('error', () => undefined);
  await new Promise((resolve) => stuck.write('half', resolve));
  const reading = fetch(address).then((response) => response.text());
  await tv.upload(new Blob([text]), () => undefined);
  stuck.destroy();
  expect(await reading).toBe(text);
  expect(await tv.state()).toBe('done');
});

const LINES = '#EXTINF:-1 group-title="Notícias",Canal é\nhttp://tv.example.com/1.ts\n';
const LONG = `#EXTM3U\n${LINES.repeat(6000)}`;
const latin = Uint8Array.from(LONG, (letter) => letter.charCodeAt(0));
/** Does not shrink, so that the packed file also has several pieces. */
const noise = Array.from({ length: 60_000 }, (_, index) =>
  ((index * 2_654_435_761) % 4_294_967_296).toString(36),
).join('\n#');
const packed = gzipSync(new TextEncoder().encode(LONG + noise));

it.each<[string, Uint8Array, string]>([
  ['UTF-8', new TextEncoder().encode(LONG), LONG],
  ['UTF-8 with a mark', new TextEncoder().encode(`\uFEFF${LONG}`), LONG],
  ['Windows-1252', latin, LONG],
  ['.gz', packed, LONG + noise],
  ['only a mark', new Uint8Array([0xef, 0xbb, 0xbf]), ''],
])('takes a file to the reader of the app whole: %s', async (_, bytes, expected) => {
  const file = new Blob([new Uint8Array(bytes)]);
  if (expected !== '') expect(file.size).toBeGreaterThan(PIECE);
  const tv = await paired();
  await tv.sendList(fileOf(file.size));
  const address = String(await service.accept());
  const reading = (async () => {
    let text = '';
    for await (const piece of readText(address)) text += piece;
    return text.replace(/^\uFEFF/, '');
  })();
  await tv.upload(file, () => undefined);
  expect((await reading) === expected).toBe(true);
});
