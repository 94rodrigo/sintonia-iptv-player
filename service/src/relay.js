'use strict';

const crypto = require('crypto');
const http = require('http');

/**
 * Hands a file to the app while it still arrives, on an address of its own.
 * Nothing is kept: whoever pushes waits until the app has read the piece.
 */
function createRelay(size) {
  const path = '/' + crypto.randomBytes(16).toString('hex');
  const sockets = new Set();
  let target = null;
  let closed = false;
  let start;
  let stop;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  const stopped = new Promise((resolve, reject) => {
    stop = () => reject(new Error('closed'));
  });
  // Who pushes hears of it. With nobody pushing, it is not an error.
  stopped.catch(() => {});

  const server = http.createServer((request, response) => {
    if (target || closed || request.method !== 'GET' || request.url !== path) {
      response.writeHead(404);
      response.end();
      return;
    }
    target = response;
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': size,
      'Access-Control-Allow-Origin': '*',
    });
    // Otherwise they wait for the first piece, and the app gives up before it.
    response.flushHeaders();
    response.on('close', stop);
    start();
  });
  // A phone may take a while between two pieces.
  server.setTimeout(0);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  return {
    /** Resolves with the address, which can be read only once. */
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () =>
          resolve('http://127.0.0.1:' + server.address().port + path),
        );
      }),
    /** Resolves when the app has taken the piece, and rejects if it gave up. */
    push: (piece) =>
      Promise.race([
        stopped,
        started.then(
          () =>
            new Promise((resolve, reject) =>
              target.write(piece, (error) => (error ? reject(error) : resolve())),
            ),
        ),
      ]),
    end: () => target.end(),
    close() {
      if (closed) return;
      closed = true;
      stop();
      server.close();
      sockets.forEach((socket) => socket.destroy());
    },
  };
}

module.exports = { createRelay };
