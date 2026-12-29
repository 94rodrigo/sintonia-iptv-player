// @vitest-environment node
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReceivedList } from '../domain/received';
import { Tv } from './tv';

// The real service, so that the two sides of the protocol cannot drift apart.
const { createPairing } = createRequire(import.meta.url)('../../../service/src/pairing.js') as {
  createPairing: (options: {
    files: object;
    onEvent: (event: Record<string, unknown>) => void;
    limits?: object;
  }) => {
    listen: (ports: number[]) => Promise<number>;
    accept: () => Promise<string | null>;
    reject: () => void;
    renew: () => void;
    close: (reason: string) => void;
  };
};

const LIST: ReceivedList = {
  type: 'xtream',
  name: 'Ação',
  address: 'http://tv.example.com',
  username: 'ana',
  password: 'maçã',
  output: 'hls',
  guide: '',
  userAgent: '',
};

let events: Record<string, unknown>[];
let service: ReturnType<typeof createPairing>;
let base: string;
const pinNow = () => String(events.filter(({ type }) => type === 'pin').pop()?.['pin']);
const lastOf = (name: string) => events.filter(({ type }) => type === name).pop();

async function start(limits: object = {}) {
  events = [];
  service = createPairing({
    files: {},
    onEvent: (event) => events.push(event),
    limits: { farewell: 50, firstWait: 30, ...limits },
  });
  base = `http://127.0.0.1:${await service.listen([])}`;
}

/** What the browser does by itself: the whole address and the origin. */
const request: typeof fetch = (path, init) =>
  fetch(`${base}${String(path)}`, { ...init, headers: { ...init?.headers, Origin: base } });
const memory = () => {
  const values = new Map<string, string>();
  return {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => void values.set(name, value),
  };
};

beforeEach(() => start());
afterEach(() => service.close('test'));

async function paired(options: ConstructorParameters<typeof Tv>[0] = {}) {
  const tv = new Tv({ fetch: request, pause: 5, ...options });
  expect(await tv.connect()).toBe(false);
  await tv.pair(pinNow());
  return tv;
}

it('connects with the PIN and delivers the list', async () => {
  const tv = await paired();
  expect(await tv.state()).toBe('filling');
  await tv.sendList(LIST);
  expect(lastOf('received')?.['list']).toEqual(LIST);
  expect(await tv.state()).toBe('waiting');
  await service.accept();
  expect(await tv.state()).toBe('done');
});

it('says what is wrong with the PIN, and waits when the TV asks', async () => {
  const tv = new Tv({ fetch: request });
  await tv.connect();
  const wrong = pinNow() === '000000' ? '111111' : '000000';
  await expect(tv.pair(wrong)).rejects.toMatchObject({ code: 'pin', wait: 30 });
  // The TV refuses for now, and the same try goes again by itself.
  await tv.pair(pinNow());
  expect(await tv.state()).toBe('filling');
});

it('is still connected after the browser loads the page again', async () => {
  const storage = memory();
  const tv = await paired({ storage });
  await tv.sendList(LIST);
  const again = new Tv({ fetch: request, storage });
  expect(await again.connect()).toBe(true);
  expect(await again.state()).toBe('waiting');
  // Another device does not get in this way.
  const other = new Tv({ fetch: request, storage: memory() });
  expect(await other.connect()).toBe(false);
  await expect(other.pair('123456')).rejects.toMatchObject({ code: 'taken' });
});

it('does not take the key of another session', async () => {
  const storage = memory();
  await paired({ storage });
  service.close('test');
  await start();
  const again = new Tv({ fetch: request, storage });
  expect(await again.connect()).toBe(false);
  storage.setItem('sintonia-tv', 'garbage');
  expect(await new Tv({ fetch: request, storage }).connect()).toBe(false);
});

it('works in a browser that keeps nothing', async () => {
  const refuse = () => {
    throw new Error('denied');
  };
  const tv = await paired({ storage: { getItem: refuse, setItem: refuse } });
  expect(await tv.state()).toBe('filling');
});

it('notices that the TV started again, or let go of it', async () => {
  const tv = await paired();
  service.renew();
  await expect(tv.sendList(LIST)).rejects.toMatchObject({ code: 'unpaired' });
  service.close('test');
  await start();
  await expect(tv.state()).rejects.toMatchObject({ code: 'closed' });
  service.close('test');
  await expect(tv.connect()).rejects.toMatchObject({ code: 'unreachable' });
});

it('forgets the key when it is over', async () => {
  const storage = memory();
  const tv = await paired({ storage });
  tv.forget();
  await expect(tv.sendList(LIST)).rejects.toMatchObject({ code: 'closed' });
  expect(storage.getItem('sintonia-tv')).toBe('');
  expect(await new Tv({ fetch: request, storage }).connect()).toBe(false);
});

it('does nothing before it connects', async () => {
  const tv = new Tv({ fetch: request });
  await expect(tv.sendList(LIST)).rejects.toMatchObject({ code: 'closed' });
  await expect(tv.upload(new Blob(['x']), () => undefined)).rejects.toMatchObject({
    code: 'closed',
  });
});

it('sends a file in pieces, and repeats the one whose answer was lost', async () => {
  const text = `#EXTM3U\n${'#EXTINF:-1,Notícias\nhttp://tv.example.com/1\n'.repeat(14_000)}`;
  const file = new Blob([text]);
  expect(file.size).toBeGreaterThan(2 * 256 * 1024);
  let lost = 0;
  const flaky: typeof fetch = async (path, init) => {
    const response = await request(path, init);
    if (path === '/pieces/1' && lost < 2) {
      lost += 1;
      throw new TypeError('Failed to fetch');
    }
    return response;
  };
  const tv = await paired({ fetch: flaky });
  await tv.sendList({ ...LIST, type: 'file', address: '', size: file.size });
  const address = await service.accept();
  const reading = fetch(String(address)).then((response) => response.text());
  const progress = vi.fn();
  await tv.upload(file, progress);
  expect(await reading).toBe(text);
  expect(lost).toBe(2);
  expect(progress.mock.calls.map(([sent]) => sent as number)).toEqual([
    256 * 1024,
    512 * 1024,
    file.size,
  ]);
  expect(await tv.state()).toBe('done');
});

it('gives up a file that the TV no longer wants, or cannot receive', async () => {
  const file = new Blob(['x'.repeat(1000)]);
  const offline: typeof fetch = (path, init) =>
    String(path).startsWith('/pieces') ? Promise.reject(new TypeError()) : request(path, init);
  const tv = await paired({ fetch: offline });
  await tv.sendList({ ...LIST, type: 'file', address: '', size: file.size });
  await service.accept();
  await expect(tv.upload(file, () => undefined)).rejects.toMatchObject({ code: 'unreachable' });
  service.close('test');
  await start();
  const other = await paired();
  await other.sendList({ ...LIST, type: 'file', address: '', size: file.size });
  await service.accept();
  const upload = other.upload(file, () => undefined);
  service.close('cancelled');
  await expect(upload).rejects.toMatchObject({ name: 'TvError' });
});
