import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { readSetting, writeSetting } from '../data/settings';
import { localWorker, m3uProfile, xtreamProfile } from '../data/testing';
import type { Channel } from '../domain/catalog';
import type { Profile } from '../domain/profile';
import { readLastChannel, writeLastChannel } from './lastChannel';
import { Lists } from './lists';

const HOUR = 3_600_000;
const PANEL = 'https://panel.example.com';
const listOf = (id: string) =>
  m3uProfile(`https://tv.example.com/${id}.m3u`, {
    id,
    guide: `https://tv.example.com/${id}.xml`,
  });
const sala = listOf('sala');
const quarto = listOf('quarto');
const painel = xtreamProfile(PANEL, { id: 'painel' });

const time = (at: number) =>
  `${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
const xml = (title: string) =>
  `<tv><programme start="${time(Date.now() - HOUR)}" stop="${time(Date.now() + HOUR)}" channel="um"><title>${title}</title></programme></tv>`;
const m3u = '#EXTM3U\n#EXTINF:-1 tvg-id="um",Um\nhttps://tv.example.com/live/1.m3u8\n';
const json = (value: unknown) => new Response(JSON.stringify(value));

let answers: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let library: Library;
let databases = 0;

beforeEach(() => {
  localStorage.clear();
  asked = [];
  answers = {};
  for (const { id, address, guide } of [sala, quarto]) {
    answers[address] = () => new Response(m3u);
    answers[guide] = () => new Response(xml(`Jornal ${id}`));
  }
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    const answer = answers[address];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('Failed to fetch'));
  });
});

afterEach(() => {
  library.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function start(profiles: Profile[]) {
  library = await Library.open({
    name: `guide-qa-${(databases += 1)}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  for (const profile of profiles) {
    await library.saveProfile(profile);
    await library.importCatalog(profile);
  }
  asked = [];
  const lists = new Lists(() => Promise.resolve(library));
  await lists.start();
  return lists;
}
const firstOf = async (lists: Lists) =>
  (await lists.getState().catalog?.items('channels', null, 0, 1))?.[0] as Channel;
const titlesOf = async (lists: Lists) =>
  (await lists.programmes(await firstOf(lists))).map(({ title }) => title);
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

it('never shows the guide of another list, even when it arrives after the change', async () => {
  let release: (response: Response) => void = () => undefined;
  answers[sala.guide] = () => new Promise((resolve) => (release = resolve));
  const lists = await start([sala, quarto]);
  await lists.use('sala');
  lists.refreshGuide();
  await vi.waitFor(() => expect(asked).toContain(sala.guide));
  await lists.use('quarto');
  release(new Response(xml('Jornal sala')));
  await settle();
  expect(await titlesOf(lists)).toEqual([]);
  lists.refreshGuide();
  await vi.waitFor(() => expect(lists.getState().guide).not.toBeNull());
  expect(await titlesOf(lists)).toEqual(['Jornal quarto']);
  await lists.use('sala');
  expect(await titlesOf(lists)).toEqual(['Jornal sala']);
});

it('keeps the old guide when the new one is broken', async () => {
  const lists = await start([sala]);
  lists.refreshGuide();
  await vi.waitFor(() => expect(lists.getState().guide).not.toBeNull());
  await settle();
  for (const [index, body] of ['', '<tv></tv>', '<html>no</html>', '\u0000\u0001'].entries()) {
    answers[sala.guide] = () => new Response(body);
    lists.refreshGuide(Date.now() + (index + 1) * 24 * HOUR);
    await settle();
    expect(await titlesOf(lists)).toEqual(['Jornal sala']);
  }
  expect(asked.filter((address) => address === sala.guide)).toHaveLength(5);
});

it('goes on when the times of the guides are broken or cannot be saved', async () => {
  writeSetting('guides', '\u0000 9e99 sala\n-5 sala\n12sala\n\n');
  const lists = await start([sala]);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  lists.refreshGuide();
  await vi.waitFor(() => expect(lists.getState().guide).not.toBeNull());
  await settle();
  // Still remembered while the app is open.
  lists.refreshGuide();
  await settle();
  expect(asked).toEqual([sala.guide]);
});

it('does not mix the last channel of one list with another', () => {
  const place = { id: 'a', index: 3, generation: 1, category: null, at: 5 };
  writeLastChannel({ ...place, list: 'sala' });
  expect(readLastChannel('sala')).toMatchObject(place);
  expect(readLastChannel('quarto')).toBeNull();
  expect(readLastChannel(null)).toBeNull();
  for (const part of [{ index: 1.5 }, { index: null }, { id: 7 }, { at: 'x' }, { category: 0 }]) {
    writeSetting('channel', JSON.stringify({ ...place, list: 'sala', ...part }));
    expect(readLastChannel('sala')).toBeNull();
  }
  writeSetting('channel', 'null');
  expect(readLastChannel('sala')).toBeNull();
  expect(readSetting('channel')).toBe('null');
});

it('opens with the new password as soon as it changes, and never shows it', async () => {
  vi.stubGlobal('fetch', (address: string) => {
    const action = new URL(address).searchParams.get('action');
    if (action === 'get_live_streams') {
      return Promise.resolve(json([{ stream_id: 7, name: 'Sete' }]));
    }
    return Promise.resolve(json(action ? [] : { user_info: { auth: 1, status: 'Active' } }));
  });
  const lists = await start([painel]);
  const channel = await firstOf(lists);
  const old = lists.targetOf(channel);
  await lists.save({ ...painel, password: 'n/ov a#?' });
  const target = lists.targetOf(channel);
  expect(target?.id).not.toBe(old?.id);
  expect(target?.id).not.toContain('n/ov');
  const { signal } = new AbortController();
  expect((await target?.open(signal, false))?.url).toBe(
    `${PANEL}/live/demo/n%2Fov%20a%23%3F/7.m3u8`,
  );
});
