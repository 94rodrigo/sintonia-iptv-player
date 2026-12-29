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
const LIST = 'https://tv.example.com/a.m3u';
const GUIDE = 'https://tv.example.com/guide.xml';
const PANEL = 'https://panel.example.com';
const sala = m3uProfile(LIST, { id: 'sala' });
const painel = xtreamProfile(PANEL, { id: 'painel' });

const time = (at: number) =>
  `${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
const programme = (title: string, start: number) =>
  `<programme start="${time(start)}" stop="${time(start + HOUR)}" channel="um.br"><title>${title}</title></programme>`;
const xml = (title: string) => `<tv>${programme(title, Date.now() - HOUR / 2)}</tv>`;
const m3u = (guide = GUIDE) =>
  `#EXTM3U url-tvg="${guide}"\n` +
  '#EXTINF:-1 tvg-id="um.br",Um\nhttps://tv.example.com/live/1.ts\n' +
  '#EXTINF:-1,Dois\nhttp://192.168.0.5/2\n';
const json = (value: unknown) => new Response(JSON.stringify(value));

let answers: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let library: Library;
let databases = 0;
const closed = vi.fn();
const openProxy = vi.fn((userAgent: string) =>
  Promise.resolve({ prefix: `http://127.0.0.1:1/${userAgent}/`, close: closed }),
);

beforeEach(() => {
  localStorage.clear();
  closed.mockClear();
  openProxy.mockClear();
  answers = { [LIST]: () => new Response(m3u()), [GUIDE]: () => new Response(xml('Jornal')) };
  asked = [];
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    const key = Object.keys(answers).find((start) => address.startsWith(start));
    const answer = key === undefined ? undefined : answers[key];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('Failed to fetch'));
  });
});
afterEach(() => {
  library.close();
  vi.unstubAllGlobals();
});

async function start(profiles: Profile[], name = `guide-${(databases += 1)}`) {
  library = await Library.open({ name, createWorker: localWorker, openProxy });
  for (const profile of profiles) {
    await library.saveProfile(profile);
    if (!(await library.catalog(profile.id))) await library.importCatalog(profile);
  }
  asked = [];
  const lists = new Lists(() => Promise.resolve(library));
  await lists.start();
  return { lists, name };
}
const channelsOf = async (lists: Lists) =>
  (await lists.getState().catalog?.items('channels', null, 0, 10)) as [Channel, Channel];
const guided = (lists: Lists) => vi.waitFor(() => expect(lists.getState().guide).not.toBeNull());
const guidesAsked = () => asked.filter((address) => address === GUIDE).length;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

it('downloads the guide of the list and finds the programmes of a channel', async () => {
  const { lists } = await start([sala]);
  const [um, dois] = await channelsOf(lists);
  expect(await lists.programmes(um)).toEqual([]);
  lists.refreshGuide();
  lists.refreshGuide();
  await guided(lists);
  expect(guidesAsked()).toBe(1);
  expect((await lists.programmes(um)).map(({ title }) => title)).toEqual(['Jornal']);
  expect(await lists.programmes(dois, { ask: true })).toEqual([]);
});

it('asks for the guide again only when it gets old', async () => {
  const { lists } = await start([sala]);
  lists.refreshGuide();
  await guided(lists);
  await settle();
  answers[GUIDE] = () => new Response(xml('Novela'));
  lists.refreshGuide(Date.now() + 11 * HOUR);
  await settle();
  expect(guidesAsked()).toBe(1);
  const old = lists.getState().guide;
  lists.refreshGuide(Date.now() + 13 * HOUR);
  await vi.waitFor(() => expect(lists.getState().guide).not.toBe(old));
  const [um] = await channelsOf(lists);
  expect((await lists.programmes(um)).map(({ title }) => title)).toEqual(['Novela']);
});

it('waits three hours after a guide that failed, even if the app was closed', async () => {
  answers[GUIDE] = () => new Response('', { status: 500 });
  const { lists, name } = await start([sala]);
  lists.refreshGuide();
  await vi.waitFor(() => expect(guidesAsked()).toBe(1));
  await settle();
  library.close();
  const again = (await start([sala], name)).lists;
  again.refreshGuide(Date.now() + HOUR);
  await settle();
  expect(guidesAsked()).toBe(0);
  again.refreshGuide(Date.now() + 4 * HOUR);
  await vi.waitFor(() => expect(guidesAsked()).toBe(1));
});

it('leaves the guide of a list updated by hand for when the user updates it', async () => {
  const { lists } = await start([{ ...sala, refresh: 'manual' }]);
  lists.refreshGuide();
  await guided(lists);
  await settle();
  lists.refreshGuide(Date.now() + 48 * HOUR);
  await settle();
  expect(guidesAsked()).toBe(1);
});

it('does not ask for a guide that the list does not have', async () => {
  answers[LIST] = () => new Response(m3u(''));
  const { lists } = await start([sala]);
  lists.refreshGuide();
  await settle();
  expect(asked).toEqual([]);
  expect(readSetting('guides')).toBeNull();
});

it('gives the way to a list that the user updates, and starts the guide after it', async () => {
  let release: (response: Response) => void = () => undefined;
  answers[GUIDE] = () => new Promise((resolve) => (release = resolve));
  const { lists } = await start([sala]);
  lists.refreshGuide();
  await vi.waitFor(() => expect(guidesAsked()).toBe(1));
  answers[GUIDE] = () => new Response(xml('Jornal'));
  await lists.update('sala');
  release(new Response(xml('Velho')));
  await guided(lists);
  expect(guidesAsked()).toBe(2);
});

it('looks for another guide at once when its address changes', async () => {
  const other = 'https://guide.example.com/x.xml';
  answers[other] = () => new Response(xml('Filme'));
  const { lists } = await start([sala]);
  lists.refreshGuide();
  await guided(lists);
  await settle();
  await lists.save({ ...sala, guide: other });
  await vi.waitFor(() => expect(asked).toContain(other));
});

it('forgets the guide of a list whose address changed, or that was deleted', async () => {
  const { lists } = await start([sala]);
  lists.refreshGuide();
  await guided(lists);
  await settle();
  await lists.save({ ...sala, address: 'https://tv.example.com/other.m3u' });
  expect(lists.getState().guide).toBeNull();
  await lists.remove('sala');
  expect(readSetting('guides')).toBeNull();
});

it('ignores what is not a time in the storage', async () => {
  writeSetting('guides', 'x\n12\n99999999999999 sala');
  const { lists } = await start([sala]);
  lists.refreshGuide();
  await settle();
  // A time in the future is of a clock that was wrong.
  expect(guidesAsked()).toBe(1);
});

const panelAnswers = (listings: unknown[]) => {
  answers = {
    [`${PANEL}/xmltv.php`]: () => new Response('', { status: 404 }),
    [`${PANEL}/player_api.php`]: () => json([]),
  };
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    const action = new URL(address).searchParams.get('action');
    if (action === 'get_short_epg') return Promise.resolve(json({ epg_listings: listings }));
    if (action === 'get_live_streams') {
      return Promise.resolve(json([{ stream_id: 7, name: 'Sete', num: 1 }]));
    }
    if (action) return Promise.resolve(json([]));
    return Promise.resolve(json({ user_info: { auth: 1, status: 'Active' } }));
  });
};

it('asks the panel for one channel, once, when the guide has none of it', async () => {
  const now = Math.floor(Date.now() / 1000);
  const listing = { title: btoa('Agora'), start_timestamp: now - 60, stop_timestamp: now + 600 };
  panelAnswers([listing]);
  const { lists } = await start([painel]);
  const [sete] = await channelsOf(lists);
  expect(await lists.programmes(sete)).toEqual([]);
  expect(asked).toEqual([]);
  for (let time = 0; time < 3; time += 1) {
    expect((await lists.programmes(sete, { ask: true }))[0]?.title).toBe('Agora');
  }
  expect(asked).toHaveLength(1);
  await lists.programmes(sete, { ask: true, now: Date.now() + HOUR });
  expect(asked).toHaveLength(2);
  for (let id = 0; id < 120; id += 1)
    await lists.programmes({ ...sete, id: `${id}` }, { ask: true });
  await lists.programmes(sete, { ask: true });
  expect(asked).toHaveLength(123);
});

it('goes on without programmes when the panel fails', async () => {
  panelAnswers([]);
  const { lists } = await start([painel]);
  const [sete] = await channelsOf(lists);
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  expect(await lists.programmes(sete, { ask: true })).toEqual([]);
  // A failure is not an answer to keep, and neither is one of another account.
  const now = Math.floor(Date.now() / 1000);
  const listing = { title: 'Agora mesmo', start_timestamp: now - 60, stop_timestamp: now + 600 };
  panelAnswers([listing]);
  asked = [];
  expect(await lists.programmes(sete, { ask: true })).toHaveLength(1);
  await lists.save({ ...painel, password: 'nova' });
  await lists.programmes(sete, { ask: true });
  expect(asked.filter((address) => address.includes('get_short_epg'))).toHaveLength(2);
});

const { signal } = new AbortController();

it('gives the player the address of the channel, and never in the name', async () => {
  panelAnswers([]);
  const { lists } = await start([painel]);
  const [sete] = await channelsOf(lists);
  const target = lists.targetOf(sete);
  const hls = { url: `${PANEL}/live/demo/demo/7.m3u8`, hasReserve: false };
  expect(await target?.open(signal, false)).toEqual(hls);
  expect(target?.id).not.toContain('demo');
  await lists.save({ ...painel, output: 'ts' });
  const other = lists.targetOf(sete);
  expect(other?.id).not.toBe(target?.id);
  const ts = { url: `${PANEL}/live/demo/demo/7.ts`, hasReserve: true };
  expect(await other?.open(signal, false)).toEqual(ts);
  expect(openProxy).not.toHaveBeenCalled();
});

it('keeps one proxy open for the channels of a list with a User-Agent', async () => {
  const { lists } = await start([sala]);
  const [um, dois] = await channelsOf(lists);
  await lists.save({ ...sala, userAgent: 'Meu/1' });
  expect(openProxy).toHaveBeenCalledWith('Meu/1');
  // The guide also goes through one of its own.
  lists.cancel('sala');
  await settle();
  openProxy.mockClear();
  // It was opened with the list, before anyone asked for a channel.
  const first = await lists.targetOf(um)?.open(signal, false);
  expect(first?.url).toBe(`http://127.0.0.1:1/Meu/1/${encodeURIComponent(um.url)}`);
  await lists.targetOf(dois)?.open(signal, false);
  expect(openProxy).not.toHaveBeenCalled();
  closed.mockClear();
  await lists.targetOf(um)?.open(signal, true);
  await settle();
  expect(closed).toHaveBeenCalledOnce();
  expect(openProxy).toHaveBeenCalledOnce();
  await lists.save({ ...sala, userAgent: '' });
  await settle();
  expect(closed).toHaveBeenCalledTimes(2);
  expect((await lists.targetOf(um)?.open(signal, false))?.url).toBe(um.url);
});

it('opens another proxy after the service closed the one that nobody used', async () => {
  library = await Library.open({ name: 'guide-idle', createWorker: localWorker, openProxy });
  const profile = { ...sala, userAgent: 'x' };
  await library.streamAddress(profile, LIST);
  await library.streamAddress(profile, LIST);
  expect(openProxy).toHaveBeenCalledOnce();
  const [, onClosed] = openProxy.mock.calls[0] as unknown as [string, () => void];
  onClosed();
  await library.streamAddress(profile, LIST);
  expect(openProxy).toHaveBeenCalledTimes(2);
});

it('opens the proxy again after it failed', async () => {
  openProxy.mockRejectedValue(new Error('no service'));
  library = await Library.open({ name: 'guide-proxy', createWorker: localWorker, openProxy });
  const profile = { ...sala, userAgent: 'x' };
  await expect(library.streamAddress(profile, LIST)).rejects.toThrow();
  openProxy.mockResolvedValue({ prefix: 'p/', close: closed });
  expect(await library.streamAddress(profile, LIST)).toBe(`p/${encodeURIComponent(LIST)}`);
});

it('keeps an address from elsewhere away from the home, even through the proxy', async () => {
  openProxy.mockResolvedValue({ prefix: 'p/', close: closed });
  library = await Library.open({ name: 'guide-reach', createWorker: localWorker, openProxy });
  const profile = { ...sala, userAgent: 'x' };
  const at = (address: string, list = LIST) =>
    library.streamAddress({ ...profile, address: list }, address);
  // A name of the internet may lead home, and only the service sees that.
  const other = 'http://cdn.example.org/1.ts';
  expect(await at(other)).toBe(`p/0/${encodeURIComponent(other)}`);
  // A device that the user pressed OK on, and what belongs to a list from home.
  for (const [address, list] of [
    ['http://192.168.0.5/1.ts', LIST],
    [other, 'http://192.168.0.2/a'],
  ] as const) {
    expect(await at(address, list)).toBe(`p/${encodeURIComponent(address)}`);
  }
});

it('closes the proxy while the app is hidden, and at the end', async () => {
  openProxy.mockResolvedValue({ prefix: 'p/', close: closed });
  const { lists } = await start([sala]);
  await lists.save({ ...sala, userAgent: 'x' });
  lists.cancel('sala');
  await settle();
  const before = closed.mock.calls.length;
  const count = openProxy.mock.calls.length;
  lists.keepStreams(false);
  await settle();
  expect(closed).toHaveBeenCalledTimes(before + 1);
  lists.keepStreams(true);
  expect(openProxy).toHaveBeenCalledTimes(count + 1);
  library.close();
  await settle();
  expect(closed).toHaveBeenCalledTimes(before + 2);
});

it('forgets what was watched in a list that is deleted, and only that', async () => {
  const last = { category: null, id: '1', index: 0, generation: 1, at: 1 };
  const quarto = { ...sala, id: 'quarto' };
  const { lists } = await start([sala, quarto]);
  writeLastChannel({ ...last, list: 'quarto' });
  await lists.remove('sala');
  expect(readLastChannel('quarto')).toMatchObject(last);
  await lists.remove('quarto');
  expect(readSetting('channel')).toBeNull();
});

it('looks for the guide of a list as soon as it is the one in use', async () => {
  const quarto = { ...sala, id: 'quarto', guide: 'https://tv.example.com/other.xml' };
  const { lists } = await start([sala, quarto]);
  await lists.use('quarto');
  await settle();
  await lists.use('sala');
  await vi.waitFor(() => expect(guidesAsked()).toBe(1));
});

it('does not open by itself a device of the home that a list from outside names', async () => {
  const { lists } = await start([sala]);
  const [um, dois] = await channelsOf(lists);
  expect(lists.mayPreview(um)).toBe(true);
  expect(lists.mayPreview(dois)).toBe(false);
  lists.allow(dois);
  lists.allow(um);
  expect(lists.getState().allowed).toHaveLength(1);
  expect(lists.mayPreview(dois)).toBe(true);
  // Another device, and another address for the list, were not allowed.
  expect(lists.mayPreview({ ...dois, url: 'http://192.168.0.6/2' })).toBe(false);
  await lists.save({ ...sala, address: 'https://other.example.com/a.m3u' });
  expect(lists.mayPreview(dois)).toBe(false);
  await lists.save({ ...sala, address: 'http://192.168.0.2/a' });
  expect(lists.mayPreview(dois)).toBe(true);
});

it('finds the cause of a failure with the account of the list', async () => {
  panelAnswers([]);
  const { lists } = await start([painel]);
  const [sete] = await channelsOf(lists);
  vi.stubGlobal('fetch', () => Promise.resolve(json({ user_info: { auth: 0 } })));
  expect(await lists.targetOf(sete)?.diagnose(null, signal)).toBe('credentials');
});
