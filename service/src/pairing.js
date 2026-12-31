'use strict';

const crypto = require('crypto');
const http = require('http');
const nacl = require('tweetnacl');
const { readKey, readList } = require('./list');
const { createRelay } = require('./relay');

const LIMITS = {
  pinLifetime: 5 * 60 * 1000,
  sessionLifetime: 15 * 60 * 1000,
  // Each device has its own count, or one of them could shut out the others.
  errorsPerDevice: 5,
  errorsPerSession: 50,
  firstWait: 500,
  longestWait: 8000,
  bodyBytes: 64 * 1024,
  pieceBytes: 256 * 1024,
  // From the connection, or the last answer, to the end of the next request.
  requestTime: 20 * 1000,
  pieceTime: 60 * 1000,
  connections: 32,
  connectionsPerDevice: 8,
  farewell: 3000,
};

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  // With no-referrer, older browsers send "Origin: null" and are refused.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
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

/** Each piece of a file has its own number, and each file its own key. */
function pieceNonce(index) {
  const nonce = Buffer.alloc(nacl.secretbox.nonceLength);
  nonce.writeUInt32BE(index, nonce.length - 4);
  return new Uint8Array(nonce);
}

/**
 * One pairing session. The PIN connects one device, and is then spent: what
 * the device sends later is known by its key. Everything is encrypted to a key
 * that lives only as long as the session. This stops passive listeners, but
 * not someone who can change the page on the way.
 *
 * It goes through these states, which the page can ask for:
 * `code` → `filling` → `waiting` (for the user, at the TV) → `sending` (only
 * a file) → `done`.
 *
 * @param {object} options
 * @param {Object<string, {type: string, body: string|Buffer}>} options.files
 * @param {(event: object) => void} options.onEvent
 * @param {'list'|'file'|'key'} [options.asks] What the TV waits for. `key` takes
 * the key of a provider of subtitles, and nothing else.
 */
function createPairing(options) {
  const limits = Object.assign({}, LIMITS, options.limits);
  const { files, onEvent } = options;
  const isForKey = options.asks === 'key';
  const keys = nacl.box.keyPair();
  const id = crypto.randomBytes(16).toString('hex');

  let state = 'code';
  let rejected = false;
  let pin = null;
  let pinTimer;
  let sessionTimer;
  let closed = false;
  let port;
  /** The device that got the PIN right: its key, and the one they share. */
  let peer = null;
  const nonces = new Set();
  /** The list, or the key, that waits for the user. With the one that opens its file. */
  let list = null;
  let fileKey = null;
  /** The file on its way: `{ relay, received, next, last }`. */
  let upload = null;
  /** Errors and wait of each device. */
  const devices = new Map();
  let errors = 0;
  const sockets = new Map();

  function newPin() {
    clearTimeout(pinTimer);
    pin = randomPin();
    pinTimer = setTimeout(newPin, limits.pinLifetime);
    onEvent({ type: 'pin', pin });
  }

  function restartSession() {
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(() => close('time'), limits.sessionLifetime);
  }

  function close(reason) {
    if (closed) return;
    closed = true;
    clearTimeout(pinTimer);
    clearTimeout(sessionTimer);
    if (upload) upload.relay.close();
    const hangUp = () => sockets.forEach((device, socket) => socket.destroy());
    if (state === 'done') {
      // Lets the page learn that it all went well.
      setTimeout(() => {
        server.close();
        hangUp();
      }, limits.farewell);
    } else {
      server.close();
      // Lets the last answer leave before the connections end.
      setTimeout(hangUp, Math.min(500, limits.farewell));
    }
    onEvent({ type: 'closed', reason });
  }

  function send(response, status, body) {
    if (response.headersSent) return;
    response.writeHead(
      status,
      Object.assign({ 'Content-Type': 'application/json' }, SECURITY_HEADERS),
    );
    response.end(JSON.stringify(body));
  }

  /** A wrong PIN, or something that could not be opened. */
  function countError(device, response, error) {
    const known = devices.get(device) || { errors: 0, waitUntil: 0 };
    devices.set(device, known);
    known.errors += 1;
    errors += 1;
    if (errors >= limits.errorsPerSession) {
      send(response, 403, { error: 'closed' });
      close('attempts');
      return;
    }
    if (known.errors >= limits.errorsPerDevice) {
      send(response, 403, { error: 'blocked' });
      return;
    }
    const wait = Math.min(limits.firstWait * Math.pow(2, known.errors - 1), limits.longestWait);
    known.waitUntil = Date.now() + wait;
    send(response, 403, { error, wait, left: limits.errorsPerDevice - known.errors });
  }

  /** Answers a device that made too many mistakes. Returns whether it did. */
  function isHeld(device, response) {
    const known = devices.get(device);
    if (!known) return false;
    if (known.errors >= limits.errorsPerDevice) {
      send(response, 403, { error: 'blocked' });
      return true;
    }
    const wait = known.waitUntil - Date.now();
    if (wait <= 0) return false;
    send(response, 429, { error: 'wait', wait });
    return true;
  }

  /** Makes a device wait before the next message, without counting an error. */
  function slowDown(device) {
    const known = devices.get(device) || { errors: 0, waitUntil: 0 };
    devices.set(device, known);
    known.waitUntil = Math.max(known.waitUntil, Date.now() + limits.firstWait);
  }

  /**
   * What cannot be opened. Once the PIN is spent there is nothing to guess,
   * and counting it would let anyone end what the user already accepted.
   */
  function refuse(device, response) {
    if (!peer) return countError(device, response, 'invalid');
    slowDown(device);
    return send(response, 400, { error: 'invalid' });
  }

  function open(message, publicKey) {
    const nonce = decode(message.nonce, nacl.box.nonceLength);
    const box = decode(message.box);
    if (!publicKey || !nonce || !box) return null;
    const shared = peer ? peer.shared : nacl.box.before(publicKey, keys.secretKey);
    const plain = nacl.box.open.after(box, nonce, shared);
    if (!plain) return null;
    try {
      const content = JSON.parse(Buffer.from(plain).toString('utf8'));
      // The same bytes can be written in many ways, so the text is not enough.
      return content && typeof content === 'object'
        ? { content, shared, publicKey, nonce: Buffer.from(nonce).toString('hex') }
        : null;
    } catch (error) {
      return null;
    }
  }

  function connect({ content, shared, publicKey }, device, response) {
    // The same page again: the first answer was lost on the way.
    if (peer) return send(response, 200, { ok: true });
    if (!samePin(content.pin, pin)) return countError(device, response, 'pin');
    clearTimeout(pinTimer);
    pin = null;
    peer = { publicKey, shared };
    state = 'filling';
    restartSession();
    send(response, 200, { ok: true });
    return onEvent({ type: 'paired' });
  }

  function receive({ content, nonce }, device, response) {
    if (!peer) {
      slowDown(device);
      return send(response, 403, { error: 'unpaired' });
    }
    // A recording of an older message, sent again by someone else.
    const isRecording = nonces.has(nonce);
    nonces.add(nonce);
    const clean = isForKey ? readKey(content.value) : readList(content.list);
    const isFile = !isForKey && clean !== null && clean.type === 'file';
    const key = isFile ? decode(content.key, nacl.secretbox.keyLength) : null;
    if (!clean || (isFile && !key)) return send(response, 400, { error: 'invalid' });
    if (state !== 'filling') {
      // What the user sees at the TV does not change under their eyes. The page
      // only hears that all is well if it is what it sent.
      const isSame =
        JSON.stringify(clean) === JSON.stringify(list) &&
        (!isFile || Buffer.from(key).equals(Buffer.from(fileKey)));
      if (isSame) return send(response, 200, { ok: true });
      return send(response, 409, { error: state === 'waiting' ? 'waiting' : 'busy' });
    }
    if (isRecording) return send(response, 409, { error: 'busy' });
    list = clean;
    fileKey = key;
    state = 'waiting';
    rejected = false;
    restartSession();
    send(response, 200, { ok: true });
    return onEvent(isForKey ? { type: 'key', key: list } : { type: 'received', list });
  }

  function receiveMessage(body, device, response) {
    if (closed) return send(response, 410, { error: 'closed' });
    if (isHeld(device, response)) return undefined;
    let message = null;
    try {
      message = JSON.parse(body.toString('utf8'));
    } catch (error) {
      // Counted below.
    }
    if (!message || typeof message !== 'object') return refuse(device, response);
    // A page that was left open since another time.
    if (message.id !== id) return send(response, 410, { error: 'closed' });
    const publicKey = decode(message.publicKey, nacl.box.publicKeyLength);
    // Before opening it, which is the part that takes work.
    if (peer && (!publicKey || !Buffer.from(publicKey).equals(Buffer.from(peer.publicKey)))) {
      return send(response, 409, { error: 'taken' });
    }
    const opened = open(message, publicKey);
    if (!opened) return refuse(device, response);
    if (opened.content.type === 'pair') return connect(opened, device, response);
    if (opened.content.type === (isForKey ? 'key' : 'list')) {
      return receive(opened, device, response);
    }
    return refuse(device, response);
  }

  /** Pieces come one at a time. One sent again gets the answer of the first. */
  function receivePiece(body, index, device, response) {
    if (isHeld(device, response)) return undefined;
    const answer = (sent) =>
      sent.then(
        () => send(response, 200, { ok: true, received: upload.received }),
        () => send(response, 410, { error: 'closed' }),
      );
    if (upload && upload.last && index === upload.next - 1) return answer(upload.last);
    if (closed) return send(response, 410, { error: 'closed' });
    if (state !== 'sending' || index !== upload.next) return send(response, 409, { error: 'busy' });
    const piece = nacl.secretbox.open(new Uint8Array(body), pieceNonce(index), fileKey);
    if (!piece) return refuse(device, response);
    const received = upload.received + piece.length;
    if (piece.length === 0 || received > list.size) {
      return send(response, 400, { error: 'invalid' });
    }
    restartSession();
    upload.received = received;
    upload.next += 1;
    upload.last = upload.relay.push(Buffer.from(piece)).then(() => {
      if (received < list.size || closed) return;
      state = 'done';
      upload.relay.end();
    });
    return answer(upload.last);
  }

  /** Reads a body up to a limit. */
  function read(request, response, limit, done) {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        send(response, 413, { error: 'size' });
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!response.headersSent) done(Buffer.concat(chunks));
    });
  }

  /** Refuses names that point to the TV (DNS rebinding): only its own address. */
  function isOwnHost(request) {
    // A socket that has just been destroyed has no address any more.
    const address = (request.socket.localAddress || '').replace(/^::ffff:/, '');
    return request.headers.host === address + ':' + port;
  }

  function answerGet(request, response) {
    if (request.url === '/session') {
      if (closed) return send(response, 410, { error: 'closed' });
      const publicKey = Buffer.from(keys.publicKey).toString('base64');
      return send(response, 200, { id, publicKey });
    }
    if (request.url === '/state') {
      if (closed && state !== 'done') return send(response, 410, { error: 'closed' });
      return send(response, 200, { id, state, rejected });
    }
    const file = Object.prototype.hasOwnProperty.call(files, request.url) && files[request.url];
    if (!file) return send(response, 404, { error: 'not-found' });
    if (request.url === '/' && state === 'code') onEvent({ type: 'visit' });
    response.writeHead(200, Object.assign({ 'Content-Type': file.type }, SECURITY_HEADERS));
    return response.end(file.body);
  }

  const server = http.createServer((request, response) => {
    const { socket } = request;
    response.on('finish', () => allow(socket, limits.requestTime));
    if (!isOwnHost(request)) return send(response, 403, { error: 'host' });
    if (request.method === 'GET') return answerGet(request, response);
    const [, index] = /^\/pieces\/(\d{1,6})$/.exec(request.url) || [];
    if (request.method !== 'POST' || (request.url !== '/messages' && index === undefined)) {
      return send(response, 405, { error: 'method' });
    }
    if (request.headers.origin !== 'http://' + request.headers.host) {
      return send(response, 403, { error: 'origin' });
    }
    // Neither of these types may be sent from another site without asking first.
    const type = request.headers['content-type'] || '';
    const device = socket.remoteAddress || '';
    if (index === undefined) {
      if (!/^application\/json\b/.test(type)) return send(response, 415, { error: 'type' });
      return read(request, response, limits.bodyBytes, (body) =>
        receiveMessage(body, device, response),
      );
    }
    if (type !== 'application/octet-stream') return send(response, 415, { error: 'type' });
    if (state !== 'sending' && state !== 'done') return send(response, 409, { error: 'busy' });
    allow(socket, limits.pieceTime);
    return read(request, response, limits.pieceBytes + nacl.secretbox.overheadLength, (body) =>
      receivePiece(body, Number(index), device, response),
    );
  });

  /** Ends the connections that stop halfway, or that open and say nothing. */
  function allow(socket, time) {
    clearTimeout(socket.deadline);
    if (!socket.destroyed) socket.deadline = setTimeout(() => socket.destroy(), time);
  }

  server.setTimeout(0);
  server.maxConnections = limits.connections;
  server.on('connection', (socket) => {
    const device = socket.remoteAddress || '';
    const open = Array.from(sockets.values()).filter((other) => other === device).length;
    if (open >= limits.connectionsPerDevice) {
      socket.destroy();
      return;
    }
    sockets.set(socket, device);
    allow(socket, limits.requestTime);
    socket.on('close', () => {
      clearTimeout(socket.deadline);
      sockets.delete(socket);
    });
  });

  restartSession();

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
    /**
     * The user kept what came. Resolves with the address of the file, or null
     * when there is none, and rejects if there is nothing to accept.
     */
    accept() {
      if (closed || state !== 'waiting') return Promise.reject(new Error('nothing-to-accept'));
      if (list.type !== 'file') {
        state = 'done';
        return Promise.resolve(null);
      }
      const relay = createRelay(list.size);
      state = 'sending';
      upload = { relay, received: 0, next: 0, last: null };
      restartSession();
      return relay.listen();
    },
    /** The user refused it. The device may correct it. */
    reject() {
      if (closed || state !== 'waiting') return;
      state = 'filling';
      rejected = true;
      list = null;
    },
    /** Lets go of the device, for another one to connect. */
    renew() {
      if (closed || !['code', 'filling', 'waiting'].includes(state)) return;
      state = 'code';
      rejected = false;
      peer = null;
      list = null;
      restartSession();
      newPin();
    },
    close,
  };
}

module.exports = { createPairing, pieceNonce };
