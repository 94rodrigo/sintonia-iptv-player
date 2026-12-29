'use strict';

const http = require('http');
const https = require('https');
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

/** GET that follows redirects. Resolves with the response stream and final URL. */
function get(address, headers, redirects) {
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
    const client = url.protocol === 'https:' ? https : http;
    const request = client.get(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        port: url.port,
        path: url.pathname + url.search,
        auth: url.username ? decode(url.username) + ':' + decode(url.password) : undefined,
        // The answer is read as it comes, so it must not be compressed.
        headers: Object.assign({ 'Accept-Encoding': 'identity' }, headers),
      },
      (response) => {
        const location = response.headers.location;
        if (!REDIRECTS.includes(response.statusCode) || !location) {
          // From here on, a paused player must not look like a dead server.
          request.setTimeout(0);
          resolve({ response, url: url.href, insecure: false });
          return;
        }
        response.resume();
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
        get(next, headers, redirects - 1).then(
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

const open = (address, headers) => get(address, headers, MAX_REDIRECTS);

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

module.exports = { open, fetchText };
