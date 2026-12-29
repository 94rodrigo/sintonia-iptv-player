import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { readSetting, writeSetting } from '../data/settings';
import { localWorker, m3uProfile } from '../data/testing';
import type { Failure } from '../domain/failure';
import type { Profile } from '../domain/profile';
import { Lists } from './lists';

const HOUR = 3_600_000;
const LIST = 'https://tv.example.com/a.m3u';
const OTHER = 'https://tv.example.com/b.m3u';
const sala = m3uProfile(LIST, { id: 'sala', name: 'Sala' });
const casa = m3uProfile(OTHER, { id: 'casa', name: 'Casa' });

const m3u = (channels: number) =>
  '#EXTM3U\n' +
  Array.from(
    { length: channels },
    (_, index) =>
      `#EXTINF:-1 group-title="Geral",Canal ${index + 1}\nhttp://tv.example.com/live/${index}.ts\n`,
  ).join('');
const never = () => new Promise<Response>(() => undefined);
const codeOf = (error: Failure) => error.code;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let answers: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let databases = 0;
let library: Library;

beforeEach(() => {
  localStorage.clear();
  answers = { [LIST]: () => new Response(m3u(5)), [OTHER]: () => new Response(m3u(7)) };
  asked = [];
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    const answer = answers[address];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('Failed to fetch'));
  });
});

afterEach(() => {
  library.close();
  vi.unstubAllGlobals();
});

async function openLibrary(downloaded: Profile[], profiles: Profile[] = []): Promise<void> {
  databases += 1;
  library = await Library.open({
    name: `resilience-state-${databases}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  for (const profile of [...downloaded, ...profiles]) await library.saveProfile(profile);
  for (const profile of downloaded) await library.importCatalog(profile);
  asked = [];
}

async function start(downloaded: Profile[], profiles: Profile[] = []): Promise<Lists> {
  await openLibrary(downloaded, profiles);
  const lists = new Lists(() => Promise.resolve(library));
  await lists.start();
  return lists;
}

it('starts a new download right after the user cancelled one', async () => {
  answers[LIST] = never;
  const lists = await start([], [sala]);
  const first = lists.update('sala').catch(codeOf);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  lists.cancel('sala');
  answers[LIST] = () => new Response(m3u(5));
  const second = lists.update('sala').then(
    () => 'done',
    (error: Failure) => error.code,
  );
  expect(await first).toBe('cancelled');
  expect(await second).toBe('done');
});

it('downloads from the new address when the old one was still being read', async () => {
  answers[LIST] = never;
  const lists = await start([], [sala]);
  lists.update('sala').catch(codeOf);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  await lists.save({ ...sala, address: OTHER });
  const result = await lists.update('sala').then(
    ({ categories }) => categories.channels[0]?.count,
    (error: Failure) => error.code,
  );
  expect(result).toBe(7);
});

it('leaves nothing of a list deleted at any moment of its update', async () => {
  const lists = await start([casa]);
  for (let delay = 0; delay < 24; delay += 1) {
    await lists.save(sala);
    await lists.use('sala');
    const update = lists.update('sala').catch(codeOf);
    if (delay > 0) await wait(delay - 1);
    await lists.remove('sala');
    await update;
    await wait(1);
    const { profiles, current, catalog, importing, failures, summaries } = lists.getState();
    expect(profiles.map(({ id }) => id)).toEqual(['casa']);
    expect(current).toBe('casa');
    expect(catalog?.manifest.profile).toBe('casa');
    expect(importing).toBeNull();
    expect(failures).toEqual({});
    expect(Object.keys(summaries)).toEqual(['casa']);
    expect((await library.manifests()).map(({ profile }) => profile)).toEqual(['casa']);
  }
  expect(await lists.getState().catalog?.items('channels', null, 0, 1)).toHaveLength(1);
});

it('still reads the list whose deletion failed', async () => {
  answers[LIST] = () => new Response(m3u(20_000));
  const lists = await start([sala]);
  await lists.getState().catalog?.items('channels', null, 0, 10);
  vi.spyOn(library, 'removeProfile').mockRejectedValueOnce(new Error('disk'));
  await expect(lists.remove('sala')).rejects.toMatchObject({ name: 'Failure' });
  const last = await lists.getState().catalog?.items('channels', null, 19_999, 1);
  expect(last?.[0]?.name).toBe('Canal 20000');
});

it('opens the storage again when the first connection is dead', async () => {
  await openLibrary([sala]);
  const dead = await Library.open({
    name: `resilience-state-${databases}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  dead.close();
  const openAgain = vi.fn().mockResolvedValueOnce(dead).mockResolvedValue(library);
  const lists = new Lists(openAgain);
  await lists.start();
  expect(lists.getState().status).toBe('failed');
  await lists.start();
  expect(lists.getState().status).toBe('ready');
});

it('remembers which list closed the app after another one is updated', async () => {
  writeSetting('unfinished', `${Date.now()} sala`);
  const lists = await start([casa], [sala]);
  expect(lists.getState().interrupted).toEqual(['sala']);
  await lists.update('casa');
  expect(lists.getState().interrupted).toEqual(['sala']);
});

it('ends on the last list chosen, however fast the choices come', async () => {
  const lists = await start([sala, casa]);
  await Promise.all(['casa', 'sala', 'casa', 'sala', 'casa'].map((id) => lists.use(id)));
  const { current, catalog } = lists.getState();
  expect(current).toBe('casa');
  expect(catalog?.manifest.profile).toBe('casa');
  expect(await catalog?.items('channels', null, 0, 10)).toHaveLength(7);
  expect(await library.defaultProfile()).toBe('casa');
});

it('updates with no room for the small notes', async () => {
  const lists = await start([sala]);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  answers[LIST] = () => new Response(m3u(9));
  await lists.update('sala');
  expect(lists.getState().summaries['sala']?.channels).toBe(9);
  expect(readSetting('unfinished')).toBeNull();
});

it('starts with a damaged note of an unfinished update', async () => {
  for (const note of ['', 'x', '12', '99999999999999999999 sala', '1 nobody', '\u0000 sala']) {
    writeSetting('unfinished', note);
    const lists = await start([sala]);
    expect(lists.getState().status).toBe('ready');
    lists.refresh({ now: Date.now() + 25 * HOUR });
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await vi.waitFor(() => expect(lists.getState().importing).toBeNull());
    library.close();
  }
});
