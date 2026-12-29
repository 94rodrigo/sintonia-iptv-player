'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPairing } = require('./pairing');
const { createProxy } = require('./proxy');
const { fetchText } = require('./requests');

const PAIRING_PORTS = [8765, 18765];
const MAX_FETCH_BYTES = 1024 * 1024;

function lanAddresses() {
  const interfaces = os.networkInterfaces();
  return Object.keys(interfaces)
    .reduce((all, name) => all.concat(interfaces[name]), [])
    .filter((item) => item.family === 'IPv4' && !item.internal)
    .map((item) => item.address);
}

/** The only data that this test accepts from the page. */
function readText(data) {
  if (!data || typeof data.text !== 'string' || data.text.length > 200) return null;
  return { text: data.text };
}

function readFiles(folder) {
  const read = (name) => fs.readFileSync(path.join(folder, name));
  return {
    '/': { type: 'text/html; charset=utf-8', body: read('page.html') },
    '/page.css': { type: 'text/css; charset=utf-8', body: read('page.css') },
    '/page.js': { type: 'text/javascript; charset=utf-8', body: read('page.js') },
    '/nacl.js': {
      type: 'text/javascript; charset=utf-8',
      body: fs.readFileSync(require.resolve('tweetnacl/nacl-fast.min.js')),
    },
  };
}

/**
 * Registers the methods. The service only runs while one of them is in use.
 * The app only needs the proxy: the others are for the diagnostic app.
 */
function register(service, options) {
  let running = 0;
  let activity = null;
  let creating = false;

  // Without this activity, webOS ends the service a few seconds after a call.
  // Creating takes a while, so the state is checked again when it is done.
  function updateActivity() {
    if (running > 0 && !activity && !creating) {
      creating = true;
      service.activityManager.create('keepAlive', (created) => {
        creating = false;
        activity = created;
        updateActivity();
      });
    } else if (running === 0 && activity) {
      const done = activity;
      activity = null;
      service.activityManager.complete(done, () => {});
    }
  }

  function hold() {
    running += 1;
    updateActivity();
  }

  function release() {
    running -= 1;
    updateActivity();
  }

  /** A method that works while the app stays subscribed, and stops with it. */
  function whileSubscribed(name, limit, start) {
    const open = new Map();
    const stop = (key) => {
      const close = open.get(key);
      if (!close) return;
      open.delete(key);
      close();
      release();
    };
    const method = service.register(name);
    method.on('request', (message) => {
      if (!message.isSubscription) {
        message.respond({ returnValue: false, errorText: 'subscribe-required' });
        return;
      }
      const key = message.uniqueToken;
      const reply = (body) => message.respond(Object.assign({ returnValue: true }, body));
      const fail = (error) => {
        message.respond({ returnValue: false, errorText: error.code || error.message });
        stop(key);
      };
      hold();
      // Past the limit, a new request replaces the oldest one.
      Array.from(open.keys())
        .slice(0, Math.max(0, open.size - limit + 1))
        .forEach(stop);
      open.set(key, start(message.payload || {}, reply, fail));
    });
    method.on('cancel', (message) => stop(message.uniqueToken));
  }

  // A list may be updated while a video plays, each with its own proxy.
  whileSubscribed('proxy', 3, (payload, reply, fail) => {
    const proxy = createProxy({ userAgent: String(payload.userAgent || '') });
    proxy
      .listen()
      .then((prefix) => reply({ type: 'ready', prefix }))
      .catch(fail);
    return () => proxy.close();
  });
  if (!options.diagnostic) return;

  // Not "info": the TV library already has a method with that name.
  service.register('diagnostics', (message) => {
    message.respond({
      returnValue: true,
      node: process.version,
      arch: process.arch,
      addresses: lanAddresses(),
      memory: process.memoryUsage().rss,
    });
  });

  service.register('fetch', (message) => {
    const payload = message.payload || {};
    fetchText(payload.url, { 'User-Agent': String(payload.userAgent || '') }, MAX_FETCH_BYTES).then(
      (result) => message.respond(Object.assign({ returnValue: true }, result)),
      (error) => message.respond({ returnValue: false, errorText: error.code || 'network' }),
    );
  });

  const files = readFiles(path.join(__dirname, 'page'));
  whileSubscribed('pairing', 1, (payload, reply, fail) => {
    const pairing = createPairing({ files, onEvent: reply, validate: readText });
    pairing
      .listen(PAIRING_PORTS)
      .then((port) => reply({ type: 'ready', port, addresses: lanAddresses() }))
      .catch(fail);
    return () => pairing.close('cancelled');
  });
}

module.exports = { register };
