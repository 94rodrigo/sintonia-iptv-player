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

const LANGUAGES = ['en', 'pt-BR'];
/** What the page may ask for: a new list, the file of one that is there, or a key. */
const ASKS = ['list', 'file', 'key'];
const readAsks = ({ asks }) => (ASKS.includes(asks) ? asks : ASKS[0]);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
};
/** The page, in the language of the app. It shows only what the TV waits for. */
function readPage(folder, payload) {
  const { language } = payload;
  const files = {};
  fs.readdirSync(folder).forEach((name) => {
    const type = TYPES[path.extname(name)];
    if (type) files['/' + name] = { type, body: fs.readFileSync(path.join(folder, name)) };
  });
  const lang = LANGUAGES.includes(language) ? language : LANGUAGES[0];
  const html = files['/index.html'];
  delete files['/index.html'];
  files['/'] = {
    type: html.type,
    body: html.body.toString('utf8').replace(/<html lang="[^"]*"/, () => {
      return '<html lang="' + lang + '" data-asks="' + readAsks(payload) + '"';
    }),
  };
  return files;
}

/**
 * Whether the call comes from this very app. LG says that `sender` is the
 * name of the app or service, but not in which form, nor that it always comes:
 * only a call that clearly has another owner is refused.
 */
function isOwn(message, owner) {
  const sender = typeof message.sender === 'string' ? message.sender.split(' ')[0] : '';
  return (
    sender === '' ||
    sender === owner ||
    /^com\.(webos|palm|lge)\./.test(sender) ||
    (sender.startsWith(owner) && /^[.-]/.test(sender.slice(owner.length)))
  );
}

/**
 * Registers the methods. The service only runs while one of them is in use.
 * With `diagnostic`, also the ones that only the diagnostic app needs.
 *
 * @param {object} options
 * @param {string} options.owner Name of the app that may call.
 * @param {string} [options.page] Folder of the page that the computer opens.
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
      if (!isOwn(message, options.owner)) {
        message.respond({ returnValue: false, errorText: 'denied' });
        return;
      }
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
      open.set(
        key,
        start(message.payload || {}, reply, fail, () => stop(key)),
      );
    });
    method.on('cancel', (message) => stop(message.uniqueToken));
  }

  // A list may be updated while a video plays, each with its own proxy.
  whileSubscribed('proxy', 3, (payload, reply, fail, end) => {
    const onIdle = () => {
      // The app asks for another one if it still needs it.
      reply({ type: 'closed' });
      end();
    };
    const proxy = createProxy({ userAgent: String(payload.userAgent || ''), onIdle });
    proxy
      .listen()
      .then((prefix) => reply({ type: 'ready', prefix }))
      .catch(fail);
    return () => proxy.close();
  });

  if (options.page) {
    let current = null;
    whileSubscribed('pairing', 1, (payload, reply, fail, end) => {
      const onEvent = (event) => {
        reply(event);
        // Even if the app never cancels, the service may rest.
        if (event.type === 'closed') end();
      };
      const pairing = createPairing({
        files: readPage(options.page, payload),
        asks: readAsks(payload),
        onEvent,
      });
      current = pairing;
      pairing
        .listen(PAIRING_PORTS)
        .then((port) => reply({ type: 'ready', port, addresses: lanAddresses() }))
        .catch(fail);
      return () => {
        if (current === pairing) current = null;
        pairing.close('cancelled');
      };
    });

    // What the user decides at the TV about what the device sent.
    const actions = {
      accept: (pairing) => pairing.accept().then((address) => ({ address })),
      reject: (pairing) => Promise.resolve(pairing.reject()),
      renew: (pairing) => Promise.resolve(pairing.renew()),
    };
    service.register('answer', (message) => {
      const { action } = message.payload || {};
      const isKnown = Object.prototype.hasOwnProperty.call(actions, action);
      if (!isKnown || !current || !isOwn(message, options.owner)) {
        message.respond({ returnValue: false, errorText: 'denied' });
        return;
      }
      actions[action](current).then(
        (result) => message.respond(Object.assign({ returnValue: true }, result)),
        (error) => message.respond({ returnValue: false, errorText: error.message }),
      );
    });
  }
  if (!options.diagnostic) return;

  // Not "info": the TV library already has a method with that name.
  service.register('diagnostics', (message) => {
    message.respond({
      returnValue: true,
      node: process.version,
      arch: process.arch,
      sender: String(message.sender),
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
}

module.exports = { register };
