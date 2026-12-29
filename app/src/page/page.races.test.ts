import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import en from '../i18n/en.json';
import { runPage } from './page';
import { TvError, type Tv, type TvState } from './tv';

const html = readFileSync(path.join(import.meta.dirname, 'index.html'), 'utf8');
const LIST = '#EXTM3U\n#EXTINF:-1,Notícias\nhttp://tv.example.com/1.ts\n';
const MARK = [0xef, 0xbb, 0xbf];

const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const view = () =>
  document.querySelector<HTMLElement>('[data-view]:not([hidden])')?.dataset['view'];
const shows = (name: string) => waitFor(() => expect(view()).toBe(name), { timeout: 3000 });
const submit = () => fireEvent.submit(document.querySelector('form:not([hidden])') as Element);
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The name and the file, as the user fills them in. */
function fillFile(bytes: Uint8Array<ArrayBuffer>) {
  fireEvent.click(document.querySelector('[value="file"]') as Element);
  fireEvent.input(input('name'), { target: { value: 'Arquivo' } });
  const files = [new File([bytes], 'lista.m3u')];
  Object.defineProperty(input('file'), 'files', { value: files, configurable: true });
  fireEvent.input(input('file'));
}

function fakeTv(state: TvState) {
  const now = { state };
  const tv = {
    connect: vi.fn(() => Promise.resolve(now.state !== 'code')),
    pair: vi.fn<Tv['pair']>(() => Promise.resolve()),
    sendList: vi.fn<Tv['sendList']>(() => {
      now.state = 'waiting';
      return Promise.resolve();
    }),
    state: vi.fn(() => Promise.resolve(now.state)),
    upload: vi.fn<Tv['upload']>(() => Promise.resolve()),
    forget: vi.fn(),
  };
  return { tv: tv as typeof tv & Tv, now };
}

beforeEach(() => {
  document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>|<\/html>[\s\S]*$/g, '');
  document.documentElement.lang = 'en';
  document.documentElement.removeAttribute('data-only-file');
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

const utf8 = (text: string) => new Uint8Array(new TextEncoder().encode(text));

it.each([
  ['UTF-8', utf8(LIST)],
  ['UTF-8 with a mark, as Windows saves it', new Uint8Array([...MARK, ...utf8(LIST)])],
  ['Windows-1252', Uint8Array.from(LIST, (letter) => letter.charCodeAt(0))],
])('takes a list in %s', async (_, bytes) => {
  const { tv } = fakeTv('filling');
  void runPage(tv, '');
  await shows('list');
  fillFile(bytes);
  submit();
  await settle();
  expect(input('file-problem').textContent).toBe('');
  expect(tv.sendList).toHaveBeenCalledWith(expect.objectContaining({ size: bytes.length }));
});

it.each([
  ['empty', new Uint8Array(0)],
  ['only a mark', new Uint8Array(MARK)],
  ['a picture', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13])],
])('refuses a file that is not a list: %s', async (_, bytes) => {
  const { tv } = fakeTv('filling');
  void runPage(tv, '');
  await shows('list');
  fillFile(bytes);
  submit();
  await waitFor(() => expect(input('file-problem').textContent).toBe(en.page.badFile));
  expect(document.activeElement).toBe(input('file'));
  expect(tv.sendList).not.toHaveBeenCalled();
});

it('goes on with the file when the TV accepted a list whose answer was lost', async () => {
  const { tv, now } = fakeTv('filling');
  void runPage(tv, '');
  await shows('list');
  fillFile(utf8(LIST));
  // It arrived, and the TV already asks the user about it.
  tv.sendList.mockImplementationOnce(() => {
    now.state = 'waiting';
    return Promise.reject(new TvError('unreachable'));
  });
  submit();
  await waitFor(() => expect(tv.sendList).toHaveBeenCalledOnce());
  await settle();
  // The user confirms at the TV, which from here on refuses other lists.
  now.state = 'sending';
  tv.sendList.mockRejectedValue(new TvError('unknown'));
  if (view() === 'list') submit();
  await waitFor(() => expect(tv.upload).toHaveBeenCalledOnce(), { timeout: 3000 });
});

it('sends once, however many times the button is pressed', async () => {
  const { tv } = fakeTv('filling');
  void runPage(tv, '');
  await shows('list');
  fillFile(utf8(LIST));
  submit();
  submit();
  submit();
  await shows('waiting');
  expect(tv.sendList).toHaveBeenCalledOnce();
});

it('says that it stopped when the file changed or disappeared meanwhile', async () => {
  const { tv, now } = fakeTv('filling');
  void runPage(tv, '');
  await shows('list');
  fillFile(utf8(LIST));
  tv.upload.mockRejectedValue(new DOMException('changed', 'NotReadableError'));
  submit();
  await shows('waiting');
  now.state = 'sending';
  await shows('stopped');
});

it.each<[TvState, string]>([
  ['code', 'pin'],
  ['filling', 'list'],
  ['waiting', 'waiting'],
  ['sending', 'stopped'],
  ['done', 'done'],
])('loaded again while the TV is in %s, shows %s', async (state, expected) => {
  const { tv } = fakeTv(state);
  void runPage(tv, '');
  await shows(expected);
  expect(tv.pair).not.toHaveBeenCalled();
  expect(tv.sendList).not.toHaveBeenCalled();
});
