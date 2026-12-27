'use strict';

const crypto = require('crypto');
const http = require('http');
const nacl = require('tweetnacl');

const LIMITS = {
  pinLifetime: 5 * 60 * 1000,
  sessionLifetime: 15 * 60 * 1000,
  errorsPerPin: 5,
  errorsPerSession: 15,
  firstWait: 500,
  longestWait: 8000,
  bodyBytes: 64 * 1024,
  connections: 32,
};

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  // With no-referrer, older browsers send "Origin: null" and are refused.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

/** Unbiased, unlike the remainder of a random number. */
function randomPin() {
  const limit = Math.floor(0x100000000 / 1e6) * 1e6;
  let value;
  do {
    value = crypto.randomBytes(4).readUInt32BE(0);
  } while (value >= limit);
  return String(value % 1e6).padStart(6, '0');
}

function samePin(received, expected) {
  if (typeof received !== 'string' || !/^\d{6}$/.test(received)) return false;
  return crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}

function decode(value, length) {
  if (typeof value !== 'string') return null;
  const bytes = new Uint8Array(Buffer.from(value, 'base64'));
  if (length && bytes.length !== length) return null;
  return bytes;
}

/**
 * One pairing session. The page encrypts the PIN and the data to a key that
 * lives only as long as the session. This stops passive listeners, but not
 * someone who can change the page on the way.
 *
 * @param {object} options
 * @param {Object<string, {type: string, body: string|Buffer}>} options.files
 * @param {(event: object) => void} options.onEvent
 * @param {(data: *) => object|null} [options.validate] Clean data, or null to refuse it.
 */
function createPairing(options) {
  const limits = Object.assign({}, LIMITS, options.limits);
  const files = options.files;
  const onEvent = options.onEvent;
  const validate = options.validate || ((data) => data);
  const keys = nacl.box.keyPair();
  const id = crypto.randomBytes(16).toString('hex');

  let pin;
  let pinTimer;
  let pinErrors = 0;
  let sessionErrors = 0;
  let waitUntil = 0;
  let closed = false;
  let port;
  const sockets = new Set();

  function newPin() {
    clearTimeout(pinTimer);
    pin = randomPin();
    pinErrors = 0;
    pinTimer = setTimeout(newPin, limits.pinLifetime);
    onEvent({ type: 'pin', pin });
  }

  function close(reason) {
    if (closed) return;
    closed = true;
    clearTimeout(pinTimer);
    clearTimeout(sessionTimer);
    server.close();
    // Lets the last answer leave before the connections end.
    setTimeout(() => sockets.forEach((socket) => socket.destroy()), 500);
    onEvent({ type: 'closed', reason });
  }

  function send(response, status, body) {
    response.writeHead(
      status,
      Object.assign({ 'Content-Type': 'application/json' }, SECURITY_HEADERS),
    );
    response.end(JSON.stringify(body));
  }

  function wrongPin(response) {
    pinErrors += 1;
    sessionErrors += 1;
    if (sessionErrors >= limits.errorsPerSession) {
      send(response, 403, { error: 'closed' });
      close('attempts');
      return;
    }
    const wait = Math.min(limits.firstWait * Math.pow(2, sessionErrors - 1), limits.longestWait);
    waitUntil = Date.now() + wait;
    if (pinErrors >= limits.errorsPerPin) newPin();
    send(response, 403, { error: 'pin', wait });
  }

  function open(message) {
    const publicKey = decode(message.publicKey, nacl.box.publicKeyLength);
    const nonce = decode(message.nonce, nacl.box.nonceLength);
    const box = decode(message.box);
    if (!publicKey || !nonce || !box) return null;
    const plain = nacl.box.open(box, nonce, publicKey, keys.secretKey);
    if (!plain) return null;
    try {
      return JSON.parse(Buffer.from(plain).toString('utf8'));
    } catch (error) {
      return null;
    }
  }

  function submit(body, response) {
    if (closed) return send(response, 410, { error: 'closed' });
    if (Date.now() < waitUntil) {
      return send(response, 429, { error: 'wait', wait: waitUntil - Date.now() });
    }
    let message;
    try {
      message = JSON.parse(body);
    } catch (error) {
      return send(response, 400, { error: 'invalid' });
    }
    if (!message || message.id !== id) return send(response, 410, { error: 'closed' });
    const content = open(message);
    if (!content || typeof content !== 'object') return send(response, 400, { error: 'invalid' });
    if (!samePin(content.pin, pin)) return wrongPin(response);
    const data = validate(content.data);
    if (!data) return send(response, 400, { error: 'invalid' });
    send(response, 200, { ok: true });
    onEvent({ type: 'received', data });
    return close('received');
  }

  function receive(request, response) {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limits.bodyBytes) {
        if (!response.headersSent) send(response, 413, { error: 'size' });
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!response.headersSent) submit(Buffer.concat(chunks).toString('utf8'), response);
    });
  }

  /** Refuses names that point to the TV (DNS rebinding): only its own address. */
  function isOwnHost(request) {
    // A socket that has just been destroyed has no address any more.
    const address = (request.socket.localAddress || '').replace(/^::ffff:/, '');
    return request.headers.host === address + ':' + port;
  }

  const server = http.createServer((request, response) => {
    if (!isOwnHost(request)) return send(response, 403, { error: 'host' });
    if (request.method === 'GET') {
      if (request.url === '/session') {
        return send(response, 200, {
          id,
          publicKey: Buffer.from(keys.publicKey).toString('base64'),
        });
      }
      const file = Object.prototype.hasOwnProperty.call(files, request.url) && files[request.url];
      if (!file) return send(response, 404, { error: 'not-found' });
      if (request.url === '/') onEvent({ type: 'visit' });
      response.writeHead(200, Object.assign({ 'Content-Type': file.type }, SECURITY_HEADERS));
      return response.end(file.body);
    }
    if (request.method !== 'POST' || request.url !== '/submit') {
      return send(response, 405, { error: 'method' });
    }
    if (request.headers.origin !== 'http://' + request.headers.host) {
      return send(response, 403, { error: 'origin' });
    }
    if (!/^application\/json\b/.test(request.headers['content-type'] || '')) {
      return send(response, 415, { error: 'type' });
    }
    return receive(request, response);
  });
  server.setTimeout(20 * 1000);
  server.maxConnections = limits.connections;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  const sessionTimer = setTimeout(() => close('time'), limits.sessionLifetime);

  return {
    /** Resolves with the port. Tries fixed ports first, so that the address is short. */
    listen(ports) {
      const candidates = ports.slice();
      return new Promise((resolve, reject) => {
        const attempt = () => {
          const next = candidates.length > 0 ? candidates.shift() : 0;
          const retry = (error) => {
            server.removeListener('listening', ready);
            if (next !== 0) attempt();
            else reject(error);
          };
          const ready = () => {
            server.removeListener('error', retry);
            if (closed) {
              server.close();
              return;
            }
            port = server.address().port;
            newPin();
            resolve(port);
          };
          server.once('error', retry);
          server.once('listening', ready);
          server.listen(next, '0.0.0.0');
        };
        attempt();
      });
    },
    close,
  };
}

module.exports = { createPairing };
