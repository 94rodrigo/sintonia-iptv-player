'use strict';

const crypto = require('crypto');
const http = require('http');
const { URL } = require('url');
const requests = require('./requests');

const MAX_PLAYLIST_BYTES = 1024 * 1024;
const MAX_PLAYLIST_LINES = 20000;
/** Does not jump when the TV sets its clock. */
const uptime = () => {
  const [seconds, nanoseconds] = process.hrtime();
  return seconds * 1000 + nanoseconds / 1e6;
};
/** How a playlist begins, with or without the mark that some files have. */
const PLAYLIST_STARTS = ['#EXT', '\xEF\xBB\xBF#EXT'];
/** The app that opened it may have ended without a goodbye. */
const IDLE = 30 * 60 * 1000;
const PLAYLIST_TYPE = 'application/vnd.apple.mpegurl';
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

/** What says that it is a playlist, besides its first bytes. */
function isNamedPlaylist(upstream, url) {
  const type = upstream.headers['content-type'] || '';
  return /mpegurl/i.test(type) || /\.m3u8$/i.test(new URL(url).pathname);
}

/**
 * Reads how an answer begins. Many servers send a playlist with the type of
 * something else, and its addresses have to be limited all the same.
 */
function readHead(upstream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    // The end may come between this and whoever reads the rest.
    const start = { head: null, ended: false, isPlaylist: false };
    const finish = () => {
      upstream.removeListener('data', onData);
      upstream.pause();
      start.head = Buffer.concat(chunks);
      resolve(start);
    };
    const onData = (chunk) => {
      chunks.push(chunk);
      const text = Buffer.concat(chunks).toString('latin1', 0, 7);
      start.isPlaylist = PLAYLIST_STARTS.some((mark) => text.startsWith(mark));
      // A video goes on at its first byte, which is another one.
      const isDoubtful = PLAYLIST_STARTS.some((mark) => mark.startsWith(text));
      if (start.isPlaylist || !isDoubtful) finish();
    };
    upstream.on('data', onData);
    upstream.on('end', () => {
      start.ended = true;
      if (!start.head) finish();
    });
    upstream.on('aborted', () => reject(new Error('cut')));
  });
}

/** Resolves with the whole playlist, or rejects if it is cut or too large. */
function readPlaylist(upstream, { head, ended }) {
  return new Promise((resolve, reject) => {
    const chunks = [head];
    let size = head.length;
    const finish = () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.split('\n').length > MAX_PLAYLIST_LINES) reject(new Error('too-large'));
      else resolve(text);
    };
    if (ended) {
      finish();
      return;
    }
    upstream.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_PLAYLIST_BYTES) reject(new Error('too-large'));
      else chunks.push(chunk);
    });
    upstream.on('aborted', () => reject(new Error('cut')));
    upstream.on('end', finish);
    upstream.resume();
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
  let lastUse = uptime();

  /** For what a playlist asks for: no closer to the TV than its own server. */
  const toProxy = (limit) => (address) =>
    'http://127.0.0.1:' + port + '/' + token + '/' + limit + '/' + encodeURIComponent(address);

  function fail(response, status) {
    if (!response.headersSent) response.writeHead(status);
    response.end();
  }

  const server = http.createServer((request, response) => {
    lastUse = uptime();
    const parts = request.url.split('/');
    // "/token/data/address" gives the answer as it is. A list of channels
    // looks like an HLS playlist, but must be neither rewritten nor limited.
    const untouched = parts.length > 3 && parts[2] === 'data';
    if (untouched) parts.splice(2, 1);
    // "/token/0/address" does not go closer to the TV than the internet.
    const limited = parts.length === 4 && /^[012]$/.test(parts[2]);
    const limit = limited ? Number(parts[2]) : undefined;
    if (limited) parts.splice(2, 1);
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

    let isWhole = !range;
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
      const forward = () => {
        FORWARDED.forEach((name) => {
          if (upstream.headers[name]) forwarded[name] = upstream.headers[name];
        });
        response.writeHead(upstream.statusCode, forwarded);
      };
      if (request.method === 'HEAD') {
        if (!untouched && upstream.statusCode === 200 && isNamedPlaylist(upstream, result.url)) {
          forwarded['Content-Type'] = PLAYLIST_TYPE;
          response.writeHead(200, forwarded);
        } else forward();
        response.end();
        upstream.destroy();
        return null;
      }
      if (untouched) {
        forward();
        // Without this, a cut stream would look like a normal end.
        upstream.on('aborted', () => response.destroy());
        upstream.pipe(response);
        return null;
      }
      return readHead(upstream).then((start) => {
        const playlist = start.isPlaylist || isNamedPlaylist(upstream, result.url);
        if (playlist && upstream.statusCode === 206) {
          // Part of a playlist cannot be rewritten: asks for all of it.
          upstream.destroy();
          if (isWhole) throw new Error('partial');
          isWhole = true;
          return open({}).then(answer);
        }
        // Whatever the success is called, the player would follow what is in it.
        if (playlist && upstream.statusCode >= 200 && upstream.statusCode < 300) {
          return readPlaylist(upstream, start).then((text) => {
            const body = rewritePlaylist(text, result.url, toProxy(result.reached));
            forwarded['Content-Type'] = PLAYLIST_TYPE;
            response.writeHead(200, forwarded);
            response.end(body);
          });
        }
        forward();
        if (start.ended) {
          response.end(start.head);
          return null;
        }
        upstream.on('aborted', () => response.destroy());
        response.write(start.head);
        upstream.pipe(response);
        return null;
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
  const idle = options.idle || IDLE;
  let watch;
  const rest = () => {
    if (sockets.size > 0) lastUse = uptime();
    if (uptime() - lastUse >= idle) options.onIdle();
    else {
      watch = setTimeout(rest, Math.min(idle, 60 * 1000));
      watch.unref();
    }
  };
  if (options.onIdle) rest();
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
      clearTimeout(watch);
      server.close();
      sockets.forEach((socket) => socket.destroy());
    },
  };
}

module.exports = { createProxy, rewritePlaylist };
