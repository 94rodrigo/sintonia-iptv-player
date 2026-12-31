import 'fake-indexeddb/auto';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { readSetting, writeSetting } from '../data/settings';
import { localWorker, m3uProfile } from '../data/testing';
import { emptyProfile, type Profile } from '../domain/profile';
import type { ReceivedList } from '../domain/received';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import type { PairingEvent, PairingOptions } from '../platform/pairing';
import { Lists } from '../state/lists';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything } from './testing';

const M3U = '#EXTM3U\n#EXTINF:-1 group-title="Notícias",Canal 1\nhttp://tv.example.com/1.ts\n';
const FILE_ADDRESS = 'http://127.0.0.1:1/secret';
const received = (part: Partial<ReceivedList> = {}): ReceivedList => ({
  type: 'm3u',
  name: 'Sala',
  address: 'https://tv.example.com/list.m3u?key=segredo',
  username: '',
  password: '',
  output: 'hls',
  guide: '',
  userAgent: '',
  ...part,
});
const FILE = received({ type: 'file', name: 'Arquivo', address: '', size: M3U.length });
const savedFile: Profile = {
  ...emptyProfile,
  id: 'arquivo',
  name: 'Arquivo',
  type: 'file',
  refresh: 'manual',
};

/** The service, as far as the screen sees it. */
class FakePairing {
  isOpen = true;
  accept = vi.fn(() => Promise.resolve<string | null>(null));
  reject = vi.fn();
  renew = vi.fn();
  close = vi.fn(() => {
    this.isOpen = false;
  });
  constructor(
    readonly options: PairingOptions,
    private readonly onEvent: (event: PairingEvent) => void,
  ) {}
  tell(...events: PairingEvent[]) {
    act(() => events.forEach((event) => this.onEvent(event)));
  }
}

const READY: PairingEvent[] = [
  { type: 'pin', pin: '482915' },
  { type: 'ready', port: 8765, addresses: ['192.168.0.2'] },
];

let opened: FakePairing[];
let library: Library | undefined;
let databases = 0;
let lists: Lists;
const service = () => opened[opened.length - 1] as FakePairing;

beforeEach(() => {
  showEverything();
  localStorage.clear();
  writeSetting('language', 'en');
  opened = [];
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(M3U)));
});
afterEach(() => {
  cleanup();
  library?.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function openPair(profiles: Profile[] = [], start: Route = { screen: 'pair' }) {
  databases += 1;
  library = await Library.open({
    name: `pair-${databases}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('not here')),
  });
  for (const profile of profiles) await library.saveProfile(profile);
  const ready = library;
  lists = new Lists(() => Promise.resolve(ready));
  await open(lists, start, (options, onEvent) => {
    const pairing = new FakePairing(options, onEvent);
    opened.push(pairing);
    return pairing;
  });
  await waitFor(() => expect(lists.getState().status).toBe('ready'));
}

const heading = (name: string) => screen.findByRole('heading', { name });
const question = () => screen.queryByRole('dialog', { name: en.pair.received });

it('is the first way to add a list, and leads to the remote too', async () => {
  await openPair([], { screen: 'method' });
  expect(focused().textContent).toContain(en.method.pair);
  choose(focused());
  await heading(en.pair.title);
  choose(button(en.pair.useRemote));
  await heading(en.profile.new);
  expect(opened.every(({ isOpen }) => !isOpen)).toBe(true);
});

it('shows the code, the address and the PIN, and a new one when asked', async () => {
  await openPair();
  screen.getByText(en.pair.opening);
  expect(service().options).toEqual({ language: 'en', asks: 'list' });
  service().tell(...READY);
  screen.getByRole('img', { name: en.pair.qr });
  screen.getByText('192.168.0.2:8765');
  screen.getByText('482 915');
  expect(focused()).toBe(button(en.errors.newPin));
  service().tell({ type: 'paired' });
  screen.getByText(en.pair.connected);
  expect(screen.queryByText('482 915')).toBeNull();
  // Someone may be typing there, so it asks first, and OK alone changes nothing.
  choose(button(en.pair.another));
  screen.getByRole('dialog', { name: en.pair.anotherTitle });
  expect(focused()).toBe(button(en.pair.keepWaiting));
  choose(focused());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(service().renew).not.toHaveBeenCalled();
  choose(button(en.pair.another));
  choose(within(screen.getByRole('dialog')).getByRole('button', { name: en.pair.another }));
  expect(service().renew).toHaveBeenCalledOnce();
  service().tell({ type: 'pin', pin: '000111' });
  screen.getByText('000 111');
  // Only one is ever open, although the screen opens twice in this mode.
  expect(opened.filter(({ isOpen }) => isOpen)).toHaveLength(1);
});

it('shows what arrived without its secrets, and keeps nothing before the answer', async () => {
  await openPair();
  service().tell(...READY, {
    type: 'received',
    list: received({
      type: 'xtream',
      address: 'http://tv.example.com',
      username: 'ana',
      password: 'segredo',
      guide: 'https://ana:segredo@tv.example.com/guide.xml',
    }),
  });
  const dialog = question() as HTMLElement;
  within(dialog).getByText('ana');
  within(dialog).getByText(en.profile.insecure);
  within(dialog).getByText('tv.example.com');
  expect(document.body.textContent).not.toContain('segredo');
  expect(lists.getState().profiles).toEqual([]);
  choose(button(en.pair.reject));
  expect(service().reject).toHaveBeenCalledOnce();
  expect(question()).toBeNull();
  screen.getByText(en.pair.discarded);
  // Back also discards, and stays on the screen.
  service().tell({ type: 'received', list: received() });
  expect((question() as HTMLElement).textContent).not.toContain('segredo');
  press(KEY.back);
  expect(service().reject).toHaveBeenCalledTimes(2);
  await heading(en.pair.title);
  expect(lists.getState().profiles).toEqual([]);
});

it('also shows how the TV will introduce itself, and warns about the guide', async () => {
  await openPair();
  service().tell(...READY, {
    type: 'received',
    list: received({ guide: 'http://tv.example.com', userAgent: 'Player/1' }),
  });
  const dialog = question() as HTMLElement;
  within(dialog).getByText('Player/1');
  within(dialog).getByText(en.profile.insecure);
});

it('shows every address of a TV with cable and Wi-Fi', async () => {
  await openPair();
  service().tell(
    { type: 'pin', pin: '482915' },
    { type: 'ready', port: 8765, addresses: ['192.168.0.2', '192.168.0.3'] },
  );
  screen.getByText('192.168.0.2:8765');
  screen.getByText(en.pair.or);
  screen.getByText('192.168.0.3:8765');
});

it('offers another try when the file goes quiet', async () => {
  const ask = vi.fn(() => new Promise(() => undefined));
  vi.stubGlobal('fetch', ask);
  await openPair();
  service().accept.mockResolvedValue(FILE_ADDRESS);
  service().tell(...READY, { type: 'received', list: FILE });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  // Before that, the clock would run out for the storage, which is still opening.
  await waitFor(() => expect(ask).toHaveBeenCalled());
  screen.getByText(en.importing.keepOpen);
  expect(screen.queryByRole('button', { name: en.lists.resend })).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(15_100));
  screen.getByText(en.importing.quiet);
  // Nothing changes under the finger.
  expect(focused()).toBe(button(en.common.cancel));
  const first = service();
  choose(button(en.lists.resend));
  await heading(en.pair.fileTitle.replace('{{name}}', 'Arquivo'));
  await waitFor(() => expect(first.isOpen).toBe(false));
  expect(service().isOpen).toBe(true);
  expect(lists.getState().failures).toEqual({});
});

it('does not blame the phone while the TV finishes a file that arrived whole', async () => {
  const body = new ReadableStream<Uint8Array>({
    // Whole, but the reading does not get to the end.
    start: (controller) => controller.enqueue(new TextEncoder().encode(M3U)),
  });
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(body)));
  await openPair();
  service().accept.mockResolvedValue(FILE_ADDRESS);
  const size = new TextEncoder().encode(M3U).length;
  service().tell(...READY, { type: 'received', list: { ...FILE, size } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  await waitFor(() => expect(lists.getState().importing?.progress?.received).toBe(size));
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  screen.getByText(en.importing.keepOpen);
  expect(screen.queryByRole('button', { name: en.lists.resend })).toBeNull();
});

it('does not cut a file that is arriving without asking', async () => {
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  await openPair([savedFile], { screen: 'method' });
  const close = vi.fn();
  act(() => {
    lists.offerFile(savedFile.id, { address: FILE_ADDRESS, close });
    lists.update(savedFile.id).catch(() => undefined);
  });
  choose(button(new RegExp(en.method.pair)));
  await heading(en.pair.busyTitle);
  expect(opened).toHaveLength(0);
  expect(focused()).toBe(button(en.pair.busyWait));
  choose(button(en.pair.busyGo));
  await heading(en.pair.title);
  expect(service().isOpen).toBe(true);
});

it('saves and imports the list, and does not come back here', async () => {
  await openPair();
  service().tell(...READY, { type: 'received', list: received() });
  choose(button(en.pair.confirm));
  await heading(en.importing.done);
  expect(service().accept).toHaveBeenCalledOnce();
  expect(service().isOpen).toBe(false);
  expect(lists.getState().profiles).toMatchObject([{ name: 'Sala', type: 'm3u' }]);
  press(KEY.back);
  await screen.findByRole('navigation');
});

it('updates the same list instead of repeating it', async () => {
  const saved = m3uProfile(received().address, { id: 'sala', name: 'Antiga', refresh: 'manual' });
  await openPair([saved]);
  service().tell(...READY, { type: 'received', list: received() });
  screen.getByText(en.pair.again.replace('{{name}}', 'Antiga'));
  choose(button(en.pair.confirm));
  await heading(en.importing.done);
  expect(lists.getState().profiles).toEqual([{ ...saved, name: 'Sala' }]);
  press(KEY.back);
  await heading(en.profiles.title);
});

it('imports a file while it arrives, and only then closes the page', async () => {
  let finish: (response: Response) => void = () => undefined;
  const fetched = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetched);
  await openPair();
  const pairing = service();
  pairing.accept.mockResolvedValue(FILE_ADDRESS);
  pairing.tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  await waitFor(() => expect(fetched).toHaveBeenCalledOnce());
  expect(fetched).toHaveBeenCalledWith(FILE_ADDRESS, expect.anything());
  expect(pairing.isOpen).toBe(true);
  finish(new Response(M3U));
  await heading(en.importing.done);
  expect(pairing.isOpen).toBe(false);
  expect(readSetting('unfinished')).toBeNull();
});

it('asks for the file again when it stopped halfway', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  await openPair();
  service().accept.mockResolvedValue(FILE_ADDRESS);
  service().tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.listErrors.interrupted.title);
  screen.getByText(en.fileErrors.interrupted);
  expect(screen.queryByRole('button', { name: en.errors.editList })).toBeNull();
  choose(button(en.lists.resend));
  await heading(en.pair.fileTitle.replace('{{name}}', 'Arquivo'));
  expect(service().options.asks).toBe('file');
  // The list keeps its place and its name, whatever the page says.
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(M3U)));
  service().accept.mockResolvedValue(FILE_ADDRESS);
  service().tell(...READY, { type: 'received', list: { ...FILE, name: '' } });
  choose(button(en.pair.confirm));
  await heading(en.importing.done);
  expect(lists.getState().profiles).toMatchObject([{ name: 'Arquivo', type: 'file' }]);
});

it('says that the file did not come when the page closed in between', async () => {
  await openPair();
  service().accept.mockRejectedValue(new Error('denied'));
  service().tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.listErrors.interrupted.title);
});

it('refuses by itself what the page would not send', async () => {
  await openPair([savedFile], { screen: 'pair', list: savedFile.id });
  service().tell(...READY, { type: 'received', list: received() });
  expect(question()).toBeNull();
  expect(service().reject).toHaveBeenCalled();
  cleanup();
  await openPair();
  service().tell(...READY, { type: 'received', list: received({ address: 'ftp://x' }) });
  expect(question()).toBeNull();
  expect(service().reject).toHaveBeenCalled();
});

it('says that the TV did not save, and tries again', async () => {
  await openPair();
  service().tell(...READY, { type: 'received', list: received() });
  const save = vi.spyOn(library as Library, 'saveProfile').mockRejectedValueOnce(new Error('full'));
  choose(button(en.pair.confirm));
  await screen.findByText(en.profile.notSaved);
  expect(service().accept).not.toHaveBeenCalled();
  choose(button(en.pair.confirm));
  await heading(en.importing.done);
  expect(save).toHaveBeenCalledTimes(2);
});

it.each([
  ['time', en.errors.pairingIdle.title],
  ['attempts', en.errors.pairingClosed.title],
  ['failed', en.errors.pairingFailed.title],
] as const)('explains why it ended (%s) and starts again', async (reason, title) => {
  await openPair();
  service().tell(...READY, { type: 'closed', reason });
  await heading(title);
  const before = opened.length;
  expect(focused()).toBe(button(en.common.retry));
  choose(focused());
  expect(opened).toHaveLength(before + 1);
  service().tell(...READY);
  screen.getByText('482 915');
});

it('explains that the TV has no network', async () => {
  await openPair();
  service().tell({ type: 'ready', port: 8765, addresses: [] });
  await heading(en.errors.offline.title);
  button(en.common.retry);
});

it('closes the page while the app is not in front', async () => {
  await openPair();
  service().tell(...READY, { type: 'received', list: received() });
  const hide = (hidden: boolean) =>
    act(() => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
      document.dispatchEvent(new Event('visibilitychange'));
    });
  hide(true);
  expect(service().isOpen).toBe(false);
  expect(question()).toBeNull();
  hide(false);
  expect(service().isOpen).toBe(true);
  service().tell(...READY);
  screen.getByText('482 915');
});

it('has a form and a panel without what a file does not have', async () => {
  await openPair([savedFile], { screen: 'profiles' });
  choose(button(/^Arquivo/));
  screen.getByText(en.lists.resendDetail);
  choose(button(new RegExp(en.profile.edit)));
  await heading(en.profile.edit);
  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(screen.queryByRole('button', { name: en.profile.test })).toBeNull();
  expect(screen.queryByText(en.profile.listAddress)).toBeNull();
  choose(button(en.common.save));
  await heading(en.profiles.title);
});

it('asks for the file where the list would be', async () => {
  await openPair([savedFile], { screen: 'live' });
  await heading(en.lists.notSent);
  choose(button(en.lists.resend));
  await heading(en.pair.fileTitle.replace('{{name}}', 'Arquivo'));
  press(KEY.back);
  await heading(en.lists.notSent);
});
