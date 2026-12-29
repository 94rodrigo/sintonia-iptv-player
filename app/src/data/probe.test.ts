import type { RequestListener } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { listen } from './testing';
import { nextIn, probe } from './probe';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

/** Pages by their path. A number is a status with nothing else. */
async function serve(pages: Record<string, string | Buffer | number>): Promise<{
  base: string;
  asked: string[];
}> {
  const asked: string[] = [];
  const answer: RequestListener = (request, response) => {
    const path = request.url ?? '';
    asked.push(path);
    const page = pages[path] ?? 404;
    if (typeof page === 'number') response.writeHead(page).end();
    else if (page.toString().startsWith('->')) {
      response.writeHead(302, { Location: page.toString().slice(2) }).end();
    } else response.end(page);
  };
  const { base, close } = await listen(answer);
  closers.push(close);
  return { base, asked };
}
const { signal } = new AbortController();
const TS = Buffer.from([0x47, 0x40, 0, 0x10]);

it('recognizes a video, and an answer that is not one', async () => {
  const { base } = await serve({
    '/1.ts': TS,
    '/page': '<html>Forbidden</html>',
    '/empty': '',
    '/json': '{"error":1}',
    '/403': 403,
    '/500': 500,
    '/502': 502,
  });
  expect(await probe(`${base}/1.ts`, signal)).toBe('video');
  for (const path of ['page', 'empty', 'json', 'gone', '500']) {
    expect(await probe(`${base}/${path}`, signal)).toBe('nothing');
  }
  expect(await probe(`${base}/403`, signal)).toBe('refused');
  // This is how the local proxy says that the server did not answer.
  expect(await probe(`${base}/502`, signal)).toBe('silent');
  expect(await probe('http://127.0.0.1:1/x', signal)).toBe('silent');
  expect(await probe('rtsp://tv.example.com/x', signal)).toBe('nothing');
});

it('goes down an HLS playlist to the newest piece of video', async () => {
  const master =
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow/index.m3u8\n#EXT-X-STREAM-INF:B=2\nhi\n';
  const media = '#EXTM3U\n#EXTINF:4,\n1.ts\n#EXTINF:4,\n2.ts\n';
  const { base, asked } = await serve({
    '/live.m3u8': '->/other/live.m3u8',
    '/other/live.m3u8': master,
    '/other/low/index.m3u8': media,
    '/other/low/2.ts': TS,
  });
  expect(await probe(`${base}/live.m3u8`, signal)).toBe('video');
  expect(asked).toEqual([
    '/live.m3u8',
    '/other/live.m3u8',
    '/other/low/index.m3u8',
    '/other/low/2.ts',
  ]);
});

it('finds out that a playlist leads nowhere', async () => {
  const { base, asked } = await serve({
    '/gone.m3u8': '#EXTM3U\n#EXTINF:4,\n1.ts\n',
    '/none.m3u8': '#EXTM3U\n',
    '/loop.m3u8': '#EXTM3U\nloop.m3u8\n',
  });
  expect(await probe(`${base}/gone.m3u8`, signal)).toBe('nothing');
  expect(await probe(`${base}/none.m3u8`, signal)).toBe('nothing');
  expect(await probe(`${base}/loop.m3u8`, signal)).toBe('nothing');
  expect(asked.filter((path) => path === '/loop.m3u8')).toHaveLength(3);
});

it('picks the next address of a playlist', () => {
  const base = 'http://a.example.com/x/y.m3u8';
  expect(nextIn('#EXTM3U\r\n  1.ts \r\n\r\n', base)).toBe('http://a.example.com/x/1.ts');
  expect(nextIn('#EXTM3U\nhttp://b.example.com/2.ts', base)).toBe('http://b.example.com/2.ts');
  expect(nextIn('#EXTM3U\nhttp://', base)).toBeNull();
  // What the proxy did not write leads nowhere.
  const proxy = 'http://127.0.0.1:1/t/0/x';
  expect(nextIn('#EXTM3U\nhttp://192.168.0.1/x', proxy)).toBeNull();
  expect(nextIn('#EXTM3U\nhttp://127.0.0.1:1/t/0/y', proxy)).toBe('http://127.0.0.1:1/t/0/y');
  // Not from the internet into the home.
  expect(nextIn('#EXTM3U\nhttp://192.168.0.1/x', base)).toBeNull();
  expect(nextIn('#EXTM3U\nhttp://192.168.0.1/x', 'http://10.0.0.1/y')).toBe('http://192.168.0.1/x');
});
