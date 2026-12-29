'use strict';

// Plain Node, without a test library: this must run on Node 8.12, as on the TV.
const assert = require('assert');
const EventEmitter = require('events');
const http = require('http');
const net = require('net');
const nacl = require('tweetnacl');
const { createPairing } = require('../src/pairing');
const { createProxy, rewritePlaylist } = require('../src/proxy');
const { fetchText } = require('../src/requests');
const { register } = require('../src/service');

const FILES = { '/': { type: 'text/html', body: 'page' } };
const tests = [];
const test = (name, run) => tests.push({ name, run });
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

/** A pairing session plus the page's side of it. */
function openPairing(limits) {
  const events = [];
  const pairing = createPairing({ files: FILES, onEvent: (event) => events.push(event), limits });
  return pairing.listen([]).then((port) => {
    const last = (type) => events.filter((event) => event.type === type).pop();
    const encode = (bytes) => Buffer.from(bytes).toString('base64');
    const post = (body, headers) =>
      call(
        port,
        {
          method: 'POST',
          path: '/submit',
          headers: Object.assign(
            { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + port },
            headers,
          ),
        },
        body,
      );
    const seal = (content) =>
      call(port, { path: '/session' }).then(({ json }) => {
        const keys = nacl.box.keyPair();
        const nonce = nacl.randomBytes(24);
        const text = new Uint8Array(Buffer.from(JSON.stringify(content)));
        const key = new Uint8Array(Buffer.from(json.publicKey, 'base64'));
        return JSON.stringify({
          id: json.id,
          publicKey: encode(keys.publicKey),
          nonce: encode(nonce),
          box: encode(nacl.box(text, nonce, key, keys.secretKey)),
        });
      });
    const wrong = () => (last('pin').pin === '000000' ? '111111' : '000000');
    return { pairing, port, events, last, post, seal, wrong };
  });
}

test('delivers the data once and closes', () =>
  openPairing().then((session) =>
    session
      .seal({ pin: session.last('pin').pin, data: { text: 'ação' } })
      .then((body) => session.post(body))
      .then((answer) => {
        assert.strictEqual(answer.status, 200);
        assert.deepStrictEqual(session.last('received').data, { text: 'ação' });
        assert.strictEqual(session.last('closed').reason, 'received');
        return call(session.port, {}).then(
          () => assert.fail('server still open'),
          (error) => assert.strictEqual(error.code, 'ECONNREFUSED'),
        );
      }),
  ));

test('the PIN never travels in the clear', () =>
  openPairing().then((session) => {
    const pin = session.last('pin').pin;
    return session.seal({ pin, data: {} }).then((body) => {
      assert.strictEqual(body.includes(pin), false);
      session.pairing.close('test');
    });
  }));

test('makes the next attempt wait after a wrong PIN', () =>
  openPairing({ firstWait: 60 }).then((session) => {
    const attempt = (pin) => session.seal({ pin, data: {} }).then((body) => session.post(body));
    return attempt(session.wrong())
      .then((answer) => {
        assert.strictEqual(answer.status, 403);
        assert.strictEqual(answer.json.error, 'pin');
        return attempt(session.last('pin').pin);
      })
      .then((answer) => {
        assert.strictEqual(answer.status, 429);
        return sleep(80);
      })
      .then(() => attempt(session.last('pin').pin))
      .then((answer) => assert.strictEqual(answer.status, 200));
  }));

test('changes the PIN after some errors and closes after many', () =>
  openPairing({ firstWait: 0, errorsPerPin: 2, errorsPerSession: 4 }).then((session) => {
    const attempt = () =>
      session.seal({ pin: session.wrong(), data: {} }).then((body) => session.post(body));
    return attempt()
      .then(attempt)
      .then(() => {
        assert.strictEqual(session.events.filter(({ type }) => type === 'pin').length, 2);
        return attempt();
      })
      .then(attempt)
      .then((answer) => {
        assert.strictEqual(answer.json.error, 'closed');
        assert.strictEqual(session.last('closed').reason, 'attempts');
        assert.strictEqual(session.last('received'), undefined);
      });
  }));

test('changes the PIN when it expires and ends the session on time', () =>
  openPairing({ pinLifetime: 40, sessionLifetime: 100 }).then((session) =>
    sleep(160).then(() => {
      assert.ok(session.events.filter(({ type }) => type === 'pin').length >= 2);
      assert.strictEqual(session.last('closed').reason, 'time');
    }),
  ));

test('refuses other hosts, origins, types, sizes and bad data', () =>
  openPairing({ bodyBytes: 500 }).then((session) => {
    const status = (promise, expected) =>
      promise.then((answer) => assert.strictEqual(answer.status, expected, answer.text));
    const { port, post } = session;
    return status(call(port, { headers: { Host: 'evil.example:' + port } }), 403)
      .then(() => status(post('{}', { Origin: 'http://evil.example' }), 403))
      .then(() => status(call(port, { method: 'POST', path: '/submit' }), 403))
      .then(() => status(post('{}', { 'Content-Type': 'text/plain' }), 415))
      .then(() => status(post('x'.repeat(501)), 413))
      .then(() => status(post('{'), 400))
      .then(() => status(post('null'), 410))
      .then(() => status(post('{"id":"other"}'), 410))
      .then(() => call(port, { path: '/session' }))
      .then(({ json }) => status(post(JSON.stringify({ id: json.id, box: 'x' })), 400))
      .then(() => status(call(port, { path: '/__proto__' }), 404))
      .then(() => status(call(port, { method: 'PUT' }), 405))
      .then(() => session.seal(null))
      .then((body) => status(post(body), 400))
      .then(() => call(port, {}))
      .then((answer) => {
        assert.strictEqual(answer.text, 'page');
        assert.ok(answer.headers['content-security-policy'].includes("default-src 'none'"));
        assert.strictEqual(answer.headers['access-control-allow-origin'], undefined);
        assert.strictEqual(answer.headers['referrer-policy'], 'same-origin');
        session.pairing.close('test');
      });
  }));

test('uses another port when the first is taken', () => {
  const other = http.createServer();
  return new Promise((resolve) => other.listen(0, '0.0.0.0', resolve)).then(() => {
    const taken = other.address().port;
    const pairing = createPairing({ files: FILES, onEvent: () => {} });
    return pairing.listen([taken]).then((port) => {
      assert.notStrictEqual(port, taken);
      pairing.close('test');
      other.close();
    });
  });
});

/** Provider that demands a User-Agent and redirects. */
function openProvider() {
  const server = http.createServer((request, response) => {
    if (request.url === '/loop') {
      response.writeHead(302, { Location: '/loop' });
      response.end();
    } else if (request.url === '/to-file') {
      response.writeHead(302, { Location: 'file:///etc/passwd' });
      response.end();
    } else if (request.url === '/moved') {
      response.writeHead(302, { Location: '/live/index.m3u8' });
      response.end();
    } else if (request.headers['user-agent'] !== 'Test/1') {
      response.writeHead(403);
      response.end();
    } else if (request.url === '/live/index.m3u8') {
      response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      response.end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n1.ts\n');
    } else {
      const range = request.headers.range;
      response.writeHead(range ? 206 : 200, { 'Content-Type': 'video/mp2t' });
      response.end(range || 'segment');
    }
  });
  return listen(server).then((port) => ({ server, base: 'http://127.0.0.1:' + port }));
}

test('the proxy sends the User-Agent, follows redirects and rewrites playlists', () =>
  openProvider().then((provider) => {
    const proxy = createProxy({ userAgent: 'Test/1' });
    return proxy.listen().then((prefix) => {
      const port = Number(prefix.split(':')[2].split('/')[0]);
      const get = (address, headers) =>
        call(port, { path: address.replace(/^http:\/\/[^/]+/, ''), headers });
      const through = (route, headers) =>
        get(prefix + encodeURIComponent(provider.base + route), headers);
      return through('/moved')
        .then((answer) => {
          const lines = answer.text.split('\n');
          assert.ok(lines[1].includes('URI="' + prefix));
          assert.strictEqual(lines[2], prefix + encodeURIComponent(provider.base + '/live/1.ts'));
          return get(lines[2]);
        })
        .then((answer) => {
          assert.strictEqual(answer.text, 'segment');
          return through('/live/1.ts', { Range: 'bytes=0-3' });
        })
        .then((answer) => {
          assert.strictEqual(answer.status, 206);
          assert.strictEqual(answer.text, 'bytes=0-3');
          return call(port, { path: '/' + 'a'.repeat(32) + '/x' });
        })
        .then((answer) => {
          assert.strictEqual(answer.status, 403);
          return through('/loop');
        })
        .then((answer) => {
          assert.strictEqual(answer.status, 502);
          return get(prefix + encodeURIComponent('file:///etc/passwd'));
        })
        .then((answer) => {
          assert.strictEqual(answer.status, 502);
          proxy.close();
          provider.server.close();
        });
    });
  }));

test('keeps blank lines and comments in a playlist', () => {
  const same = '#EXTM3U\n\n#EXTINF:4,Canal\n';
  assert.strictEqual(rewritePlaylist(same, 'http://a.example/x', String), same);
});

test('a text request reports its failures', () =>
  openProvider().then(({ server, base }) => {
    const headers = { 'User-Agent': 'Test/1' };
    const fails = (address, code, max) =>
      fetchText(address, headers, max || 100).then(
        () => assert.fail('should fail'),
        (error) => assert.strictEqual(error.code, code),
      );
    return fails(base + '/loop', 'too-many-redirects')
      .then(() => fails(base + '/to-file', 'invalid-url'))
      .then(() => fails('nonsense', 'invalid-url'))
      .then(() => fails(base + '/x', 'too-large', 3))
      .then(() => fails('http://127.0.0.1:1/', 'ECONNREFUSED'))
      .then(() => fetchText(base + '/x', headers, 100))
      .then((result) => {
        assert.strictEqual(result.text, 'segment');
        server.close();
      });
  }));

test('the app gets only the proxy, without what the diagnostic uses', () => {
  const names = [];
  const service = {
    register(name) {
      names.push(name);
      return new EventEmitter();
    },
    activityManager: {},
  };
  register(service, { diagnostic: false });
  assert.deepStrictEqual(names, ['proxy']);
});

test('the proxy tells when a protected address leads to an open one', () => {
  const https = require('https');
  const original = https.get;
  const secure = http.createServer((request, response) => {
    if (request.url === '/open') response.end('ok');
    else {
      response.writeHead(302, { Location: base('http') + '/open' });
      response.end();
    }
  });
  const base = (protocol) => protocol + '://127.0.0.1:' + secure.address().port;
  // The certificate is not what matters here.
  https.get = (options, done) => http.get(Object.assign({}, options, { protocol: 'http:' }), done);
  const proxy = createProxy({ userAgent: 'Test/1' });
  const finish = () => {
    https.get = original;
    proxy.close();
    secure.close();
  };
  return new Promise((resolve) => secure.listen(0, '127.0.0.1', resolve))
    .then(() => proxy.listen())
    .then((prefix) => {
      const port = Number(prefix.split(':')[2].split('/')[0]);
      const through = (address) =>
        call(port, { path: '/' + prefix.split('/')[3] + '/data/' + encodeURIComponent(address) });
      return through(base('https') + '/moved')
        .then(({ text, headers }) => {
          assert.strictEqual(text, 'ok');
          assert.strictEqual(headers['x-insecure'], '1');
          return through(base('http') + '/moved');
        })
        .then(({ headers }) => assert.strictEqual(headers['x-insecure'], undefined));
    })
    .then(finish, (error) => {
      finish();
      throw error;
    });
});

test('the service stays alive only while the app is subscribed', () => {
  const methods = {};
  const activities = [];
  const service = {
    register(name, handler) {
      const method = new EventEmitter();
      if (handler) method.on('request', handler);
      methods[name] = method;
      return method;
    },
    activityManager: {
      create(name, done) {
        activities.push(name);
        done(name);
      },
      complete(activity) {
        activities.splice(activities.indexOf(activity), 1);
      },
    },
  };
  register(service, { diagnostic: true });
  const send = (name, payload, isSubscription, uniqueToken) =>
    new Promise((resolve) => {
      const replies = [];
      const message = {
        payload,
        isSubscription,
        uniqueToken,
        respond(body) {
          replies.push(body);
          if (!isSubscription || body.type === 'ready') resolve({ message, replies });
        },
      };
      methods[name].emit('request', message);
    });
  let first;
  return send('diagnostics', {}, false)
    .then(({ replies }) => {
      assert.strictEqual(replies[0].node, process.version);
      return send('pairing', {}, false);
    })
    .then(({ replies }) => {
      assert.strictEqual(replies[0].errorText, 'subscribe-required');
      assert.strictEqual(activities.length, 0);
      return send('pairing', {}, true, 'a');
    })
    .then((result) => {
      first = result;
      assert.strictEqual(activities.length, 1);
      assert.ok(/^\d{6}$/.test(first.replies.find(({ type }) => type === 'pin').pin));
      return send('pairing', {}, true, 'b');
    })
    .then((second) => {
      assert.strictEqual(first.replies.pop().reason, 'cancelled');
      assert.strictEqual(activities.length, 1);
      return send('proxy', { userAgent: 'Test/1' }, true, 'c').then((proxy) => {
        methods.pairing.emit('cancel', second.message);
        assert.strictEqual(activities.length, 1);
        methods.proxy.emit('cancel', proxy.message);
        methods.proxy.emit('cancel', proxy.message);
        assert.strictEqual(activities.length, 0);
      });
    });
});

/** Sends raw bytes, which http.request would refuse, and hangs up after a while. */
function sendRaw(port, text, ms) {
  return new Promise((resolve) => {
    let answer = '';
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text, 'latin1'));
    const timer = setTimeout(() => socket.destroy(), ms);
    socket.on('data', (chunk) => (answer += chunk.toString('latin1')));
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(answer);
    });
  });
}

/** A provider written by hand, so that it can misbehave. Counts open sockets. */
function openRawProvider(answer) {
  const provider = { open: 0, requests: [] };
  provider.server = net.createServer((socket) => {
    provider.open += 1;
    socket.on('close', () => (provider.open -= 1));
    socket.on('error', () => {});
    socket.once('data', (chunk) => {
      const text = chunk.toString('latin1');
      provider.requests.push(text);
      answer(socket, text.split(' ')[1]);
    });
  });
  return listen(provider.server).then((port) => {
    provider.port = port;
    provider.base = 'http://127.0.0.1:' + port;
    return provider;
  });
}

function openProxy(userAgent) {
  const proxy = createProxy({ userAgent });
  return proxy.listen().then((prefix) => {
    const port = Number(prefix.split(':')[2].split('/')[0]);
    const route = (address) => prefix.replace(/^http:\/\/[^/]+/, '') + encodeURIComponent(address);
    const get = (address, options) => call(port, Object.assign({ path: route(address) }, options));
    return { proxy, prefix, port, route, get };
  });
}

test('accepts only one of several simultaneous right PINs', () =>
  openPairing().then((session) => {
    const content = { pin: session.last('pin').pin, data: { text: 'x' } };
    return Promise.all([1, 2, 3, 4].map(() => session.seal(content)))
      .then((bodies) => Promise.all(bodies.map(session.post)))
      .then((answers) => {
        const statuses = answers.map(({ status }) => status).sort();
        assert.deepStrictEqual(statuses, [200, 410, 410, 410]);
        assert.strictEqual(session.events.filter(({ type }) => type === 'received').length, 1);
        assert.strictEqual(session.events.filter(({ type }) => type === 'closed').length, 1);
      });
  }));

test('counts wrong PINs from several tabs together', () =>
  openPairing({ firstWait: 60 }).then((session) => {
    const content = { pin: session.wrong(), data: {} };
    return Promise.all([1, 2, 3].map(() => session.seal(content)))
      .then((bodies) => Promise.all(bodies.map(session.post)))
      .then((answers) => {
        assert.deepStrictEqual(answers.map(({ status }) => status).sort(), [403, 429, 429]);
        session.pairing.close('test');
      });
  }));

test('the pairing survives truncated bodies and malformed requests', () =>
  openPairing().then((session) => {
    const { port } = session;
    const host = 'Host: 127.0.0.1:' + port + '\r\n';
    const truncated =
      'POST /submit HTTP/1.1\r\n' +
      host +
      'Origin: http://127.0.0.1:' +
      port +
      '\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{"id"';
    const requests = [
      truncated,
      truncated,
      'GET',
      '\x00\x01\x02',
      'GET / HTTP/1.1\r\n\r\n',
      'GET /\xe9\xff HTTP/1.1\r\n' + host + '\r\n',
      'CONNECT a:1 HTTP/1.1\r\nHost: a\r\n\r\n',
      'GET / HTTP/1.1\r\n' + host + 'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
      'GET / HTTP/1.1\r\nX: ' + 'a'.repeat(100000) + '\r\n\r\n',
      ('GET / HTTP/1.1\r\n' + host + '\r\n').repeat(20),
    ];
    return Promise.all(requests.map((text) => sendRaw(port, text, 60)))
      .then(() => session.seal({ pin: session.last('pin').pin, data: { text: 'ok' } }))
      .then((body) => session.post(body))
      .then((answer) => {
        assert.strictEqual(answer.status, 200);
        assert.strictEqual(session.events.filter(({ type }) => type === 'pin').length, 1);
      });
  }));

test('rewrites absolute, relative and CRLF addresses in a playlist', () => {
  const lines = [
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="key?a=1&b=2",IV=0x1',
    '#EXTINF:4,Canal',
    '../seg.ts?id=a%2Fb',
    'http://cdn.example/abs.ts',
    '//other.example/x.ts',
  ];
  const base = 'http://user:pw@a.example/live/index.m3u8?old=1';
  const result = rewritePlaylist(lines.join('\r\n'), base, (address) => '<' + address + '>');
  assert.deepStrictEqual(result.split('\n'), [
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="<http://user:pw@a.example/live/key?a=1&b=2>",IV=0x1',
    '#EXTINF:4,Canal',
    '<http://user:pw@a.example/seg.ts?id=a%2Fb>',
    '<http://cdn.example/abs.ts>',
    '<http://other.example/x.ts>',
  ]);
});

test('the proxy keeps credentials and special characters through a redirect', () =>
  openRawProvider((socket, route) =>
    socket.end(
      route === '/from/here'
        ? 'HTTP/1.1 302 Found\r\nLocation: ../to?q=b%20c%2F\r\n\r\n'
        : 'HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\n\r\nend',
    ),
  ).then((provider) =>
    openProxy('Test/1').then(({ proxy, get }) =>
      get('http://us%20er:p%40%3A@127.0.0.1:' + provider.port + '/from/here')
        .then((answer) => {
          assert.strictEqual(answer.text, 'end');
          assert.ok(provider.requests[1].startsWith('GET /to?q=b%20c%2F HTTP/1.1'));
          const sent = /Authorization: Basic (\S+)/i.exec(provider.requests[1])[1];
          assert.strictEqual(Buffer.from(sent, 'base64').toString(), 'us er:p@:');
          return get(provider.base + '/a b?x=ç&y=%zz');
        })
        .then(() => {
          assert.ok(provider.requests[2].startsWith('GET /a%20b?x=%C3%A7&y=%zz HTTP/1.1'));
          proxy.close();
          provider.server.close();
        }),
    ),
  ));

test('the proxy answers 502 to a bad User-Agent and to broken providers', () =>
  openRawProvider((socket, route) =>
    socket.end(
      route === '/bad-location'
        ? 'HTTP/1.1 302 Found\r\nLocation: http://[bad\r\n\r\n'
        : 'ICY 200 OK\r\n\r\nabc',
    ),
  ).then((provider) =>
    openProxy('Test/1\r\nX-Injected: 1').then((bad) =>
      bad
        .get(provider.base + '/x')
        .then((answer) => {
          assert.strictEqual(answer.status, 502);
          assert.strictEqual(provider.requests.length, 0);
          bad.proxy.close();
          return openProxy('Test/1');
        })
        .then(({ proxy, get }) =>
          get(provider.base + '/bad-location')
            .then((answer) => {
              assert.strictEqual(answer.status, 502);
              return get(provider.base + '/icy');
            })
            .then((answer) => {
              assert.strictEqual(answer.status, 502);
              proxy.close();
              provider.server.close();
            }),
        ),
    ),
  ));

test('the proxy leaves the provider when the player gives up or the proxy closes', () =>
  openRawProvider((socket) => {
    socket.write('HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\n\r\n');
    const send = () => {
      if (socket.destroyed) return;
      socket.write(Buffer.alloc(1880));
      setTimeout(send, 5);
    };
    send();
  }).then((provider) =>
    openProxy('Test/1').then(({ proxy, port, route }) => {
      const request =
        'GET ' + route(provider.base + '/live.ts') + ' HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n';
      return Promise.all([1, 2, 3].map(() => sendRaw(port, request, 80)))
        .then((answers) => {
          answers.forEach((answer) => assert.ok(answer.startsWith('HTTP/1.1 200')));
          return sleep(100);
        })
        .then(() => {
          assert.strictEqual(provider.requests.length, 3);
          assert.strictEqual(provider.open, 0);
          const playing = sendRaw(port, request, 2000);
          return sleep(80).then(() => {
            assert.strictEqual(provider.open, 1);
            proxy.close();
            return playing;
          });
        })
        .then(() => sleep(50))
        .then(() => {
          assert.strictEqual(provider.open, 0);
          provider.server.close();
        });
    }),
  ));

test('a text request fails when the answer is cut', () =>
  openRawProvider((socket) => {
    socket.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\npart');
    setTimeout(() => socket.destroy(), 20);
  }).then((provider) =>
    fetchText(provider.base + '/x', {}, 1000).then(
      () => assert.fail('should fail'),
      (error) => {
        assert.strictEqual(error.code, 'network');
        provider.server.close();
      },
    ),
  ));

test('opening and closing many times leaves no server or activity behind', () => {
  const methods = {};
  const activities = new Set();
  register(
    {
      register(name, handler) {
        methods[name] = new EventEmitter();
        if (handler) methods[name].on('request', handler);
        return methods[name];
      },
      activityManager: {
        create(name, done) {
          const activity = { name };
          activities.add(activity);
          done(activity);
        },
        complete: (activity) => activities.delete(activity),
      },
    },
    { diagnostic: true },
  );
  const ports = [];
  const cycle = (index) =>
    new Promise((resolve, reject) => {
      const name = index % 2 ? 'pairing' : 'proxy';
      const message = {
        payload: { userAgent: 'Test/1' },
        isSubscription: true,
        uniqueToken: String(index),
        respond(body) {
          if (body.returnValue === false) reject(new Error(body.errorText));
          if (body.type !== 'ready') return;
          ports.push(body.port || Number(body.prefix.split(':')[2].split('/')[0]));
          assert.strictEqual(activities.size, 1);
          methods[name].emit('cancel', message);
          resolve();
        },
      };
      methods[name].emit('request', message);
    });
  const cycles = Array.from({ length: 30 }, (_, index) => index);
  return cycles
    .reduce((previous, index) => previous.then(() => cycle(index)), Promise.resolve())
    .then(() => {
      assert.strictEqual(activities.size, 0);
      assert.strictEqual(ports.length, 30);
      return Promise.all(
        ports.map((port) =>
          call(port, {}).then(
            () => assert.fail('port still open: ' + port),
            (error) => assert.strictEqual(error.code, 'ECONNREFUSED'),
          ),
        ),
      );
    });
});

/** Sends raw bytes, which a normal client would refuse to send. */
function sendParts(port, parts) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    let text = '';
    socket.on('data', (chunk) => (text += chunk));
    socket.on('error', () => {});
    socket.on('close', () => resolve(text));
    parts.reduce(
      (previous, part) => previous.then(() => socket.write(part)).then(() => sleep(50)),
      Promise.resolve(),
    );
    setTimeout(() => socket.destroy(), 400);
  });
}

test('survives a request glued to a body that is too large', () =>
  openPairing().then((session) => {
    const host = '127.0.0.1:' + session.port;
    const head =
      'POST /submit HTTP/1.1\r\nHost: ' +
      host +
      '\r\nOrigin: http://' +
      host +
      '\r\nContent-Type: application/json\r\nContent-Length: 70000\r\n\r\n';
    return sendParts(session.port, [head, 'x'.repeat(70000) + 'GET / HTTP/1.1\r\n\r\n'])
      .then(() => call(session.port, {}))
      .then((answer) => {
        assert.strictEqual(answer.status, 200);
        session.pairing.close('test');
      });
  }));

test('delivers only validated data and reports visits', () => {
  const events = [];
  const validate = (data) => (data && data.ok ? { ok: true } : null);
  const pairing = createPairing({ files: FILES, onEvent: (event) => events.push(event), validate });
  return pairing
    .listen([])
    .then((port) => call(port, {}))
    .then(() => {
      assert.ok(events.some(({ type }) => type === 'visit'));
      pairing.close('test');
    });
});

test('closing while it opens leaves no server behind', () => {
  const pairing = createPairing({ files: FILES, onEvent: () => {} });
  const proxy = createProxy({ userAgent: 'x' });
  pairing.listen([18766]);
  pairing.close('test');
  proxy.listen();
  proxy.close();
  return sleep(100).then(() =>
    call(18766, {}).then(
      () => assert.fail('server still open'),
      (error) => assert.strictEqual(error.code, 'ECONNREFUSED'),
    ),
  );
});

/** Runs a check against a proxy in front of a provider made for it. */
function withProxy(onRequest, check) {
  const provider = http.createServer(onRequest);
  const open = new Set();
  provider.on('connection', (socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
  });
  const proxy = createProxy({ userAgent: 'Test/1' });
  return listen(provider).then((providerPort) =>
    proxy.listen().then((prefix) => {
      const port = Number(prefix.split(':')[2].split('/')[0]);
      const route = (name) =>
        prefix.replace(/^http:\/\/[^/]+/, '') +
        encodeURIComponent('http://127.0.0.1:' + providerPort + name);
      const done = () => {
        proxy.close();
        open.forEach((socket) => socket.destroy());
        provider.close();
      };
      return check({ port, route, open, prefix }).then(done, (error) => {
        done();
        throw error;
      });
    }),
  );
}

test('the proxy survives a token that is not ASCII', () =>
  withProxy(
    (request, response) => response.end('ok'),
    ({ port, route }) =>
      sendParts(port, [
        Buffer.concat([
          Buffer.from('GET /'),
          Buffer.alloc(32, 0xe9),
          Buffer.from('/x HTTP/1.1\r\nHost: a\r\n\r\n'),
        ]),
      ])
        .then((text) => {
          assert.ok(text.includes('403'));
          return call(port, { path: route('/') });
        })
        .then((answer) => assert.strictEqual(answer.text, 'ok')),
  ));

test('the proxy rewrites a playlist that the player asked for in parts', () =>
  withProxy(
    (request, response) => {
      const type = { 'Content-Type': 'application/vnd.apple.mpegurl' };
      response.writeHead(request.headers.range ? 206 : 200, type);
      response.end('#EXTM3U\n0.ts\n');
    },
    ({ port, route, prefix }) =>
      call(port, { path: route('/list'), headers: { Range: 'bytes=0-' } }).then((answer) => {
        assert.strictEqual(answer.status, 200);
        assert.ok(answer.text.includes(prefix));
      }),
  ));

test('the proxy gives a list of channels as it is, whatever its size', () => {
  const line = '#EXTINF:-1,Canal\nhttp://a.example.com/1.ts\n';
  const list = '#EXTM3U\n' + line.repeat(40000);
  return openRawProvider((socket) =>
    socket.end('HTTP/1.1 200 OK\r\nContent-Type: audio/x-mpegurl\r\n\r\n' + list),
  ).then((provider) =>
    openProxy('Test/1').then(({ proxy, port, route }) => {
      const address = provider.base + '/list.m3u8';
      const data = route(address).replace(/^(\/\w+)\//, '$1/data/');
      const wrong = data.replace(/^\/\w{32}/, '/' + '0'.repeat(32));
      return call(port, { path: data })
        .then((answer) => {
          assert.strictEqual(answer.status, 200);
          assert.strictEqual(answer.text.length, list.length);
          assert.ok(/User-Agent: Test\/1/i.test(provider.requests[0]));
          return call(port, { path: wrong });
        })
        .then((answer) => {
          assert.strictEqual(answer.status, 403);
          return call(port, { path: data.replace('/data/', '/other/') });
        })
        .then((answer) => {
          assert.strictEqual(answer.status, 403);
          proxy.close();
          provider.server.close();
        });
    }),
  );
});

test('the proxy answers HEAD on an endless stream and frees the provider', () =>
  withProxy(
    (request, response) => {
      response.writeHead(200, { 'Content-Type': 'video/mp2t' });
      response.write('data');
    },
    ({ port, route, open }) =>
      call(port, { method: 'HEAD', path: route('/live.ts') })
        .then((answer) => {
          assert.strictEqual(answer.headers['content-type'], 'video/mp2t');
          return sleep(50);
        })
        .then(() => assert.strictEqual(open.size, 0)),
  ));

test('the proxy frees the provider when the player gives up early', () =>
  withProxy(
    (request, response) => setTimeout(() => response.write('late'), 150),
    ({ port, route, open }) => {
      const request = http.get({ host: '127.0.0.1', port, path: route('/slow.ts'), agent: false });
      request.on('error', () => {});
      return sleep(60)
        .then(() => {
          request.abort();
          return sleep(250);
        })
        .then(() => assert.strictEqual(open.size, 0));
    },
  ));

test('the proxy shows a cut stream or playlist as a failure', () =>
  withProxy(
    (request, response) => {
      const playlist = request.url === '/cut.m3u8';
      response.writeHead(200, { 'Content-Type': playlist ? 'audio/mpegurl' : 'video/mp2t' });
      response.write(playlist ? '#EXTM3U\n0.t' : 'data');
      setTimeout(() => response.destroy(), 30);
    },
    ({ port, route }) =>
      call(port, { path: route('/cut.m3u8') })
        .then((answer) => {
          assert.strictEqual(answer.status, 502);
          return new Promise((resolve) => {
            http.get({ host: '127.0.0.1', port, path: route('/cut.ts') }, (response) => {
              let aborted = false;
              response.on('aborted', () => (aborted = true));
              response.on('close', () => resolve(aborted));
              response.resume();
            });
          });
        })
        .then((aborted) => assert.strictEqual(aborted, true)),
  ));

test('a strange playlist keeps what cannot be rewritten', () => {
  const text = '\uFEFF#EXTM3U\n#EXT-X-KEY:URI="data:text/plain,x"\nhttp://\n1.ts';
  assert.strictEqual(
    rewritePlaylist(text, 'http://a.example/', (address) => 'P:' + address),
    '#EXTM3U\n#EXT-X-KEY:URI="data:text/plain,x"\nhttp://\nP:http://a.example/1.ts',
  );
});

test('a password with a stray % reaches the provider', () => {
  const server = http.createServer((request, response) =>
    response.end(Buffer.from(request.headers.authorization.slice(6), 'base64').toString()),
  );
  return listen(server)
    .then((port) => fetchText('http://demo:100%@127.0.0.1:' + port + '/', {}, 100))
    .then((result) => {
      assert.strictEqual(result.text, 'demo:100%');
      server.close();
    });
});

test('a list can be updated while a video plays, each with its own proxy', () => {
  const methods = {};
  register(
    {
      register(name, handler) {
        methods[name] = new EventEmitter();
        if (handler) methods[name].on('request', handler);
        return methods[name];
      },
      activityManager: { create: (name, done) => done(name), complete() {} },
    },
    { diagnostic: true },
  );
  const messages = [];
  const open = (uniqueToken) =>
    new Promise((resolve) => {
      const respond = (body) => {
        if (body.type === 'ready') resolve(Number(body.prefix.split(':')[2].split('/')[0]));
      };
      const payload = { userAgent: 'Test/1' };
      const message = { payload, isSubscription: true, uniqueToken, respond };
      messages.push(message);
      methods.proxy.emit('request', message);
    });
  const isOpen = (port) =>
    call(port, {}).then(
      () => true,
      () => false,
    );
  return ['a', 'b', 'c', 'd']
    .reduce(
      (previous, token) => previous.then((ports) => open(token).then((port) => [...ports, port])),
      Promise.resolve([]),
    )
    .then((ports) => Promise.all(ports.map(isOpen)))
    .then((open) => {
      // The fourth takes the place of the oldest one.
      assert.deepStrictEqual(open, [false, true, true, true]);
      messages.forEach((message) => methods.proxy.emit('cancel', message));
    });
});

test('opening and closing fast leaves no activity behind', () => {
  const methods = {};
  let active = 0;
  register(
    {
      register(name, handler) {
        methods[name] = new EventEmitter();
        if (handler) methods[name].on('request', handler);
        return methods[name];
      },
      activityManager: {
        create: (name, done) =>
          setTimeout(() => {
            active += 1;
            done(name);
          }, 20),
        complete: () => (active -= 1),
      },
    },
    { diagnostic: true },
  );
  const cycle = (uniqueToken) => {
    // Without a payload, as a careless caller would do.
    const message = { isSubscription: true, uniqueToken, respond() {} };
    methods.proxy.emit('request', message);
    methods.proxy.emit('cancel', message);
  };
  cycle('a');
  cycle('b');
  return sleep(80).then(() => assert.strictEqual(active, 0));
});

let failed = 0;
tests
  .reduce(
    (previous, { name, run }) =>
      previous.then(run).then(
        () => console.log('ok    ' + name),
        (error) => {
          failed += 1;
          console.log('FALHA ' + name + '\n' + error.stack);
        },
      ),
    Promise.resolve(),
  )
  .then(() => {
    console.log(tests.length - failed + ' de ' + tests.length + ' no Node ' + process.version);
    // Sockets of closed sessions may linger for half a second.
    process.exit(failed ? 1 : 0);
  });
