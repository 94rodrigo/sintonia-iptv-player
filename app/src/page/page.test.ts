import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import en from '../i18n/en.json';
import ptBR from '../i18n/pt-BR.json';
import { runPage } from './page';
import { TvError, type Tv, type TvErrorCode, type TvState } from './tv';

const html = readFileSync(path.join(import.meta.dirname, 'index.html'), 'utf8');

const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const view = () =>
  document.querySelector<HTMLElement>('[data-view]:not([hidden])')?.dataset['view'];
const text = (id: string) => (input(id).hidden ? null : input(id).textContent);
const fill = (fields: Record<string, string>) =>
  Object.entries(fields).forEach(([id, value]) =>
    fireEvent.input(input(id), { target: { value } }),
  );
const submit = () => fireEvent.submit(document.querySelector('form:not([hidden])') as Element);
const choose = (type: string) =>
  fireEvent.click(document.querySelector(`[value="${type}"]`) as Element);
const pick = (content: string | Uint8Array<ArrayBuffer>, size?: number) => {
  const file = new File([content], 'lista.m3u');
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  Object.defineProperty(input('file'), 'files', { value: [file], configurable: true });
  fireEvent.input(input('file'));
};
const ACCOUNT = { name: 'Sala', address: 'tv.example.com', username: 'ana', password: ' x ' };

/** A TV that is where the test says. */
function fakeTv(state: TvState | TvErrorCode = 'code') {
  const now = { state };
  const tv = {
    connect: vi.fn(() => Promise.resolve(now.state !== 'code')),
    pair: vi.fn<Tv['pair']>(() => {
      now.state = 'filling';
      return Promise.resolve();
    }),
    sendList: vi.fn<Tv['sendList']>(() => {
      now.state = 'waiting';
      return Promise.resolve();
    }),
    sendKey: vi.fn<Tv['sendKey']>(() => {
      now.state = 'waiting';
      return Promise.resolve();
    }),
    state: vi.fn(() =>
      ['code', 'filling', 'waiting', 'sending', 'done'].includes(now.state)
        ? Promise.resolve(now.state as TvState)
        : Promise.reject(new TvError(now.state as TvErrorCode)),
    ),
    upload: vi.fn((_file: Blob, onProgress: (sent: number) => void) => {
      onProgress(4);
      return Promise.resolve();
    }),
    forget: vi.fn(),
  };
  return { tv: tv as typeof tv & Tv, now };
}

function open(tv: Tv, { pin = '' } = {}) {
  void runPage(tv, pin);
}

beforeEach(() => {
  document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>|<\/html>[\s\S]*$/g, '');
  document.documentElement.lang = 'en';
  document.documentElement.removeAttribute('data-asks');
  vi.spyOn(window, 'scrollTo').mockReturnValue();
  // What the browser has, and jsdom does not.
  vi.stubGlobal(
    'Response',
    class {
      constructor(private readonly blob: Blob) {}
      arrayBuffer() {
        return new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsArrayBuffer(this.blob);
        });
      }
    },
  );
  return () => vi.unstubAllGlobals();
});

const shows = (name: string) => waitFor(() => expect(view()).toBe(name), { timeout: 3000 });

it.each([
  ['en', en],
  ['pt-BR', ptBR],
])('has every text in %s', (language, texts) => {
  document.documentElement.lang = language;
  open(fakeTv().tv);
  const parts = [...document.querySelectorAll<HTMLElement>('[data-text]')];
  expect(parts.filter((part) => part.textContent === part.dataset['text'])).toEqual([]);
  expect(document.querySelector('h1')?.textContent).toBe(texts.page.connecting);
});

it('connects by itself with the PIN of the code', async () => {
  const { tv } = fakeTv();
  open(tv, { pin: '482915' });
  await shows('list');
  expect(tv.pair).toHaveBeenCalledExactlyOnceWith('482915');
});

it('asks for the PIN without the code, and takes it with a space', async () => {
  const { tv } = fakeTv();
  open(tv, { pin: 'x' });
  await shows('pin');
  expect(document.activeElement).toBe(input('pin'));
  fill({ pin: '4829' });
  submit();
  expect(text('pin-problem')).toBe(en.page.problems.shortPin);
  expect(tv.pair).not.toHaveBeenCalled();
  fill({ pin: '482 915' });
  submit();
  await shows('list');
  expect(tv.pair).toHaveBeenCalledWith('482915');
});

it.each(['pin', 'blocked', 'unknown'] as const)(
  'says that the PIN did not work: %s',
  async (code) => {
    const { tv } = fakeTv();
    tv.pair.mockRejectedValue(new TvError(code, 5));
    open(tv, { pin: '482915' });
    await waitFor(() => expect(text('pin-problem')).toBe(en.page.problems[code]));
    expect(view()).toBe('pin');
  },
);

it.each(['unreachable', 'taken'] as const)(
  'offers to try again, and not a PIN that may not be there: %s',
  async (code) => {
    const { tv } = fakeTv();
    tv.pair.mockRejectedValueOnce(new TvError(code));
    open(tv, { pin: '482915' });
    await shows('lost');
    expect(text('lost-title')).toBe(en.page.lost[code]);
    expect(text('lost-detail')).toBe(en.page.lost[`${code}Detail`]);
    // The PIN of the code was not used yet.
    fireEvent.click(input('retry'));
    await shows('list');
    expect(tv.pair).toHaveBeenLastCalledWith('482915');
  },
);

it('finds the TV later, and asks for the PIN only then', async () => {
  const { tv } = fakeTv();
  tv.connect.mockRejectedValueOnce(new TvError('unreachable'));
  open(tv);
  await shows('lost');
  fireEvent.click(input('retry'));
  await shows('pin');
  expect(text('pin-problem')).toBeNull();
});

it('says that another device is connected, instead of asking for a PIN', async () => {
  const { tv } = fakeTv('filling');
  tv.connect.mockResolvedValue(false);
  open(tv);
  await shows('lost');
  expect(text('lost-title')).toBe(en.page.lost.taken);
});

it('does not say that it failed when the TV closed the page after the user confirmed', async () => {
  const { tv, now } = fakeTv('waiting');
  open(tv);
  await shows('waiting');
  const start = Date.now();
  // The phone slept, and by now the TV is importing.
  vi.spyOn(Date, 'now').mockImplementation(() => start + 60_000);
  now.state = 'unreachable';
  await shows('lost');
  expect(text('lost-title')).toBe(en.page.lost.confirming);
  tv.connect.mockRejectedValueOnce(new TvError('unreachable'));
  fireEvent.click(input('retry'));
  await shows('connecting');
  await shows('lost');
  expect(text('lost-title')).toBe(en.page.lost.confirming);
  now.state = 'done';
  fireEvent.click(input('retry'));
  await shows('done');
  vi.mocked(Date.now).mockRestore();
});

it('says that it is sending, and next to the button what went wrong', async () => {
  const { tv } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  let refuse: (error: Error) => void = () => undefined;
  tv.sendList.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  submit();
  await waitFor(() => expect(text('send')).toBe(en.page.sendingNow));
  expect(input('send').getAttribute('aria-busy')).toBe('true');
  refuse(new TvError('unknown'));
  await waitFor(() => expect(text('send-problem')).toBe(en.page.problems.unknown));
  expect(view()).toBe('list');
  expect(text('send')).toBe(en.page.send);
  submit();
  await shows('waiting');
  expect(text('send-problem')).toBeNull();
});

it('says that the TV still asks about the list from before', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  tv.sendList.mockImplementationOnce(() => {
    now.state = 'waiting';
    return Promise.reject(new TvError('waiting'));
  });
  submit();
  await shows('waiting');
  expect(text('waiting-problem')).toBe(en.page.stillAsking);
});

it('sends the file that the TV accepted, and not the one chosen later', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  choose('file');
  pick('#EXTM3U\n#EXTINF:-1,A\nhttp://a\n');
  const accepted = input('file').files?.[0];
  // The first one arrives late, after the page gave it up.
  tv.sendList.mockRejectedValueOnce(new TvError('unreachable'));
  submit();
  await waitFor(() => expect(text('list-problem')).toBe(en.page.notArrived));
  pick('#EXTM3U\n#EXTINF:-1,Other\nhttp://b\n');
  tv.sendList.mockImplementationOnce(() => {
    now.state = 'waiting';
    return Promise.reject(new TvError('waiting'));
  });
  submit();
  await shows('waiting');
  now.state = 'sending';
  await shows('done');
  expect(tv.upload.mock.calls[0]?.[0]).toBe(accepted);
});

it('says what it changed in the address, and checks each field when it is left', async () => {
  open(fakeTv('filling').tv);
  await shows('list');
  fill({ address: 'tv.example.com' });
  fireEvent.change(input('address'));
  expect(text('address-note')).toBe(en.profile.adjusted.http);
  fill({ address: 'http://tv.example.com/c/' });
  expect(text('address-note')).toBeNull();
  fireEvent.change(input('address'));
  expect(text('address-note')).toBe(en.profile.adjusted.format);
  fill({ address: 'nothing' });
  fireEvent.change(input('address'));
  expect(text('address-problem')).toBe(en.profile.badAddress);
  // Only missing when it is sent.
  fireEvent.change(input('username'));
  expect(text('username-problem')).toBeNull();
});

it('does not move the button away in the middle of the click', async () => {
  open(fakeTv('filling').tv);
  await shows('list');
  expect(fireEvent.mouseDown(input('send'))).toBe(false);
  // The field was not left, and the address is completed all the same.
  fill({ address: 'tv.example.com' });
  submit();
  await waitFor(() => expect(text('address-note')).toBe(en.profile.adjusted.http));
  expect(input('address').value).toBe('http://tv.example.com');
});

it('suggests a name, and keeps the one that the user typed', async () => {
  open(fakeTv('filling').tv);
  await shows('list');
  expect(input('name').value).toBe(en.page.defaultName);
  choose('file');
  expect(input('name').value).toBe('');
  pick('#EXTM3U\n');
  expect(input('name').value).toBe('lista');
  choose('m3u');
  expect(input('name').value).toBe(en.page.defaultName);
  fill({ name: 'Sala' });
  choose('file');
  expect(input('name').value).toBe('Sala');
});

it('forgets the list when nobody comes back to see whether the TV kept it', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  submit();
  await shows('waiting');
  let time = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => time);
  now.state = 'unreachable';
  time += 60_000;
  await shows('lost');
  // It may only be the Wi-Fi.
  time += 60_000;
  fireEvent(document, new Event('visibilitychange'));
  expect(input('password').value).toBe(ACCOUNT.password);
  expect(tv.forget).not.toHaveBeenCalled();
  time += 15 * 60_000;
  fireEvent(document, new Event('visibilitychange'));
  expect(input('password').value).toBe('');
  expect(tv.forget).toHaveBeenCalledOnce();
  expect(view()).toBe('lost');
  clock.mockRestore();
});

it('does not keep the password for long when the setup of the TV closed', async () => {
  const { tv } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  let time = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => time);
  tv.sendList.mockRejectedValueOnce(new TvError('closed'));
  submit();
  await waitFor(() => expect(view()).toBe('pin'));
  // A new PIN goes on with what was typed.
  expect(input('password').value).toBe(ACCOUNT.password);
  time += 15 * 60_000;
  fireEvent(document, new Event('visibilitychange'));
  expect(input('password').value).toBe('');
  clock.mockRestore();
});

it('keeps neither the key nor the password after the end', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  submit();
  await shows('waiting');
  expect(tv.forget).not.toHaveBeenCalled();
  now.state = 'done';
  await shows('done');
  expect(tv.forget).toHaveBeenCalled();
  expect(input('password').value).toBe('');
});

it('goes back to where it was after the page is loaded again', async () => {
  open(fakeTv('waiting').tv);
  await shows('waiting');
});

it('sends an Xtream account, waits for the TV and says goodbye', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  fireEvent.change(input('address'));
  expect(input('address').value).toBe('http://tv.example.com');
  expect(text('insecure')).toBe(en.profile.insecure);
  submit();
  await shows('waiting');
  expect(tv.sendList).toHaveBeenCalledExactlyOnceWith({
    type: 'xtream',
    name: 'Sala',
    address: 'http://tv.example.com',
    username: 'ana',
    password: ' x ',
    output: 'hls',
    guide: '',
    userAgent: '',
  });
  now.state = 'done';
  await shows('done');
});

it('shows what is missing, and takes the user there', async () => {
  const { tv } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill({ name: '', address: 'nothing', guide: 'nothing' });
  submit();
  await waitFor(() => expect(text('address-problem')).toBe(en.profile.badAddress));
  expect(document.activeElement).toBe(input('name'));
  fill({ name: 'Sala' });
  submit();
  await waitFor(() => expect(document.activeElement).toBe(input('address')));
  expect(input('address').getAttribute('aria-invalid')).toBe('true');
  expect(text('username-problem')).toBe(en.profile.required);
  expect(text('name-problem')).toBeNull();
  // Being fixed, it is no longer wrong until the next try.
  fill({ address: 'https://tv.example.com' });
  expect(text('address-problem')).toBeNull();
  fill({ username: 'ana', password: 'x' });
  submit();
  await waitFor(() => expect(document.activeElement).toBe(input('guide')));
  expect((document.getElementById('advanced') as HTMLDetailsElement).open).toBe(true);
  expect(tv.sendList).not.toHaveBeenCalled();
});

it('offers to fill in the account that a link has', async () => {
  const { tv } = fakeTv('filling');
  open(tv);
  await shows('list');
  choose('m3u');
  expect(document.querySelector('label[for="address"]')?.textContent).toBe(en.profile.listAddress);
  fill({ address: 'http://tv.example.com/get.php?username=ana&password=b%20c&type=m3u' });
  fireEvent.click(input('use-account'));
  expect(['address', 'username', 'password'].map((id) => input(id).value)).toEqual([
    'http://tv.example.com',
    'ana',
    'b c',
  ]);
  expect(input('account').hidden).toBe(true);
});

it('shows and hides the password', async () => {
  open(fakeTv('filling').tv);
  await shows('list');
  fireEvent.click(input('reveal'));
  expect(input('password').type).toBe('text');
  expect(input('reveal').textContent).toBe(en.page.hide);
  fireEvent.click(input('reveal'));
  expect(input('password').type).toBe('password');
});

it('keeps what was typed when the TV discards the list or shows another PIN', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  submit();
  await shows('waiting');
  now.state = 'filling';
  await shows('list');
  expect(text('list-problem')).toBe(en.page.discarded);
  tv.sendList.mockRejectedValueOnce(new TvError('unreachable'));
  submit();
  await waitFor(() => expect(text('list-problem')).toBe(en.page.notArrived));
  submit();
  await shows('waiting');
  now.state = 'code';
  await shows('pin');
  expect(text('pin-problem')).toBe(en.page.problems.unpaired);
  tv.connect.mockResolvedValueOnce(false);
  fill({ pin: '111222' });
  submit();
  await shows('list');
  expect(input('name').value).toBe('Sala');
  expect(text('list-problem')).toBeNull();
});

it('goes back to the PIN when the setup of the TV closed', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  fill(ACCOUNT);
  tv.sendList.mockRejectedValueOnce(new TvError('closed'));
  submit();
  await waitFor(() => expect(text('pin-problem')).toBe(en.page.problems.closed));
  now.state = 'closed';
  fill({ pin: '111222' });
  tv.connect.mockResolvedValueOnce(true);
  submit();
  await waitFor(() => expect(view()).toBe('pin'));
});

it('sends a file only after the TV accepts it', async () => {
  const { tv, now } = fakeTv('filling');
  open(tv);
  await shows('list');
  choose('file');
  expect(input('address').closest<HTMLElement>('.field')?.hidden).toBe(true);
  fill({ name: 'Arquivo' });
  submit();
  await waitFor(() => expect(text('file-problem')).toBe(en.page.noFile));
  pick('<html></html>');
  submit();
  await waitFor(() => expect(text('file-problem')).toBe(en.page.badFile));
  pick('#EXTM3U\n', 500 * 1024 * 1024);
  submit();
  await waitFor(() => expect(text('file-problem')).toBe(en.page.bigFile));
  pick('#EXTM3U\n#EXTINF:-1,A\nhttp://a\n');
  submit();
  await shows('waiting');
  expect(tv.sendList).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'file', name: 'Arquivo', address: '', size: 30 }),
  );
  expect(tv.upload).not.toHaveBeenCalled();
  now.state = 'sending';
  await shows('done');
  expect(tv.upload).toHaveBeenCalledOnce();
});

it('says that the file stopped halfway', async () => {
  const { tv, now } = fakeTv('filling');
  document.documentElement.setAttribute('data-asks', 'file');
  open(tv);
  await shows('list');
  expect(input('list-title').textContent).toBe(en.page.fileAgain);
  expect(input('name').closest<HTMLElement>('.field')?.hidden).toBe(true);
  // A packed list is only opened by the TV.
  pick(new Uint8Array([0x1f, 0x8b, 8, 0]));
  tv.upload.mockRejectedValue(new TvError('closed'));
  submit();
  await shows('waiting');
  now.state = 'sending';
  await shows('stopped');
});

it('has nothing to send after the page was loaded again', async () => {
  open(fakeTv('sending').tv);
  await shows('stopped');
});

it('sends a key, when that is what the TV waits for', async () => {
  const { tv, now } = fakeTv('filling');
  document.documentElement.setAttribute('data-asks', 'key');
  open(tv);
  await shows('list');
  expect(input('list-title').textContent).toBe(en.page.forKey.list);
  expect(input('name').closest<HTMLElement>('.field')?.hidden).toBe(true);
  expect(input('key').closest<HTMLElement>('.field')?.hidden).toBe(false);
  submit();
  await waitFor(() => expect(text('key-problem')).toBe(en.page.noKey));
  fill({ key: 'two words' });
  expect(text('key-problem')).toBeNull();
  submit();
  await waitFor(() => expect(text('key-problem')).toBe(en.page.badKey));
  expect(document.activeElement).toBe(input('key'));
  expect(tv.sendKey).not.toHaveBeenCalled();
  fill({ key: ' chave-de-teste ' });
  submit();
  await shows('waiting');
  expect(tv.sendKey).toHaveBeenCalledExactlyOnceWith('chave-de-teste');
  expect(tv.sendList).not.toHaveBeenCalled();
  now.state = 'filling';
  await shows('list');
  expect(text('list-problem')).toBe(en.page.forKey.discarded);
  submit();
  await shows('waiting');
  now.state = 'done';
  await shows('done');
  // It does not stay in a page that may be left open.
  expect(input('key').value).toBe('');
});
