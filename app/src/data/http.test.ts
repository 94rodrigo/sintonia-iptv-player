import { gzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readJson, readText } from './http';
import { listen } from './testing';

const TEXT = `Ação e coração ${'x'.repeat(200_000)} fim ñ`;
const gzip = gzipSync(new TextEncoder().encode(TEXT));
let server: Awaited<ReturnType<typeof listen>>;
let authorization: string | undefined;

beforeAll(async () => {
  server = await listen((request, response) => {
    const { pathname } = new URL(request.url ?? '', 'http://localhost');
    authorization = request.headers.authorization;
    const send = (body: Uint8Array | string, headers = {}) =>
      response.writeHead(200, headers).end(body);
    if (pathname === '/plain') send(TEXT);
    else if (pathname === '/packed') send(gzip);
    else if (pathname === '/encoded') send(gzip, { 'Content-Encoding': 'gzip' });
    else if (pathname === '/broken')
      send(gzip.subarray(0, 12).map((byte, i) => (i > 9 ? 7 : byte)));
    else if (pathname === '/latin') {
      response.write('#EXTM3U\n');
      setTimeout(() => response.end(Buffer.from('Ação', 'latin1')), 20);
    } else if (pathname === '/declared') {
      send(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?>é', 'latin1'));
    } else if (pathname === '/split') {
      const bytes = Buffer.from('aé');
      response.write(bytes.subarray(0, 2));
      setTimeout(() => response.end(bytes.subarray(2)), 20);
    } else if (pathname === '/cut') {
      response.writeHead(200, { 'Content-Length': 1000 });
      response.write('half');
      setTimeout(() => response.destroy(), 20);
    } else if (pathname === '/silent') response.write('a');
    else if (pathname === '/html') send('<html>');
    else response.writeHead(Number(pathname.slice(1))).end();
  });
});
afterAll(() => server.close());

async function readAll(path: string, options = {}) {
  let text = '';
  for await (const piece of readText(server.base + path, options)) text += piece;
  return text;
}

describe('readText', () => {
  it.each(['/plain', '/packed', '/encoded'])('reads %s', async (path) => {
    expect(await readAll(path)).toBe(TEXT);
  });

  it('stops a small file that unpacks into a huge one', async () => {
    const bomb = gzipSync(new Uint8Array(50_000_000));
    const other = await listen((_, response) => response.end(bomb));
    let largest = 0;
    const read = async () => {
      for await (const text of readText(other.base, { limit: 20_000_000 })) {
        largest = Math.max(largest, text.length);
      }
    };
    await expect(read()).rejects.toMatchObject({ code: 'too-large' });
    expect(largest).toBeLessThan(10_000_000);
    other.close();
  });

  it('opens nothing but http and https', async () => {
    const read = readJson('file:///etc/hosts');
    await expect(read).rejects.toMatchObject({ code: 'format' });
  });

  it('finds out the character set', async () => {
    expect(await readAll('/latin')).toBe('#EXTM3U\nAção');
    expect(await readAll('/declared')).toContain('é');
    expect(await readAll('/split')).toBe('aé');
  });

  it.each([
    ['/401', 'credentials'],
    ['/403', 'credentials'],
    ['/404', 'unavailable'],
    ['/500', 'unavailable'],
    ['/cut', 'interrupted'],
    ['/broken', 'format'],
  ])('%s fails as %s, without naming the address', async (path, code) => {
    const failure = readAll(path);
    await expect(failure).rejects.toMatchObject({ name: 'Failure', code });
    await failure.catch((error: Error) => expect(error.message).not.toContain('127.0.0.1'));
  });

  it('tells no network from no server', async () => {
    const read = async () => {
      for await (const text of readText('http://127.0.0.1:1/')) expect(text).toBe('');
    };
    await expect(read()).rejects.toMatchObject({ code: 'unavailable' });
    vi.stubGlobal('navigator', { onLine: false });
    await expect(read()).rejects.toMatchObject({ code: 'offline' });
    vi.unstubAllGlobals();
  });

  it('gives up on a server that goes silent', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const failure = readAll('/silent').catch((error: unknown) => error);
    // Long enough for the network, which runs in real time, to answer.
    for (let i = 0; i < 6; i += 1) {
      for (let turn = 0; turn < 2000; turn += 1) await new Promise(setImmediate);
      vi.advanceTimersByTime(12_000);
    }
    expect(await failure).toMatchObject({ code: 'timeout' });
    vi.useRealTimers();
  });

  it('stops when asked to', async () => {
    const controller = new AbortController();
    const failure = readAll('/silent', { signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await expect(failure).rejects.toMatchObject({ code: 'cancelled' });
    await expect(readAll('/plain', { signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled',
    });
  });

  it('sends the account that comes in front of the server', async () => {
    for await (const text of readText(server.base.replace('//', '//us%20er:p%C3%A7@') + '/plain')) {
      expect(text).not.toBe('');
      break;
    }
    expect(Buffer.from(authorization?.split(' ')[1] ?? '', 'base64').toString()).toBe('us er:pç');
  });

  it('goes through the proxy when there is one', async () => {
    const paths: string[] = [];
    const proxy = await listen((request, response) => {
      paths.push(request.url ?? '');
      response.end('ok');
    });
    for await (const text of readText('http://a.example.com/x?y=1', {
      proxy: `${proxy.base}/t/`,
    })) {
      expect(text).toBe('ok');
    }
    expect(paths).toEqual(['/t/data/http%3A%2F%2Fa.example.com%2Fx%3Fy%3D1']);
    proxy.close();
  });

  it('does not take its own rest for the silence of the server', async () => {
    const rest = () => new Promise<void>((resolve) => setTimeout(resolve, 80));
    let text = '';
    for await (const piece of readText(`${server.base}/html`, { rest, patience: 40 }))
      text += piece;
    expect(text).not.toBe('');
  });

  it('refuses an answer that is not JSON', async () => {
    await expect(readJson(`${server.base}/html`)).rejects.toMatchObject({ code: 'format' });
  });
});

it.each([
  ['https://tv.example.com/a', 'http://tv.example.com/a', 1],
  ['https://tv.example.com/a', 'https://cdn.example.com/a', 0],
  // The user already knows about this one.
  ['http://tv.example.com/a', 'http://cdn.example.com/a', 0],
])('from %s to %s warns %i time(s)', async (address, url, times) => {
  const answer = new Response('{}');
  Object.defineProperty(answer, 'url', { value: url });
  vi.stubGlobal('fetch', () => Promise.resolve(answer));
  const onInsecure = vi.fn();
  await readJson(address, { onInsecure });
  vi.unstubAllGlobals();
  expect(onInsecure).toHaveBeenCalledTimes(times);
});

it('believes the proxy, which is the one that sees the way', async () => {
  const onInsecure = vi.fn();
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('{}')));
  await readJson('https://a.example.com', { proxy: 'http://127.0.0.1:1/x/', onInsecure });
  expect(onInsecure).not.toHaveBeenCalled();
  vi.stubGlobal('fetch', () =>
    Promise.resolve(new Response('{}', { headers: { 'X-Insecure': '1' } })),
  );
  await readJson('https://a.example.com', { proxy: 'http://127.0.0.1:1/x/', onInsecure });
  vi.unstubAllGlobals();
  expect(onInsecure).toHaveBeenCalledOnce();
});
