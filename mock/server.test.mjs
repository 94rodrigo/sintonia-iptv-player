import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMockServer, livePlaylist, REQUIRED_USER_AGENT } from './server.mjs';

const mediaDir = mkdtempSync(path.join(tmpdir(), 'sintonia-mock-'));
const onReport = vi.fn();
const server = createMockServer({ mediaDir, onReport });
let base;

beforeAll(async () => {
  writeFileSync(path.join(mediaDir, 'avc.mp4'), '0123456789');
  writeFileSync(path.join(mediaDir, 'live.ts'), Buffer.alloc(188 * 100, 0x47));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => {
  server.close();
  rmSync(mediaDir, { recursive: true });
});

describe('livePlaylist', () => {
  it('slides one segment every four seconds', () => {
    expect(livePlaylist(0)).toContain('MEDIA-SEQUENCE:0');
    expect(livePlaylist(9)).toContain('MEDIA-SEQUENCE:2');
  });

  it('counts a discontinuity only after it leaves the window', () => {
    // Segment 15 is the first of the second loop, so its tag comes before it.
    expect(livePlaylist(15 * 4)).toMatch(/DISCONTINUITY-SEQUENCE:0\n#EXT-X-DISCONTINUITY\n/);
    expect(livePlaylist(16 * 4)).toContain('DISCONTINUITY-SEQUENCE:1');
    expect(livePlaylist(16 * 4)).not.toContain('#EXT-X-DISCONTINUITY\n');
    expect(livePlaylist(30 * 4)).toMatch(/DISCONTINUITY-SEQUENCE:1\n#EXT-X-DISCONTINUITY\n/);
  });
});

describe('server', () => {
  it.each([
    ['bytes=2-4', 206, '234', 'bytes 2-4/10'],
    ['bytes=7-', 206, '789', 'bytes 7-9/10'],
    ['bytes=-2', 206, '89', 'bytes 8-9/10'],
    ['bytes=20-', 416, '', 'bytes */10'],
    ['', 200, '0123456789', null],
  ])('answers the range "%s"', async (range, status, body, contentRange) => {
    const response = await fetch(`${base}/avc.mp4`, { headers: range ? { Range: range } : {} });
    expect(response.status).toBe(status);
    expect(await response.text()).toBe(body);
    expect(response.headers.get('content-range')).toBe(contentRange);
  });

  it('requires the User-Agent only on /ua/', async () => {
    expect((await fetch(`${base}/ua/avc.mp4`)).status).toBe(403);
    const headers = { 'User-Agent': REQUIRED_USER_AGENT };
    expect((await fetch(`${base}/ua/avc.mp4`, { headers })).status).toBe(200);
  });

  it('redirects and does not leave the media folder', async () => {
    const response = await fetch(`${base}/redirect/redirect/avc.mp4`);
    expect(response.url).toBe(`${base}/avc.mp4`);
    expect((await fetch(`${base}/..%2Fsecret.mp4`)).status).toBe(404);
  });

  it('generates a list of the requested size', async () => {
    const text = await (await fetch(`${base}/list.m3u?count=1200`)).text();
    expect(text.match(/#EXTINF/g)).toHaveLength(1200);
  });

  it('survives malformed requests and empty files', async () => {
    writeFileSync(path.join(mediaDir, 'empty.mp4'), '');
    expect((await fetch(`${base}/empty.mp4`)).status).toBe(200);
    const status = await new Promise((resolve, reject) => {
      const { port } = server.address();
      http
        .get({ host: '127.0.0.1', port, path: '//' }, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
        .on('error', reject);
    });
    expect(status).toBe(400);
  });

  it('answers HEAD on the endless stream', async () => {
    writeFileSync(path.join(mediaDir, 'live.ts'), Buffer.alloc(1880, 0x47));
    const response = await fetch(`${base}/live/demo/demo/1.ts`, { method: 'HEAD' });
    expect(response.headers.get('content-type')).toBe('video/mp2t');
  });

  it('demands the token for reports and probes', async () => {
    const guarded = createMockServer({ mediaDir, token: 'secret' });
    await new Promise((resolve) => guarded.listen(0, '127.0.0.1', resolve));
    const { port } = guarded.address();
    const open = (route) => fetch(`http://127.0.0.1:${port}${route}`);
    expect((await open(`/probe?port=${port}`)).status).toBe(403);
    expect((await open('/probe?port=22&token=secret')).status).toBe(400);
    const answer = await (await open(`/probe?port=${port}&token=secret`)).json();
    expect(answer.result).toBe('abriu (HTTP 404)');
    const report = { method: 'POST', body: '{"results":[]}' };
    expect((await fetch(`http://127.0.0.1:${port}/report`, report)).status).toBe(403);
    guarded.close();
  });

  it('receives reports and refuses invalid ones', async () => {
    const post = (body) => fetch(`${base}/report`, { method: 'POST', body });
    expect((await post('{"results":[]}')).status).toBe(204);
    expect(onReport).toHaveBeenCalledWith({ results: [] });
    expect((await post('{')).status).toBe(400);
    onReport.mockClear();
    expect((await post('{}')).status).toBe(400);
    expect((await post('{"results":[{"id":1}]}')).status).toBe(400);
    expect(onReport).not.toHaveBeenCalled();
  });

  it.each(['bytes=-0', 'bytes=10-', 'bytes=5-2'])('refuses the range "%s"', async (range) => {
    const response = await fetch(`${base}/avc.mp4`, { headers: { Range: range } });
    expect(response.status).toBe(416);
  });

  it('answers HEAD with the size and no body', async () => {
    const response = await fetch(`${base}/avc.mp4`, { method: 'HEAD' });
    expect(response.headers.get('content-length')).toBe('10');
    expect(await response.text()).toBe('');
  });

  it.each(['abc', '-5', ''])('generates an empty list for the count "%s"', async (count) => {
    const response = await fetch(`${base}/list.m3u?count=${count}`);
    expect(await response.text()).toBe(`#EXTM3U url-tvg="${base}/guide.xml?channels=0"\n`);
  });

  it('refuses reports that are too large and keeps working', async () => {
    const calls = onReport.mock.calls.length;
    const status = await new Promise((resolve) => {
      const request = http.request(`${base}/report`, { method: 'POST' }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', (error) => resolve(error.code));
      request.end(Buffer.alloc(3 * 1024 * 1024, 'x'));
    });
    expect(status).toBe(413);
    expect(onReport.mock.calls.length).toBe(calls);
    expect((await fetch(`${base}/cors`)).status).toBe(200);
  });

  it('survives a report cut halfway', async () => {
    const calls = onReport.mock.calls.length;
    await new Promise((resolve) => {
      const request = http.request(`${base}/report`, {
        method: 'POST',
        headers: { 'Content-Length': 500 },
      });
      request.on('error', () => {});
      request.on('close', resolve);
      request.write('{"results":[');
      setTimeout(() => request.destroy(), 30);
    });
    expect(onReport.mock.calls.length).toBe(calls);
    expect((await fetch(`${base}/cors`)).status).toBe(200);
  });

  it('plays each special channel its own way', async () => {
    const open = (route) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 500);
      return fetch(`${base}${route}`, { signal: controller.signal });
    };
    const panel = '/panel/20-0-0/live/demo/demo';
    writeFileSync(path.join(mediaDir, 'live-two-audios.ts'), Buffer.alloc(1880, 0x47));
    expect((await open(`${panel}/4.ts`)).status).toBe(200);
    expect((await open(`${panel}/5.ts`)).status).toBe(404);
    await expect(open('/live/demo/demo/6.m3u8')).rejects.toThrow();
    expect((await (await open('/live/demo/demo/7.ts')).arrayBuffer()).byteLength).toBe(200_000);
    expect((await open('/live/busy/demo/1.ts')).status).toBe(403);
    const names = await (await open('/list.m3u?count=100')).text();
    expect(names).toContain(',Fora do ar\n');
    const query = 'username=demo&password=demo&action=get_live_streams';
    const items = await (await open(`/panel/20-0-0/player_api.php?${query}`)).json();
    expect(items.find(({ name }) => name === 'Fora do ar').stream_id).toBe(5);
  });

  it('sends HLS from the panel, with one or two languages', async () => {
    const one = await fetch(`${base}/panel/20-0-0/live/demo/demo/1.m3u8`);
    expect(one.url).toBe(`${base}/hls/live.m3u8`);
    expect(await one.text()).toMatch(/\n\d+\.ts\n/);
    const two = await (await fetch(`${base}/panel/20-0-0/live/demo/demo/4.m3u8`)).text();
    expect(two).toContain('LANGUAGE="eng"');
    expect(await (await fetch(`${base}/hls/live-eng.m3u8`)).text()).toMatch(/\neng-\d+\.ts\n/);
  });

  it('keeps the User-Agent route in the addresses of the list', async () => {
    const headers = { 'User-Agent': REQUIRED_USER_AGENT };
    const text = await (await fetch(`${base}/ua/list.m3u?count=10`, { headers })).text();
    expect(text).toContain(`${base}/ua/live/demo/demo/1.ts`);
  });

  it('sends one file as every channel for a browser without the codecs', async () => {
    const other = createMockServer({ mediaDir, liveFile: 'avc.mp4' });
    await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${other.address().port}/live/demo/demo/1.m3u8`;
    expect(await (await fetch(address)).text()).toBe('0123456789');
    other.close();
  });

  it('repeats the live file until the player leaves', async () => {
    const response = await fetch(`${base}/live/demo/demo/1.ts`);
    const reader = response.body.getReader();
    let size = 0;
    while (size <= 188 * 100) {
      const { value, done } = await reader.read();
      expect(done).toBe(false);
      expect(value.every((byte) => byte === 0x47)).toBe(true);
      size += value.length;
    }
    await reader.cancel();
    expect((await fetch(`${base}/cors`)).status).toBe(200);
  });
});
