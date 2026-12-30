import { createReadStream, openSync, readSync, statSync, closeSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { answerAsProvider } from './provider.mjs';

/** User-Agent that the /ua/ routes require, as some providers do. */
export const REQUIRED_USER_AGENT = 'SintoniaTest/1.0';
export const LIVE_BYTES_PER_SECOND = 500_000;

const SEGMENT_SECONDS = 4;
const SEGMENTS = 15;
const WINDOW = 5;
const MAX_REPORT_BYTES = 2 * 1024 * 1024;
const TYPES = {
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.ts': 'video/mp2t',
  '.webm': 'video/webm',
  '.m3u8': 'application/vnd.apple.mpegurl',
};

/** Sliding window over the same 60 s, with a discontinuity at each loop. */
export function livePlaylist(elapsedSeconds, prefix = '') {
  const first = Math.floor(elapsedSeconds / SEGMENT_SECONDS);
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
    `#EXT-X-MEDIA-SEQUENCE:${first}`,
    `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.max(0, Math.floor((first - 1) / SEGMENTS))}`,
  ];
  for (let index = first; index < first + WINDOW; index += 1) {
    if (index > 0 && index % SEGMENTS === 0) lines.push('#EXT-X-DISCONTINUITY');
    lines.push(`#EXTINF:${SEGMENT_SECONDS}.0,`, `${prefix}${index % SEGMENTS}.ts`);
  }
  return `${lines.join('\n')}\n`;
}

function sendFile(request, response, file) {
  let size;
  try {
    ({ size } = statSync(file));
  } catch {
    response.writeHead(404).end();
    return;
  }
  const headers = {
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
  if (size === 0) {
    response.writeHead(200, { ...headers, 'Content-Length': 0 }).end();
    return;
  }
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end) {
      response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  response.writeHead(headers['Content-Range'] ? 206 : 200, {
    ...headers,
    'Content-Length': end - start + 1,
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  const stream = createReadStream(file, { start, end });
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

/** Endless MPEG-TS at real-time speed, as Xtream servers send it. */
function sendLiveStream(request, response, file) {
  let descriptor;
  try {
    descriptor = openSync(file, 'r');
  } catch {
    response.writeHead(404).end();
    return;
  }
  const { size } = statSync(file);
  const headers = { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' };
  if (request.method === 'HEAD') {
    closeSync(descriptor);
    response.writeHead(200, headers).end();
    return;
  }
  const chunkSize = Math.floor(LIVE_BYTES_PER_SECOND / 10 / 188) * 188;
  let position = 0;
  let paused = false;
  response.writeHead(200, headers);
  const send = (bytes) => {
    const buffer = Buffer.alloc(bytes);
    const read = readSync(descriptor, buffer, 0, bytes, position);
    position = position + read >= size ? 0 : position + read;
    paused = !response.write(buffer.subarray(0, read));
  };
  // Real servers send a burst first so that playback starts quickly.
  send(chunkSize * 20);
  const timer = setInterval(() => {
    if (!paused) send(chunkSize);
  }, 100);
  response.on('drain', () => (paused = false));
  response.on('close', () => {
    clearInterval(timer);
    closeSync(descriptor);
  });
}

/** One picture and two languages, each in a playlist of its own. */
const TWO_AUDIOS = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Português",LANGUAGE="por",DEFAULT=YES,AUTOSELECT=YES,URI="live-por.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="eng",DEFAULT=NO,AUTOSELECT=YES,URI="live-eng.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=3500000,CODECS="avc1.640029,mp4a.40.2",AUDIO="a"',
  'live-video.m3u8',
  '',
].join('\n');

const isResult = (value) =>
  typeof value === 'object' &&
  value !== null &&
  ['id', 'label', 'status', 'detail'].every((key) => typeof value[key] === 'string');

/**
 * Tries to open a port of the device that asked, and of no other. Tells a TV
 * that refuses connections from a phone that is isolated by the Wi-Fi.
 */
function probe(address, port, onResult) {
  const request = http.get({ host: address, port, path: '/', timeout: 5000 }, (response) => {
    response.resume();
    onResult(`abriu (HTTP ${response.statusCode})`);
  });
  request.on('timeout', () => request.destroy(new Error('sem resposta em 5 s')));
  request.on('error', (error) => onResult(`não abriu (${error.code ?? error.message})`));
}

function receiveReport(request, response, onReport) {
  const chunks = [];
  let size = 0;
  request.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_REPORT_BYTES) {
      // The rest is read and dropped: hanging up would lose this answer.
      if (!response.headersSent) response.writeHead(413).end();
      chunks.length = 0;
      return;
    }
    chunks.push(chunk);
  });
  request.on('end', () => {
    if (response.headersSent) return;
    try {
      const report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Array.isArray(report.results) || !report.results.every(isResult)) throw new Error();
      onReport(report);
      response.writeHead(204, { 'Access-Control-Allow-Origin': '*' }).end();
    } catch {
      response.writeHead(400).end();
    }
  });
}

export function createMockServer({
  mediaDir,
  /** File to send as every channel, for a browser that cannot play the real ones. */
  liveFile = '',
  /** Needed to send reports and to ask for a probe. */
  token = '',
  onReport = () => {},
  onRequest = () => {},
  now = Date.now,
}) {
  const started = now();

  /** A channel, by its number. Some of them are SPECIAL_CHANNELS. */
  const channel = (request, response, { username, id, type }) => {
    if (username === 'busy') response.writeHead(403).end();
    else if (id === 5) response.writeHead(404).end();
    else if (id === 6) request.on('close', () => response.destroy());
    else if (id === 7) {
      response.writeHead(200, { 'Content-Type': TYPES['.ts'] }).end(Buffer.alloc(200_000, 0x47));
    } else if (liveFile) sendFile(request, response, path.join(mediaDir, liveFile));
    else if (type === 'm3u8') {
      const playlist = id === 4 ? '/hls/two-audios.m3u8' : '/hls/live.m3u8';
      response.writeHead(302, { Location: playlist }).end();
    } else {
      if (id === 8) setTimeout(() => response.destroy(), 20_000).unref();
      const file = id === 4 ? 'live-two-audios.ts' : 'live.ts';
      sendLiveStream(request, response, path.join(mediaDir, file));
    }
  };

  /** A film or an episode, by its identifier. Some of them are SPECIAL_MOVIES. */
  const film = (request, response, { id, type }) => {
    if (id === 500_002) response.writeHead(404).end();
    else if (id === 500_004) {
      response.writeHead(200, { 'Content-Type': TYPES['.mp4'] }).end(Buffer.alloc(200_000, 0x47));
    } else sendFile(request, response, path.join(mediaDir, liveFile || `film.${type}`));
  };

  const media = (request, response, route) => {
    const live = /^\/hls\/live(-(video|por|eng))?\.m3u8$/.exec(route);
    const stream = /^(?:\/panel\/[\d-]+)?\/live\/(\w+)\/demo\/(\d+)\.(ts|m3u8)$/.exec(route);
    const title = /^(?:\/panel\/[\d-]+)?\/(?:movie|series)\/\w+\/demo\/(\d+)\.(mp4|mkv)$/.exec(
      route,
    );
    if (title) film(request, response, { id: Number(title[1]), type: title[2] });
    else if (stream) {
      channel(request, response, { username: stream[1], id: Number(stream[2]), type: stream[3] });
    } else if (live || route === '/hls/two-audios.m3u8') {
      response.writeHead(200, { 'Content-Type': TYPES['.m3u8'], 'Cache-Control': 'no-store' });
      const prefix = live?.[2] ? `${live[2]}-` : '';
      response.end(live ? livePlaylist((now() - started) / 1000, prefix) : TWO_AUDIOS);
    } else if (/^\/(hls\/)?[a-z0-9-]+\.(mp4|mkv|ts|m3u8)$/.test(route)) {
      sendFile(request, response, path.join(mediaDir, route));
    } else {
      response.writeHead(404).end();
    }
  };

  const sendJson = (response, body, headers = {}) => {
    response.writeHead(200, { 'Content-Type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  };

  const server = http.createServer((request, response) => {
    onRequest(request);
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      response.writeHead(400).end();
      return;
    }
    const { pathname, searchParams } = url;
    /** Playable files, or what a provider of lists would send. */
    const answer = (route, prefix = '') => {
      const base = `http://${request.headers.host}${prefix}`;
      const asked = { pathname: route, searchParams, base, now: now() };
      if (!answerAsProvider(response, asked)) media(request, response, route);
    };
    const isProbe = pathname === '/probe';
    if ((isProbe || pathname === '/report') && (searchParams.get('token') ?? '') !== token) {
      response.writeHead(403).end();
    } else if (isProbe) {
      const port = Number(searchParams.get('port'));
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        response.writeHead(400).end();
        return;
      }
      probe(request.socket.remoteAddress.replace(/^::ffff:/, ''), port, (result) =>
        sendJson(response, { result }, { 'Access-Control-Allow-Origin': '*' }),
      );
    } else if (request.method === 'POST' && pathname === '/report') {
      receiveReport(request, response, onReport);
    } else if (request.method === 'OPTIONS') {
      // No CORS on purpose, like most providers. Shows whether the TV asks.
      response.writeHead(405).end();
    } else if (pathname === '/nocors') {
      sendJson(response, { user_info: { auth: 1, status: 'Active' } });
    } else if (pathname === '/cors') {
      sendJson(response, { ok: true }, { 'Access-Control-Allow-Origin': '*' });
    } else if (pathname === '/echo') {
      sendJson(response, { headers: request.headers }, { 'Access-Control-Allow-Origin': '*' });
    } else if (pathname.startsWith('/redirect/')) {
      response.writeHead(302, { Location: pathname.slice('/redirect'.length) }).end();
    } else if (pathname.startsWith('/ua/')) {
      if (request.headers['user-agent'] !== REQUIRED_USER_AGENT) response.writeHead(403).end();
      else answer(pathname.slice('/ua'.length), '/ua');
    } else {
      answer(pathname);
    }
  });
  return server;
}
