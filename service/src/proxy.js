'use strict';

const crypto = require('crypto');
const http = require('http');
const { URL } = require('url');
const requests = require('./requests');

const MAX_PLAYLIST_BYTES = 1024 * 1024;
const MAX_PLAYLIST_LINES = 20000;
const FORWARDED = ['content-type', 'content-length', 'content-range', 'accept-ranges'];

/** Points every address in an HLS playlist back to the proxy. */
function rewritePlaylist(text, base, toProxy) {
  const rewrite = (address) => {
    let url;
    try {
      url = new URL(address, base);
    } catch (error) {
      return address;
    }
    return /^https?:$/.test(url.protocol) ? toProxy(url.href) : address;
  };
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => {
      if (line.trim() === '') return line;
      if (line[0] !== '#') return rewrite(line.trim());
      return line.replace(/URI="([^"]+)"/g, (match, address) => 'URI="' + rewrite(address) + '"');
    })
    .join('\n');
}

function isPlaylist(upstream, url) {
  const type = upstream.headers['content-type'] || '';
  return /mpegurl/i.test(type) || /\.m3u8$/i.test(new URL(url).pathname);
}

/** Resolves with the whole playlist, or rejects if it is cut or too large. */
function readPlaylist(upstream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    upstream.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_PLAYLIST_BYTES) reject(new Error('too-large'));
      else chunks.push(chunk);
    });
    upstream.on('aborted', () => reject(new Error('cut')));
    upstream.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.split('\n').length > MAX_PLAYLIST_LINES) reject(new Error('too-large'));
      else resolve(text);
    });
  });
}

/**
 * Loopback proxy that adds the profile's User-Agent, which <video> cannot
 * send. The random token keeps other local programs out.
 */
function createProxy(options) {
  const token = crypto.randomBytes(16).toString('hex');
  const sockets = new Set();
  let port;
  let closed = false;

  /** For what a playlist asks for: no closer to the TV than its own server. */
  const toProxy = (limit) => (address) =>
    'http://127.0.0.1:' + port + '/' + token + '/' + limit + '/' + encodeURIComponent(address);

  function fail(response, status) {
    if (!response.headersSent) response.writeHead(status);
    response.end();
  }

  const server = http.createServer((request, response) => {
    const parts = request.url.split('/');
    // "/token/data/address" gives the answer as it is. A list of channels
    // looks like an HLS playlist, but must be neither rewritten nor limited.
    const untouched = parts.length === 4 && parts[2] === 'data';
    const limited = parts.length === 4 && /^[012]$/.test(parts[2]);
    const limit = limited ? Number(parts[2]) : undefined;
    if (untouched || limited) parts.splice(2, 1);
    // The format comes first: timingSafeEqual throws on different lengths.
    const known =
      parts.length === 3 &&
      /^[0-9a-f]{32}$/.test(parts[1]) &&
      crypto.timingSafeEqual(Buffer.from(parts[1]), Buffer.from(token));
    if (!known || (request.method !== 'GET' && request.method !== 'HEAD')) {
      fail(response, 403);
      return;
    }
    let address;
    try {
      address = decodeURIComponent(parts[2]);
    } catch (error) {
      fail(response, 400);
      return;
    }

    let upstream = null;
    let gone = false;
    response.on('close', () => {
      gone = true;
      if (upstream) upstream.destroy();
    });
    const open = (headers) =>
      requests.open(address, Object.assign({ 'User-Agent': options.userAgent }, headers), limit);
    const { range } = request.headers;

    const answer = (result) => {
      upstream = result.response;
      upstream.on('error', () => response.destroy());
      if (gone) {
        upstream.destroy();
        return null;
      }
      const forwarded = { 'Access-Control-Allow-Origin': '*' };
      if (result.insecure) {
        forwarded['X-Insecure'] = '1';
        forwarded['Access-Control-Expose-Headers'] = 'X-Insecure';
      }
      const playlist = !untouched && isPlaylist(upstream, result.url);
      if (playlist && upstream.statusCode === 206) {
        // Part of a playlist cannot be rewritten: asks for all of it.
        upstream.destroy();
        return open({}).then(answer);
      }
      const rewritten = playlist && upstream.statusCode === 200;
      if (!rewritten) {
        FORWARDED.forEach((name) => {
          if (upstream.headers[name]) forwarded[name] = upstream.headers[name];
        });
      } else {
        forwarded['Content-Type'] = 'application/vnd.apple.mpegurl';
      }
      if (request.method === 'HEAD') {
        response.writeHead(upstream.statusCode, forwarded);
        response.end();
        upstream.destroy();
        return null;
      }
      if (!rewritten) {
        response.writeHead(upstream.statusCode, forwarded);
        // Without this, a cut stream would look like a normal end.
        upstream.on('aborted', () => response.destroy());
        upstream.pipe(response);
        return null;
      }
      return readPlaylist(upstream).then((text) => {
        const body = rewritePlaylist(text, result.url, toProxy(result.reached));
        response.writeHead(200, forwarded);
        response.end(body);
      });
    };

    open(range ? { Range: range } : {})
      .then(answer)
      .catch(() => {
        if (upstream) upstream.destroy();
        fail(response, 502);
      });
  });
  server.setTimeout(0);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  return {
    /** Resolves with the prefix to put before an encoded address. */
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          if (closed) {
            server.close();
            return;
          }
          port = server.address().port;
          resolve('http://127.0.0.1:' + port + '/' + token + '/');
        });
      }),
    close() {
      closed = true;
      server.close();
      sockets.forEach((socket) => socket.destroy());
    },
  };
}

module.exports = { createProxy, rewritePlaylist };
