'use strict';

const assert = require('assert');
const http = require('http');
const nacl = require('tweetnacl');
const { readKey, readList } = require('../src/list');
const { createPairing, pieceNonce } = require('../src/pairing');
const { createRelay } = require('../src/relay');
const { call, FILES, sendRaw, sleep } = require('./helpers');

const LIST = {
  type: 'xtream',
  name: 'Sala é aqui',
  address: 'http://tv.example.com',
  username: 'ana',
  password: 'maçã',
};
const encode = (bytes) => Buffer.from(bytes).toString('base64');

/** A pairing session, and as many pages as the test wants. */
function openPairing(limits, asks) {
  const events = [];
  const pairing = createPairing({
    files: FILES,
    onEvent: (event) => events.push(event),
    limits,
    asks,
  });
  return pairing.listen([]).then((port) => {
    const last = (type) => events.filter((event) => event.type === type).pop();
    const count = (type) => events.filter((event) => event.type === type).length;
    const post = (path, body, headers, options) =>
      call(
        port,
        Object.assign(
          {
            method: 'POST',
            path,
            headers: Object.assign(
              { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + port },
              headers,
            ),
          },
          options,
        ),
        body,
      );
    /** The page of one device. `from` is another address of this computer. */
    const openPage = (from) =>
      call(port, { path: '/session' }).then(({ json }) => {
        const keys = nacl.box.keyPair();
        const key = new Uint8Array(Buffer.from(json.publicKey, 'base64'));
        const shared = nacl.box.before(key, keys.secretKey);
        const fileKey = nacl.randomBytes(32);
        // From another address, the TV must also be called by another one.
        const at = from && { host: from, localAddress: from };
        const headers = from && { Host: from + ':' + port, Origin: 'http://' + from + ':' + port };
        const seal = (content) => {
          const nonce = nacl.randomBytes(24);
          const text = new Uint8Array(Buffer.from(JSON.stringify(content)));
          return JSON.stringify({
            id: json.id,
            publicKey: encode(keys.publicKey),
            nonce: encode(nonce),
            box: encode(nacl.box.after(text, nonce, shared)),
          });
        };
        const send = (content) => post('/messages', seal(content), headers, at);
        return {
          seal,
          send,
          pair: (pin) => send({ type: 'pair', pin: pin || last('pin').pin }),
          list: (list) => send({ type: 'list', list: list || LIST, key: encode(fileKey) }),
          key: (value) => send({ type: 'key', value }),
          piece: (index, bytes) =>
            post(
              '/pieces/' + index,
              Buffer.from(nacl.secretbox(new Uint8Array(bytes), pieceNonce(index), fileKey)),
              { 'Content-Type': 'application/octet-stream' },
            ),
        };
      });
    const state = () => call(port, { path: '/state' }).then(({ json }) => json);
    const wrong = () => (last('pin').pin === '000000' ? '111111' : '000000');
    return { pairing, port, events, last, count, post, openPage, state, wrong };
  });
}

/** Up to the point where the TV waits for the user. */
const received = (session, list) =>
  session.openPage().then((page) =>
    page
      .pair()
      .then(() => page.list(list))
      .then((answer) => {
        assert.strictEqual(answer.status, 200, answer.text);
        return page;
      }),
  );

const refusesConnections = (port) =>
  call(port, {}).then(
    () => assert.fail('server still open'),
    (error) => assert.strictEqual(error.code, 'ECONNREFUSED'),
  );

module.exports = (test) => {
  test('connects a device, receives its list and says goodbye', () =>
    openPairing({ farewell: 80 }).then((session) =>
      received(session)
        .then(() => {
          assert.strictEqual(session.count('paired'), 1);
          const { list } = session.last('received');
          assert.deepStrictEqual(
            list,
            Object.assign({ output: 'hls', guide: '', userAgent: '' }, LIST),
          );
          return session.state();
        })
        .then(({ state }) => {
          assert.strictEqual(state, 'waiting');
          return session.pairing.accept();
        })
        .then((address) => {
          assert.strictEqual(address, null);
          // The app leaves the screen at once, and the page still hears of it.
          session.pairing.close('cancelled');
          return session.state();
        })
        .then(({ state }) => {
          assert.strictEqual(state, 'done');
          return sleep(120);
        })
        .then(() => refusesConnections(session.port)),
    ));

  test('neither the PIN nor the account travels in the clear', () =>
    openPairing().then((session) =>
      session.openPage().then((page) => {
        const { pin } = session.last('pin');
        assert.strictEqual(page.seal({ type: 'pair', pin }).includes(pin), false);
        const sealed = page.seal({ type: 'list', list: LIST });
        [LIST.username, LIST.address, encode(LIST.username)].forEach((secret) =>
          assert.strictEqual(sealed.includes(secret), false),
        );
        session.pairing.close('test');
      }),
    ));

  test('the PIN connects one device, and only once', () =>
    openPairing().then((session) =>
      Promise.all([1, 2, 3, 4].map(() => session.openPage()))
        .then((pages) => {
          const { pin } = session.last('pin');
          return Promise.all(pages.map((page) => page.pair(pin))).then((answers) => {
            const statuses = answers.map(({ status }) => status);
            assert.deepStrictEqual(statuses.slice().sort(), [200, 409, 409, 409]);
            assert.strictEqual(session.count('paired'), 1);
            const winner = pages[statuses.indexOf(200)];
            const loser = pages[statuses.indexOf(409)];
            // The first answer may be lost on the way, and the page asks again.
            return winner
              .pair(pin)
              .then((answer) => assert.strictEqual(answer.status, 200))
              .then(() => loser.list())
              .then((answer) => assert.strictEqual(answer.json.error, 'taken'));
          });
        })
        .then(() => {
          assert.strictEqual(session.last('received'), undefined);
          session.pairing.close('test');
        }),
    ));

  test('a list without the PIN goes nowhere', () =>
    openPairing().then((session) =>
      session
        .openPage()
        .then((page) => page.list())
        .then((answer) => {
          assert.strictEqual(answer.json.error, 'unpaired');
          assert.strictEqual(session.last('received'), undefined);
          session.pairing.close('test');
        }),
    ));

  test('makes the next attempt of the same device wait after a wrong PIN', () =>
    openPairing({ firstWait: 60 }).then((session) =>
      session.openPage().then((page) =>
        page
          .pair(session.wrong())
          .then((answer) => {
            assert.strictEqual(answer.status, 403);
            assert.deepStrictEqual(answer.json, { error: 'pin', wait: 60, left: 4 });
            return page.pair();
          })
          .then((answer) => {
            assert.strictEqual(answer.status, 429);
            return sleep(80);
          })
          .then(() => page.pair())
          .then((answer) => {
            assert.strictEqual(answer.status, 200);
            session.pairing.close('test');
          }),
      ),
    ));

  test('blocks the device that insists, and not the others', () =>
    openPairing({ firstWait: 0, errorsPerDevice: 3 }).then((session) =>
      Promise.all([session.openPage('127.0.0.2'), session.openPage('127.0.0.3')]).then(
        ([bad, good]) => {
          const { pin } = session.last('pin');
          const errors = [];
          const insist = () =>
            bad.pair(session.wrong()).then((answer) => errors.push(answer.json.error));
          return insist()
            .then(insist)
            .then(insist)
            .then(insist)
            .then(() => bad.pair(pin))
            .then((answer) => {
              assert.deepStrictEqual(errors, ['pin', 'pin', 'blocked', 'blocked']);
              assert.strictEqual(answer.json.error, 'blocked');
              // Nobody changes the PIN that another person is typing.
              assert.strictEqual(session.last('pin').pin, pin);
              return good.pair(pin);
            })
            .then((answer) => {
              assert.strictEqual(answer.status, 200, answer.text);
              session.pairing.close('test');
            });
        },
      ),
    ));

  test('closes after too many errors of all the devices', () =>
    openPairing({ firstWait: 0, errorsPerSession: 4, errorsPerDevice: 3 }).then((session) =>
      Promise.all(['127.0.0.2', '127.0.0.3'].map((from) => session.openPage(from))).then(
        ([first, second]) =>
          first
            .pair(session.wrong())
            .then(() => first.pair(session.wrong()))
            .then(() => second.pair(session.wrong()))
            .then(() => second.pair(session.wrong()))
            .then((answer) => {
              assert.strictEqual(answer.json.error, 'closed');
              assert.strictEqual(session.last('closed').reason, 'attempts');
              return refusesConnections(session.port);
            }),
      ),
    ));

  test('what cannot be opened counts as an error', () =>
    openPairing({ firstWait: 0, errorsPerDevice: 2 }).then((session) =>
      session.openPage().then((page) => {
        const message = JSON.parse(page.seal({ type: 'pair', pin: session.last('pin').pin }));
        message.box = encode(nacl.randomBytes(80));
        const send = () => session.post('/messages', JSON.stringify(message));
        return send()
          .then((answer) => {
            assert.strictEqual(answer.json.error, 'invalid');
            return send();
          })
          .then((answer) => {
            assert.strictEqual(answer.json.error, 'blocked');
            session.pairing.close('test');
          });
      }),
    ));

  test('changes the PIN when it expires and ends the session on time', () =>
    openPairing({ pinLifetime: 40, sessionLifetime: 100 }).then((session) =>
      sleep(160).then(() => {
        assert.ok(session.count('pin') >= 2);
        assert.strictEqual(session.last('closed').reason, 'time');
      }),
    ));

  test('a connected device has time to type, with no new PIN on the way', () =>
    openPairing({ pinLifetime: 50 }).then((session) =>
      session.openPage().then((page) =>
        page
          .pair()
          .then(() => sleep(120))
          .then(() => page.list())
          .then((answer) => {
            assert.strictEqual(answer.status, 200);
            assert.strictEqual(session.count('pin'), 1);
            session.pairing.close('test');
          }),
      ),
    ));

  test('a refused list may be corrected, and a recording of it is worth nothing', () =>
    openPairing().then((session) =>
      session.openPage().then((page) => {
        const recorded = page.seal({ type: 'list', list: LIST });
        return page
          .pair()
          .then(() => session.post('/messages', recorded))
          .then((answer) => {
            assert.strictEqual(answer.status, 200);
            session.pairing.reject();
            return session.state();
          })
          .then(({ state, rejected }) => {
            assert.deepStrictEqual([state, rejected], ['filling', true]);
            return session.post('/messages', recorded);
          })
          .then((answer) => {
            assert.strictEqual(answer.status, 409);
            // The same message, written in another way.
            const message = JSON.parse(recorded);
            message.nonce = ' ' + message.nonce;
            return session.post('/messages', JSON.stringify(message));
          })
          .then((answer) => {
            assert.strictEqual(answer.status, 409);
            assert.strictEqual(session.count('received'), 1);
            return page.list(Object.assign({}, LIST, { name: 'Outra' }));
          })
          .then((answer) => {
            assert.strictEqual(answer.status, 200);
            assert.strictEqual(session.last('received').list.name, 'Outra');
            session.pairing.close('test');
          });
      }),
    ));

  test('what the TV asks about does not change, and the page is told', () =>
    openPairing().then((session) =>
      received(session).then((page) =>
        // The answer was lost, and the page sends the same again.
        page
          .list()
          .then((answer) => {
            assert.strictEqual(answer.status, 200);
            return page.list(Object.assign({}, LIST, { name: 'Outra' }));
          })
          .then((answer) => {
            assert.deepStrictEqual([answer.status, answer.json.error], [409, 'waiting']);
            assert.strictEqual(session.count('received'), 1);
            return session.pairing.accept();
          })
          .then(() => page.list())
          .then((answer) => {
            assert.strictEqual(answer.status, 200);
            session.pairing.close('test');
          }),
      ),
    ));

  test('a file needs a key of its own, which another tab does not have', () =>
    openPairing({ firstWait: 0 }).then((session) => {
      const file = { type: 'file', name: 'Arquivo', size: 10 };
      return session.openPage().then((page) =>
        page
          .pair()
          .then(() => page.send({ type: 'list', list: file }))
          .then((answer) => {
            assert.strictEqual(answer.status, 400);
            return page.list(file);
          })
          .then((answer) => {
            assert.strictEqual(answer.status, 200);
            assert.strictEqual(JSON.stringify(session.last('received')).includes('key'), false);
            return page.send({ type: 'list', list: file, key: encode(nacl.randomBytes(32)) });
          })
          .then((answer) => {
            assert.strictEqual(answer.json.error, 'waiting');
            session.pairing.close('test');
          }),
      );
    }));

  test('nobody else can end what the user already connected', () =>
    openPairing({ firstWait: 0, errorsPerSession: 3, errorsPerDevice: 2 }).then((session) =>
      received(session).then((page) =>
        session.openPage('127.0.0.2').then((stranger) => {
          const junk = Object.assign(JSON.parse(page.seal({})), { box: encode(Buffer.alloc(80)) });
          const attempts = [
            () => stranger.list(),
            () => stranger.pair('000000'),
            () => session.post('/messages', 'null'),
            // With the key of the connected device, which travels in the open.
            () => session.post('/messages', JSON.stringify(junk)),
            () => session.post('/messages', JSON.stringify(junk)),
          ];
          const errors = [];
          return attempts
            .reduce(
              (previous, attempt) =>
                previous.then(attempt).then(({ json }) => errors.push(json.error)),
              Promise.resolve(),
            )
            .then(() => {
              assert.deepStrictEqual(errors, ['taken', 'taken', 'invalid', 'invalid', 'invalid']);
              assert.strictEqual(session.last('closed'), undefined);
              return page.list();
            })
            .then((answer) => {
              assert.strictEqual(answer.status, 200, answer.text);
              session.pairing.close('test');
            });
        }),
      ),
    ));

  test('a message without the PIN makes the device wait', () =>
    openPairing({ firstWait: 60 }).then((session) =>
      session.openPage().then((page) =>
        page
          .list()
          .then(() => page.list())
          .then((answer) => {
            assert.strictEqual(answer.status, 429);
            session.pairing.close('test');
          }),
      ),
    ));

  test('the app hears that a file is coming before its first piece', () => {
    const relay = createRelay(4);
    return relay
      .listen()
      .then((address) => new Promise((resolve) => http.get(address, resolve)))
      .then((response) => {
        assert.strictEqual(response.statusCode, 200);
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        const ended = new Promise((resolve) => response.on('end', resolve));
        return relay
          .push(Buffer.from('list'))
          .then(() => relay.end())
          .then(() => ended)
          .then(() => {
            assert.strictEqual(text, 'list');
            relay.close();
          });
      });
  });

  test('a new PIN lets go of the device that was connected', () =>
    openPairing().then((session) =>
      received(session).then((page) => {
        const { pin } = session.last('pin');
        session.pairing.renew();
        assert.strictEqual(session.count('pin'), 2);
        assert.notStrictEqual(session.last('pin').pin, pin);
        return session.pairing
          .accept()
          .then(
            () => assert.fail('accepted a list that is gone'),
            () => page.list(),
          )
          .then((answer) => {
            assert.strictEqual(answer.json.error, 'unpaired');
            session.pairing.close('test');
          });
      }),
    ));

  test('accepts only known fields, short and clean', () => {
    const refused = [
      null,
      'x',
      [],
      {},
      { type: 'other' },
      { type: 'xtream', name: 7 },
      { type: 'xtream', name: 'x'.repeat(41) },
      { type: 'm3u', address: 'x'.repeat(2049) },
      { type: 'm3u', userAgent: 'a\r\nX: 1' },
      { type: 'file' },
      { type: 'file', size: 0 },
      { type: 'file', size: 1.5 },
      { type: 'file', size: '10' },
      { type: 'file', size: 500 * 1024 * 1024 },
    ];
    refused.forEach((data) => assert.strictEqual(readList(data), null, JSON.stringify(data)));
    const clean = readList(JSON.parse('{"type":"m3u","id":"x","__proto__":{"a":1},"output":"z"}'));
    assert.deepStrictEqual(Object.keys(clean).sort(), [
      'address',
      'guide',
      'name',
      'output',
      'password',
      'type',
      'userAgent',
      'username',
    ]);
    assert.strictEqual(clean.output, 'hls');
    const file = readList({ type: 'file', size: 10, address: 'http://a.example', password: 'x' });
    assert.deepStrictEqual([file.address, file.password, file.size], ['', '', 10]);
  });

  test('hands a file to the app while it arrives', () =>
    openPairing({ farewell: 60 }).then((session) => {
      const content = Buffer.from(
        '#EXTM3U\n#EXTINF:-1,Ação\nhttp://tv.example.com/1\n'.repeat(900),
      );
      const half = 20000;
      const list = { type: 'file', name: 'Arquivo', size: content.length };
      return received(session, list).then((page) =>
        session.pairing.accept().then((address) => {
          assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/.test(address));
          const url = new (require('url').URL)(address);
          const first = page.piece(0, content.slice(0, half));
          let taken = false;
          first.then(() => {
            taken = true;
          });
          return sleep(60)
            .then(() => {
              // Nobody is reading yet, so the page waits.
              assert.strictEqual(taken, false);
              return Promise.all([
                call(Number(url.port), { path: url.pathname }),
                first
                  .then((answer) => {
                    assert.deepStrictEqual(answer.json, { ok: true, received: half });
                    // Its answer was lost: the same piece again is not repeated.
                    return page.piece(0, content.slice(0, half));
                  })
                  .then((answer) => {
                    assert.strictEqual(answer.json.received, half);
                    return page.piece(2, content.slice(half));
                  })
                  .then((answer) => {
                    assert.strictEqual(answer.status, 409);
                    return page.piece(1, content.slice(half));
                  }),
              ]);
            })
            .then(([file, end]) => {
              assert.strictEqual(end.json.received, content.length);
              assert.strictEqual(file.text, content.toString('utf8'));
              return call(Number(url.port), { path: url.pathname });
            })
            .then((answer) => {
              // Read only once.
              assert.strictEqual(answer.status, 404);
              return session.state();
            })
            .then(({ state }) => {
              assert.strictEqual(state, 'done');
              session.pairing.close('cancelled');
              return sleep(100);
            })
            .then(() =>
              Promise.all([refusesConnections(session.port), refusesConnections(Number(url.port))]),
            );
        }),
      );
    }));

  test('a file stops when the app gives up or something strange comes', () =>
    openPairing({ firstWait: 0 }).then((session) =>
      received(session, { type: 'file', name: 'Arquivo', size: 1000 }).then((page) =>
        session.pairing.accept().then((address) => {
          const reading = http.get(address, (response) => {
            response.on('error', () => {});
            response.on('data', () => {});
          });
          reading.on('error', () => {});
          return page
            .piece(0, Buffer.alloc(1001))
            .then((answer) => {
              assert.strictEqual(answer.status, 400);
              return session.openPage().then((other) => other.piece(0, Buffer.alloc(10)));
            })
            .then((answer) => {
              // From a device that is not the one that is connected.
              assert.strictEqual(answer.json.error, 'invalid');
              return page.piece(0, Buffer.alloc(500));
            })
            .then((answer) => {
              assert.strictEqual(answer.status, 200, answer.text);
              reading.abort();
              return sleep(30);
            })
            .then(() => page.piece(1, Buffer.alloc(500)))
            .then((answer) => {
              assert.strictEqual(answer.status, 410);
              session.pairing.close('test');
            });
        }),
      ),
    ));

  test('refuses other hosts, origins, types and sizes', () =>
    openPairing({ bodyBytes: 500, firstWait: 0 }).then((session) => {
      const status = (promise, expected) =>
        promise.then((answer) => assert.strictEqual(answer.status, expected, answer.text));
      const { port } = session;
      const post = (body, headers) => session.post('/messages', body, headers);
      return status(call(port, { headers: { Host: 'evil.example:' + port } }), 403)
        .then(() => status(post('{}', { Origin: 'http://evil.example' }), 403))
        .then(() => status(call(port, { method: 'POST', path: '/messages' }), 403))
        .then(() => status(post('{}', { 'Content-Type': 'text/plain' }), 415))
        .then(() => status(post('x'.repeat(501)), 413))
        .then(() => status(post('{"id":"other"}'), 410))
        .then(() => status(session.post('/pieces/0', 'x'), 415))
        .then(() =>
          status(
            session.post('/pieces/0', 'x', { 'Content-Type': 'application/octet-stream' }),
            409,
          ),
        )
        .then(() => status(post('{'), 403))
        .then(() => status(post('null'), 403))
        .then(() => status(call(port, { path: '/__proto__' }), 404))
        .then(() => status(call(port, { method: 'PUT' }), 405))
        .then(() => call(port, {}))
        .then((answer) => {
          assert.strictEqual(answer.text, 'page');
          assert.strictEqual(session.count('visit'), 1);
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

  test('ends the connections that say nothing, and the ones in excess', () =>
    openPairing({ requestTime: 80, connectionsPerDevice: 3 }).then((session) => {
      const started = Date.now();
      const slow = ['GET / HTTP/1.1\r\n', 'X: '].concat(Array(40).fill('a'));
      return Promise.all([1, 2, 3, 4, 5].map(() => sendRaw(session.port, slow, 2000)))
        .then(() => {
          assert.ok(Date.now() - started < 600, 'took ' + (Date.now() - started) + ' ms');
          return call(session.port, {});
        })
        .then((answer) => {
          assert.strictEqual(answer.status, 200);
          session.pairing.close('test');
        });
    }));

  test('the pairing survives truncated bodies and malformed requests', () =>
    openPairing().then((session) => {
      const { port } = session;
      const host = 'Host: 127.0.0.1:' + port + '\r\n';
      const post = (length) =>
        'POST /messages HTTP/1.1\r\n' +
        host +
        'Origin: http://127.0.0.1:' +
        port +
        '\r\nContent-Type: application/json\r\nContent-Length: ' +
        length +
        '\r\n\r\n';
      const requests = [
        [post(500) + '{"id"'],
        ['GET'],
        ['\x00\x01\x02'],
        ['GET / HTTP/1.1\r\n\r\n'],
        ['GET /\xe9\xff HTTP/1.1\r\n' + host + '\r\n'],
        ['CONNECT a:1 HTTP/1.1\r\nHost: a\r\n\r\n'],
        ['GET / HTTP/1.1\r\n' + host + 'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n'],
        ['GET / HTTP/1.1\r\nX: ' + 'a'.repeat(100000) + '\r\n\r\n'],
        [('GET / HTTP/1.1\r\n' + host + '\r\n').repeat(20)],
        [post(70000), 'x'.repeat(70000) + 'GET / HTTP/1.1\r\n\r\n'],
      ];
      return requests
        .reduce(
          (previous, parts) => previous.then(() => sendRaw(port, parts, 60)),
          Promise.resolve(),
        )
        .then(() => session.openPage())
        .then((page) => page.pair())
        .then((answer) => {
          assert.strictEqual(answer.status, 200, answer.text);
          session.pairing.close('test');
        });
    }));

  test('the pairing for a key takes a key, and nothing else', () =>
    openPairing({ firstWait: 0 }, 'key').then((session) =>
      session.openPage().then((page) =>
        page
          .key('chave-de-teste')
          .then((answer) => assert.strictEqual(answer.status, 403))
          .then(() => page.pair())
          .then(() => page.list())
          .then((answer) => assert.strictEqual(answer.status, 400))
          .then(() => page.key('two words'))
          .then((answer) => assert.strictEqual(answer.status, 400))
          .then(() => page.key('chave-de-teste'))
          .then((answer) => {
            assert.strictEqual(answer.status, 200, answer.text);
            assert.deepStrictEqual(session.last('key'), { type: 'key', key: 'chave-de-teste' });
            assert.strictEqual(session.count('received'), 0);
            return session.pairing.accept();
          })
          .then((address) => {
            assert.strictEqual(address, null);
            return session.state();
          })
          .then(({ state }) => {
            assert.strictEqual(state, 'done');
            session.pairing.close('test');
          }),
      ),
    ));

  test('the pairing for a list takes no key', () =>
    openPairing({ firstWait: 0 }).then((session) =>
      session.openPage().then((page) =>
        page
          .pair()
          .then(() => page.key('chave-de-teste'))
          .then((answer) => {
            assert.strictEqual(answer.status, 400);
            assert.strictEqual(session.count('key'), 0);
            session.pairing.close('test');
          }),
      ),
    ));

  test('a key has only the letters that keys have', () => {
    assert.strictEqual(readKey('Ab_9.~+/=-'), 'Ab_9.~+/=-');
    ['', 'short', 'a'.repeat(257), 'two words', 'with&other=1', 'line\nbreak', null, {}].forEach(
      (value) => assert.strictEqual(readKey(value), null),
    );
    return Promise.resolve();
  });
};
