'use strict';

const EventEmitter = require('events');
const readline = require('readline');

/** Stands in for the TV library: calls arrive on stdin, replies go to stdout. */
module.exports = class Service {
  constructor(name) {
    this.methods = {};
    this.open = new Map();
    this.activityManager = {
      create: (activity, done) => done(activity),
      complete: (activity, done) => done(),
    };
    this.register('info', (message) => message.respond({ returnValue: true, commands: [] }));
    this.register('quit', () => process.exit(0));
    const write = (body) => process.stdout.write(JSON.stringify(body) + '\n');
    readline.createInterface({ input: process.stdin }).on('line', (line) => {
      const call = JSON.parse(line);
      if (call.cancel) {
        const { method, message } = this.open.get(call.id) || {};
        this.open.delete(call.id);
        if (message && message.isSubscription) method.emit('cancel', message);
        return;
      }
      const parts = call.uri.split('/');
      const method = parts[2] === name && this.methods[parts[3]];
      if (!method) {
        write({ id: call.id, body: { returnValue: false, errorText: 'unknown method' } });
        return;
      }
      const message = {
        payload: call.payload,
        isSubscription: call.payload.subscribe === true,
        uniqueToken: String(call.id),
        respond: (body) => write({ id: call.id, body }),
      };
      this.open.set(call.id, { method, message });
      method.emit('request', message);
    });
  }

  /** Like the TV library, which has its own methods and ignores a second one. */
  register(name, handler) {
    if (this.methods[name]) return this.methods[name];
    const method = new EventEmitter();
    if (handler) method.on('request', handler);
    this.methods[name] = method;
    return method;
  }
};
