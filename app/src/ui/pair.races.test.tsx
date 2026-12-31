import 'fake-indexeddb/auto';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { localWorker } from '../data/testing';
import { emptyProfile, type Profile } from '../domain/profile';
import type { ReceivedList } from '../domain/received';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import type { PairingEvent } from '../platform/pairing';
import { Lists } from '../state/lists';
import type { Route } from './navigation';
import { button, choose, focused, open, press, showEverything, type } from './testing';

const M3U = '#EXTM3U\n#EXTINF:-1 group-title="Notícias",Canal 1\nhttp://tv.example.com/1.ts\n';
const FILE_ADDRESS = 'http://127.0.0.1:1/secret';
const LINK: ReceivedList = {
  type: 'm3u',
  name: 'Sala',
  address: 'https://tv.example.com/list.m3u',
  username: '',
  password: '',
  output: 'hls',
  guide: '',
  userAgent: '',
};
const FILE: ReceivedList = {
  ...LINK,
  type: 'file',
  name: 'Arquivo',
  address: '',
  size: M3U.length,
};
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
  constructor(private readonly onEvent: (event: PairingEvent) => void) {}
  tell(...events: PairingEvent[]) {
    act(() => events.forEach((event) => this.onEvent(event)));
  }
}

const READY: PairingEvent[] = [
  { type: 'pin', pin: '482915' },
  { type: 'ready', port: 8765, addresses: ['192.168.0.2'] },
];

let opened: FakePairing[];
let library: Library;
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
  library.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openPair(profiles: Profile[] = [], start: Route = { screen: 'pair' }) {
  databases += 1;
  library = await Library.open({
    name: `pair-races-${databases}`,
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('not here')),
  });
  for (const profile of profiles) await library.saveProfile(profile);
  lists = new Lists(() => Promise.resolve(library));
  await open(lists, start, (_, onEvent) => {
    const pairing = new FakePairing(onEvent);
    opened.push(pairing);
    return pairing;
  });
  await waitFor(() => expect(lists.getState().status).toBe('ready'));
}

const heading = (name: string) => screen.findByRole('heading', { name });
const question = () => screen.queryByRole('dialog', { name: en.pair.received });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
const hide = (hidden: boolean) =>
  act(() => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  });

/** Holds a call until the test lets it go on. */
function gate() {
  let release: () => void = () => undefined;
  const opens = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opens, release: () => act(() => release()) };
}

it('imports the file even when the button is pressed twice', async () => {
  await openPair();
  const pairing = service();
  const answer = gate();
  // As the service does: the second refusal comes before the first address.
  pairing.accept.mockRejectedValue(new Error('nothing-to-accept'));
  pairing.accept.mockImplementationOnce(() => answer.opens.then(() => FILE_ADDRESS));
  pairing.tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await waitFor(() => expect(pairing.accept).toHaveBeenCalled());
  const again = screen.queryByRole('button', { name: en.pair.confirm });
  if (again) choose(again);
  await settle();
  answer.release();
  await heading(en.importing.done);
  expect(pairing.accept).toHaveBeenCalledOnce();
});

it('does not keep a list that it told the phone to correct', async () => {
  await openPair();
  const saving = gate();
  const save = library.saveProfile.bind(library);
  vi.spyOn(library, 'saveProfile').mockImplementation(async (profile) => {
    await saving.opens;
    return save(profile);
  });
  const pairing = service();
  pairing.tell(...READY, { type: 'received', list: LINK });
  choose(button(en.pair.confirm));
  // Back, before the TV finished saving.
  press(KEY.back);
  saving.release();
  await settle();
  const isDiscarded = pairing.reject.mock.calls.length > 0;
  const isKept = lists.getState().profiles.length > 0;
  expect({ isDiscarded, isKept }).not.toEqual({ isDiscarded: true, isKept: true });
});

it('does not say of a new list that the one before was not saved', async () => {
  await openPair();
  vi.spyOn(library, 'saveProfile').mockRejectedValueOnce(new Error('full'));
  service().tell(...READY, { type: 'received', list: LINK });
  choose(button(en.pair.confirm));
  await screen.findByText(en.profile.notSaved);
  hide(true);
  hide(false);
  service().tell(...READY, { type: 'received', list: { ...LINK, name: 'Quarto' } });
  within(question() as HTMLElement).getByText('Quarto');
  expect(screen.queryByText(en.profile.notSaved)).toBeNull();
});

it('leaves nothing open when the app is hidden while it saves', async () => {
  await openPair();
  const saving = gate();
  const save = library.saveProfile.bind(library);
  vi.spyOn(library, 'saveProfile').mockImplementation(async (profile) => {
    await saving.opens;
    return save(profile);
  });
  service().accept.mockResolvedValue(FILE_ADDRESS);
  service().tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  hide(true);
  saving.release();
  await heading(en.listErrors.interrupted.title);
  hide(false);
  expect(opened.every(({ isOpen }) => !isOpen)).toBe(true);
  expect(focused()).toBe(button(en.lists.resend));
});

it('goes on with a file that was accepted while the app is hidden', async () => {
  const arriving = gate();
  vi.stubGlobal('fetch', () => arriving.opens.then(() => new Response(M3U)));
  await openPair();
  const pairing = service();
  pairing.accept.mockResolvedValue(FILE_ADDRESS);
  pairing.tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  hide(true);
  hide(false);
  expect(pairing.isOpen).toBe(true);
  arriving.release();
  await heading(en.importing.done);
  expect(pairing.isOpen).toBe(false);
});

it('stops the phone when the user cancels in the middle of the file', async () => {
  const arriving = gate();
  vi.stubGlobal('fetch', () => arriving.opens.then(() => new Response(M3U)));
  await openPair();
  const pairing = service();
  pairing.accept.mockResolvedValue(FILE_ADDRESS);
  pairing.tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  choose(button(en.common.cancel));
  await heading(en.profiles.title);
  await waitFor(() => expect(pairing.isOpen).toBe(false));
  screen.getByText(en.lists.notSent);
  expect(lists.getState().failures).toEqual({});
});

it('stops the phone even when the user cancels as soon as the screen appears', async () => {
  const arriving = gate();
  vi.stubGlobal('fetch', () => arriving.opens.then(() => new Response(M3U)));
  await openPair();
  const pairing = service();
  pairing.accept.mockResolvedValue(FILE_ADDRESS);
  pairing.tell(...READY, { type: 'received', list: FILE });
  // Told right after the change of the page, before anything else runs.
  const watcher = new MutationObserver(() => {
    if (!screen.queryByRole('heading', { name: en.importing.title })) return;
    watcher.disconnect();
    button(en.common.cancel).click();
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  choose(button(en.pair.confirm));
  await heading(en.profiles.title);
  await waitFor(() => expect(pairing.isOpen).toBe(false));
  await settle();
  expect(lists.getState()).toMatchObject({ importing: null, failures: {} });
});

it('takes another file right after a cancel, without the first one in the way', async () => {
  const arriving = gate();
  vi.stubGlobal('fetch', () => arriving.opens.then(() => new Response(M3U)));
  await openPair([savedFile], { screen: 'pair', list: savedFile.id });
  const first = service();
  first.accept.mockResolvedValue(FILE_ADDRESS);
  first.tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  expect(first.isOpen).toBe(true);
  choose(button(en.common.cancel));
  await heading(en.profiles.title);
  expect(first.isOpen).toBe(false);
  cleanup();
  await open(lists, { screen: 'pair', list: savedFile.id }, (_, onEvent) => {
    const pairing = new FakePairing(onEvent);
    opened.push(pairing);
    return pairing;
  });
  await screen.findByRole('heading', { name: /Arquivo/ });
  const second = service();
  expect(second).not.toBe(first);
  second.accept.mockResolvedValue(FILE_ADDRESS);
  second.tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  expect(second.isOpen).toBe(true);
  arriving.release();
  await heading(en.importing.done);
  expect(second.close).toHaveBeenCalledOnce();
  expect(first.close).toHaveBeenCalledOnce();
});

it('keeps the file on its way when the name of its list changes', async () => {
  const arriving = gate();
  vi.stubGlobal('fetch', () => arriving.opens.then(() => new Response(M3U)));
  await openPair([savedFile], { screen: 'pair', list: savedFile.id });
  const pairing = service();
  pairing.accept.mockResolvedValue(FILE_ADDRESS);
  pairing.tell(...READY, { type: 'received', list: FILE });
  choose(button(en.pair.confirm));
  await heading(en.importing.title);
  press(KEY.back);
  await heading(en.profiles.title);
  choose(button(/^Arquivo/));
  choose(button(new RegExp(en.profile.edit)));
  await heading(en.profile.edit);
  type(en.profile.name, 'Família');
  choose(button(en.common.save));
  await heading(en.profiles.title);
  arriving.release();
  await waitFor(() => expect(lists.getState().summaries).toHaveProperty(savedFile.id));
  expect(lists.getState().profiles).toEqual([{ ...savedFile, name: 'Família' }]);
  expect(lists.getState().failures).toEqual({});
});

it.each(['<img src=x onerror=alert(1)>', '"Sala" & \'Quarto\' {{name}}', '📺 👨‍👩‍👧 Família'])(
  'shows and keeps the name as it was typed: %s',
  async (name) => {
    await openPair([{ ...savedFile, name }]);
    service().tell(...READY, { type: 'received', list: { ...FILE, name } });
    const dialog = question() as HTMLElement;
    within(dialog).getByText(name);
    expect(dialog.textContent).toContain(en.pair.again.split('{{name}}').join(name));
    expect(document.querySelector('img')).toBeNull();
    service().accept.mockResolvedValue(FILE_ADDRESS);
    choose(button(en.pair.confirm));
    await heading(en.importing.done);
    expect(lists.getState().profiles).toEqual([{ ...savedFile, name }]);
  },
);

it('always has something in focus', async () => {
  await openPair();
  service().tell(...READY);
  expect(focused()).toBe(button(en.errors.newPin));
  service().tell({ type: 'received', list: LINK });
  expect(focused()).toBe(button(en.pair.confirm));
  // The answer to a PIN that expired closes the question.
  service().tell({ type: 'pin', pin: '000111' });
  await waitFor(() => expect(focused()).toBe(button(en.errors.newPin)));
  service().tell({ type: 'received', list: LINK });
  press(KEY.back);
  // The device is still connected, and there is no PIN to change.
  await waitFor(() => expect(focused()).toBe(button(en.pair.another)));
  service().tell({ type: 'received', list: LINK }, { type: 'closed', reason: 'time' });
  await waitFor(() => expect(focused()).toBe(button(en.common.retry)));
  choose(focused());
  await waitFor(() => expect(focused()).toBe(button(en.errors.newPin)));
  hide(true);
  hide(false);
  await waitFor(() => expect(focused()).toBe(button(en.errors.newPin)));
});
