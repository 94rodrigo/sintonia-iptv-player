'use strict';

/**
 * Loaded before the tools of LG. Their tunnel to the TV would answer to any
 * device of the network, without a password, and through it the saved accounts
 * can be read. With this, only this computer reaches it.
 */
const { Server } = require('node:net');

const { listen } = Server.prototype;
Server.prototype.listen = function listenHere(port, ...rest) {
  // Other forms (a path, or options) are not used by the tools.
  if (typeof port !== 'number') throw new Error('Unexpected way to listen.');
  const done = rest.find((one) => typeof one === 'function');
  return listen.call(this, { port, host: '127.0.0.1' }, done);
};
