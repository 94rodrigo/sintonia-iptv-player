'use strict';

const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');
const { URL } = require('url');

const MAX_REDIRECTS = 5;
const TIMEOUT = 20 * 1000;
const REDIRECTS = [301, 302, 303, 307, 308];

function failure(code) {
  return Object.assign(new Error(code), { code });
}

/** Accepts a stray "%", which some passwords have. */
function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
}

/** How close an IP address is: on the internet, in the home or in this TV. */
const INTERNET = 0;
const HOME = 1;
const TV = 2;
const HOME_ADDRESS = /^(10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./;

/** `::ffff:7f00:1` is another way of writing 127.0.0.1. */
function plainAddress(ip) {
  const address = ip.toLowerCase().replace(/^::ffff:(?=[\d.]+$)/, '');
  const [, high, low] = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(address) || [];
  if (high === undefined) return address;
  const bytes = Buffer.alloc(4);
  bytes.writeUInt16BE(parseInt(high, 16), 0);
  bytes.writeUInt16BE(parseInt(low, 16), 2);
  return Array.from(bytes).join('.');
}

function closeness(ip) {
  const address = plainAddress(ip);
  if (/^(127|0)\./.test(address) || address === '::1' || address === '::') return TV;
  if (HOME_ADDRESS.test(address) || /^(f[cd]|fe[89ab]|::ffff:)/.test(address)) return HOME;
  return INTERNET;
}

/**
 * Finds the address of a name, and refuses one closer than `limit`. Checked
 * here, and not before, because a name may change between two questions.
 */
function guarded(limit) {
  return (hostname, options, done) =>
    dns.lookup(hostname, options, (error, found, family) => {
      if (error) return done(error);
      const all = Array.isArray(found) ? found.map((item) => item.address) : [found];
      if (all.some((ip) => closeness(ip) > limit)) return done(failure('local-network'));
      return done(null, found, family);
    });
}

/**
 * GET that follows redirects. Resolves with the response stream, the final URL
 * and how close it was, which is as close as what it says may lead.
 * A server may lead further away, but not closer to the TV than it is itself:
 * a list from the internet has no business with the devices of the home.
 */
function get(address, headers, redirects, limit) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(address);
    } catch (error) {
      reject(failure('invalid-url'));
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      reject(failure('invalid-url'));
      return;
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    // Node does not look up what is already an address.
    if (net.isIP(hostname) && closeness(hostname) > limit) {
      reject(failure('local-network'));
      return;
    }
    const client = url.protocol === 'https:' ? https : http;
    const request = client.get(
      {
        protocol: url.protocol,
        hostname,
        lookup: guarded(limit),
        port: url.port,
        path: url.pathname + url.search,
        auth: url.username ? decode(url.username) + ':' + decode(url.password) : undefined,
        // The answer is read as it comes, so it must not be compressed.
        headers: Object.assign({ 'Accept-Encoding': 'identity' }, headers),
      },
      (response) => {
        const location = response.headers.location;
        const reached = Math.min(limit, closeness(response.socket.remoteAddress || ''));
        if (!REDIRECTS.includes(response.statusCode) || !location) {
          // From here on, a paused player must not look like a dead server.
          request.setTimeout(0);
          resolve({ response, url: url.href, insecure: false, reached });
          return;
        }
        // Its body may never end, and nobody is going to read it.
        response.destroy();
        if (redirects <= 0) {
          reject(failure('too-many-redirects'));
          return;
        }
        let next;
        try {
          next = new URL(location, url).href;
        } catch (error) {
          reject(failure('invalid-url'));
          return;
        }
        // From here on, what goes in the address travels in the open.
        const insecure = url.protocol === 'https:' && next.startsWith('http:');
        get(next, headers, redirects - 1, reached).then(
          (result) => resolve(Object.assign(result, { insecure: insecure || result.insecure })),
          reject,
        );
      },
    );
    request.setTimeout(TIMEOUT, () => {
      request.abort();
      reject(failure('timeout'));
    });
    request.on('error', (error) => reject(failure(error.code || 'network')));
  });
}

const open = (address, headers, limit = TV) => get(address, headers, MAX_REDIRECTS, limit);

/** Reads a whole text answer, up to a limit. */
function fetchText(address, headers, maxBytes) {
  return open(address, headers).then(
    ({ response, url }) =>
      new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        response.setTimeout(TIMEOUT, () => {
          response.destroy();
          reject(failure('timeout'));
        });
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            response.destroy();
            reject(failure('too-large'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          resolve({
            status: response.statusCode,
            url,
            text: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        response.on('aborted', () => reject(failure('network')));
        response.on('error', () => reject(failure('network')));
      }),
  );
}

module.exports = { open, fetchText, closeness, INTERNET };
