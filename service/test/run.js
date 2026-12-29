'use strict';

// Plain Node, without a test library: this must run on Node 8.12, as on the TV.
const assert = require('assert');
const EventEmitter = require('events');
const http = require('http');
const net = require('net');
const { createPairing } = require('../src/pairing');
const { createProxy, rewritePlaylist } = require('../src/proxy');
const { closeness, fetchText, INTERNET, open } = require('../src/requests');
const { register } = require('../src/service');
const { call, FILES, listen, PAGE, sendRaw, sleep } = require('./helpers');

const tests = [];
const test = (name, run) => tests.push({ name, run });
require('./pairing')(test);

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
          const segment = encodeURIComponent(provider.base + '/live/1.ts');
          assert.strictEqual(lines[2], prefix + '2/' + segment);
          // In a playlist of the internet, the same address leads nowhere.
          return get(prefix + '0/' + segment)
            .then((refused) => assert.strictEqual(refused.status, 502))
            .then(() => get(lines[2]));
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

test('the app does not get what only the diagnostic uses', () => {
  const names = [];
  const service = {
    register(name) {
      names.push(name);
      return new EventEmitter();
    },
    activityManager: {},
  };
  register(service, { owner: 'com.sintonia.tv', page: PAGE, diagnostic: false });
  assert.deepStrictEqual(names, ['proxy', 'pairing', 'answer']);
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
  register(service, { owner: 'com.sintonia.tv', page: PAGE, diagnostic: true });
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
      return Promise.all([1, 2, 3].map(() => sendRaw(port, [request], 80)))
        .then((answers) => {
          answers.forEach((answer) => assert.ok(answer.startsWith('HTTP/1.1 200')));
          return sleep(100);
        })
        .then(() => {
          assert.strictEqual(provider.requests.length, 3);
          assert.strictEqual(provider.open, 0);
          const playing = sendRaw(port, [request], 2000);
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
    { owner: 'com.sintonia.tv', page: PAGE },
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
      sendRaw(port, ['GET /' + '\xe9'.repeat(32) + '/x HTTP/1.1\r\nHost: a\r\n\r\n'], 400)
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

test('the proxy recognizes a playlist by how it begins, whatever its type', () =>
  withProxy(
    (request, response) => {
      response.writeHead(200, { 'Content-Type': 'video/mp2t' });
      if (request.url === '/short') response.end('G');
      else if (request.url === '/empty') response.end();
      else {
        // In pieces, with the mark that some files begin with.
        response.write(Buffer.from([0xef, 0xbb]));
        setTimeout(() => response.write(Buffer.from([0xbf, 0x23, 0x45])), 20);
        setTimeout(() => response.end('XTM3U\nhttp%3A%2F%2F192.168.0.1%2Fx\n'), 40);
      }
    },
    ({ port, route, prefix }) =>
      call(port, { path: route('/list') })
        .then(({ text, headers }) => {
          assert.strictEqual(headers['content-type'], 'application/vnd.apple.mpegurl');
          const address = text.split('\n')[1];
          // An address inside another one stays a name in the server of the list.
          assert.ok(address.startsWith(prefix + '2/http%3A%2F%2F127.0.0.1'), address);
          return call(port, { path: route('/short') });
        })
        .then(({ text, headers }) => {
          assert.strictEqual(text, 'G');
          assert.strictEqual(headers['content-type'], 'video/mp2t');
          return call(port, { path: route('/empty') });
        })
        .then(({ status, text }) => {
          assert.strictEqual(status, 200);
          assert.strictEqual(text, '');
        }),
  ));

test('the proxy limits a playlist whatever its success is called, and asks again once', () => {
  let asked = 0;
  return withProxy(
    (request, response) => {
      asked += 1;
      response.writeHead(Number(request.url.slice(1)), { 'Content-Type': 'video/mp2t' });
      response.end('#EXTM3U\nhttp://192.168.0.1/x\n');
    },
    ({ port, route, prefix }) =>
      call(port, { path: route('/203') })
        .then(({ text }) => {
          assert.strictEqual(text.split('\n')[1].indexOf(prefix), 0);
          asked = 0;
          return call(port, { path: route('/206'), headers: { Range: 'bytes=0-' } });
        })
        .then(({ status }) => {
          assert.strictEqual(status, 502);
          assert.strictEqual(asked, 2);
        }),
  );
});

test('the first address may also be kept away from the home', () =>
  withProxy(
    (request, response) => response.end('inside'),
    ({ port, route }) => {
      const at = (level) => route('/x').replace(/^(\/\w+)\//, '$1/' + level + '/');
      return call(port, { path: at('0') })
        .then(({ status }) => {
          assert.strictEqual(status, 502);
          return call(port, { path: at('data/0') });
        })
        .then(({ status }) => {
          assert.strictEqual(status, 502);
          return call(port, { path: at('data/2') });
        })
        .then(({ text }) => assert.strictEqual(text, 'inside'));
    },
  ));

test('a proxy that nobody uses ends by itself', () => {
  let ended = 0;
  const proxy = createProxy({ userAgent: 'x', idle: 60, onIdle: () => (ended += 1) });
  return proxy
    .listen()
    .then(() => sleep(40))
    .then(() => assert.strictEqual(ended, 0))
    .then(() => sleep(120))
    .then(() => {
      assert.strictEqual(ended, 1);
      proxy.close();
    });
});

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
    { owner: 'com.sintonia.tv', page: PAGE },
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
    { owner: 'com.sintonia.tv', page: PAGE },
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

test('does not go on reading a redirect that never ends', () =>
  openRawProvider((socket) => {
    socket.write('HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\n\r\n');
    const send = () => {
      if (socket.destroyed) return;
      socket.write(Buffer.alloc(1880));
      setTimeout(send, 5);
    };
    send();
  }).then((provider) =>
    fetchText(provider.base + '/x', {}, 1000)
      .then(
        () => assert.fail('should fail'),
        // Of the next address, and not of the connection that was ended.
        (error) => assert.strictEqual(error.code, 'ECONNREFUSED'),
      )
      .then(() => sleep(50))
      .then(() => {
        assert.strictEqual(provider.open, 0);
        provider.server.close();
      }),
  ));

test('a pairing that ends by itself lets the service rest', () => {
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
        create(name, done) {
          active += 1;
          done(name);
        },
        complete: () => (active -= 1),
      },
    },
    { owner: 'com.sintonia.tv', page: PAGE },
  );
  let ended = null;
  return new Promise((resolve) => {
    const respond = (body) => {
      if (body.type === 'ready') resolve(body.port);
      if (body.type === 'closed') ended = body.reason;
    };
    methods.pairing.emit('request', {
      payload: {},
      isSubscription: true,
      uniqueToken: 'a',
      respond,
    });
  })
    .then((port) => {
      assert.strictEqual(active, 1);
      const headers = {
        'Content-Type': 'application/json',
        Origin: 'http://127.0.0.1:' + port,
      };
      const devices = Array.from({ length: 50 }, (_, index) => '127.0.1.' + (index + 1));
      return devices.reduce(
        (previous, localAddress) =>
          previous.then(() =>
            call(port, { method: 'POST', path: '/messages', headers, localAddress }, 'null'),
          ),
        Promise.resolve(),
      );
    })
    .then(() => {
      assert.strictEqual(ended, 'attempts');
      assert.strictEqual(active, 0);
    });
});

test('refuses only a call that clearly comes from another app', () => {
  const methods = {};
  const service = {
    register(name, handler) {
      methods[name] = new EventEmitter();
      if (handler) methods[name].on('request', handler);
      return methods[name];
    },
    activityManager: { create() {}, complete() {} },
  };
  register(service, { owner: 'com.sintonia.tv', page: PAGE });
  const isRefused = (name, sender) => {
    let refused = false;
    const respond = ({ errorText }) => {
      refused = refused || errorText === 'denied';
    };
    // Without a subscription, so that nothing opens.
    methods[name].emit('request', { sender, payload: { action: 'accept' }, respond });
    return refused;
  };
  ['com.other.app', 'com.other.app 12', 'com.sintonia.tvfake', 'com.sintonia'].forEach((sender) => {
    assert.strictEqual(isRefused('pairing', sender), true, sender);
    assert.strictEqual(isRefused('proxy', sender), true, sender);
  });
  [undefined, null, '', 'com.sintonia.tv', 'com.sintonia.tv 1001', 'com.sintonia.tv-7'].forEach(
    (sender) => assert.strictEqual(isRefused('pairing', sender), false, String(sender)),
  );
  // Nothing is being paired.
  assert.strictEqual(isRefused('answer', 'com.sintonia.tv'), true);
});

test('knows how close an address is', () => {
  const expected = [
    ['127.0.0.1', 2],
    ['::1', 2],
    ['::ffff:127.0.0.1', 2],
    ['::ffff:7f00:1', 2],
    ['::ffff:c0a8:a', 1],
    ['::ffff:808:808', 0],
    ['0.0.0.0', 2],
    ['192.168.0.10', 1],
    ['::ffff:10.0.0.1', 1],
    ['172.31.0.1', 1],
    ['fd00::1', 1],
    ['fe80::1', 1],
    ['172.32.0.1', 0],
    ['8.8.8.8', 0],
    ['2001:db8::1', 0],
  ];
  expected.forEach(([ip, level]) => assert.strictEqual(closeness(ip), level, ip));
});

test('a server of the internet cannot lead to the TV or to the home', () =>
  openProvider().then(({ server, base }) => {
    const { port } = server.address();
    const refused = (address) =>
      open(address, {}, INTERNET).then(
        () => assert.fail('reached ' + address),
        (error) => assert.strictEqual(error.code, 'local-network', address),
      );
    // By its number, by a name, and in the ways to write the same address.
    return refused(base + '/moved')
      .then(() => refused('http://localhost:' + port + '/moved'))
      .then(() => refused('http://2130706433:' + port + '/moved'))
      .then(() => refused('http://[::1]:' + port + '/moved'))
      .then(() => open(base + '/moved', { 'User-Agent': 'Test/1' }))
      .then(({ response }) => {
        assert.strictEqual(response.statusCode, 200);
        response.destroy();
        server.close();
      });
  }));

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
