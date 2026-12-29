'use strict';

const http = require('http');
const net = require('net');
const path = require('path');

const FILES = { '/': { type: 'text/html', body: 'page' } };
/** Stands in for the page that `npm run build` makes. */
const PAGE = path.join(__dirname, 'fake/page');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function call(port, options, body) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      Object.assign({ host: '127.0.0.1', port, path: '/', agent: false }, options),
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (error) {
            // Not every answer is JSON.
          }
          resolve({ status: response.statusCode, headers: response.headers, text, json });
        });
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

function listen(server) {
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(server.address().port)),
  );
}

/** Sends raw bytes, which http.request would refuse, piece by piece. */
function sendRaw(port, parts, ms) {
  return new Promise((resolve) => {
    let answer = '';
    const socket = net.connect(port, '127.0.0.1');
    const timer = setTimeout(() => socket.destroy(), ms);
    socket.on('data', (chunk) => (answer += chunk.toString('latin1')));
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(answer);
    });
    parts.reduce(
      (previous, part) =>
        previous.then(() => socket.destroyed || socket.write(part, 'latin1')).then(() => sleep(20)),
      Promise.resolve(),
    );
  });
}

module.exports = { call, FILES, listen, PAGE, sendRaw, sleep };
