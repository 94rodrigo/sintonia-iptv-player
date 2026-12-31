import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const guard = path.join(root, 'scripts/only-local.cjs');

/** In a process of its own: the guard changes every server of the process that loads it. */
async function run(code, isGuarded = true) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [...(isGuarded ? ['--require', guard] : []), '--eval', code],
    { timeout: 10_000 },
  );
  return JSON.parse(stdout);
}

/** Tells where a server listens, and which addresses of this computer reach it. */
const listening = (create, how) => `
  const { connect } = require('node:net');
  const addresses = ${JSON.stringify(addresses)};
  const reach = (host, port) => new Promise((resolve) => {
    const socket = connect({ host, port });
    const end = (value) => { socket.destroy(); resolve(value); };
    socket.setTimeout(2000, () => end(false));
    socket.on('connect', () => end(true)).on('error', () => end(false));
  });
  const server = ${create};
  const tell = async () => {
    const { address, port } = server.address();
    const open = [];
    for (const host of addresses) if (await reach(host, port)) open.push(host);
    console.log(JSON.stringify({ address, port, open }));
    server.close();
  };
  ${how}
`;
const outside = Object.values(networkInterfaces())
  .flat()
  .filter(({ family, internal }) => family === 'IPv4' && !internal)
  .map(({ address }) => address);
const addresses = ['127.0.0.1', '127.0.0.2', ...outside];

const TUNNEL = `require('node:net').createServer(() => undefined)`;
const SITE = `require('node:http').createServer(() => undefined)`;

describe('portas das ferramentas da LG', () => {
  // As in novacom.js and server.js of the tools, and with an address of their own.
  it.each([
    ['o túnel até a TV', TUNNEL, 'server.listen(0, null, tell);'],
    ['a página do inspetor', SITE, 'server.listen(0, tell);'],
    ['quem pede todas as redes', TUNNEL, `server.listen(0, '0.0.0.0', 511, tell);`],
    ['quem pede IPv6', TUNNEL, `server.listen(0, '::', tell);`],
    ['quem espera pelo evento', TUNNEL, `server.on('listening', tell); server.listen(0);`],
  ])('%s só atende a este computador', async (_, create, how) => {
    const { address, open } = await run(listening(create, how));
    expect(address).toBe('127.0.0.1');
    expect(open).toEqual(['127.0.0.1']);
  });

  it('sem a proteção, o mesmo túnel atende em todos os endereços', async () => {
    const { open } = await run(listening(TUNNEL, 'server.listen(0, null, tell);'), false);
    expect(open).toEqual(addresses);
  });

  it('usa a porta pedida, e avisa quando ela está ocupada', async () => {
    const told = await run(`
      const { createServer } = require('node:net');
      const first = createServer();
      first.listen(0, () => {
        const { port } = first.address();
        const second = createServer();
        second.on('error', ({ code, address, port: busy }) => {
          console.log(JSON.stringify({ code, address, isSame: busy === port }));
          first.close();
        });
        second.listen(port, null, () => undefined);
      });
    `);
    expect(told).toEqual({ code: 'EADDRINUSE', address: '127.0.0.1', isSame: true });
  });

  it.each(["{ port: 0, host: '0.0.0.0' }", "'/tmp/sintonia.sock'", "'0'", ''])(
    'recusa outra forma de abrir: listen(%s)',
    async (form) => {
      const told = await run(`
        const server = require('node:net').createServer();
        let error = null;
        try { server.listen(${form}); } catch ({ message }) { error = message; }
        console.log(JSON.stringify({ error, address: server.address() }));
        server.close();
      `);
      expect(told).toEqual({ error: 'Unexpected way to listen.', address: null });
    },
  );

  it('protege todo comando que abre o inspetor da LG', () => {
    const { scripts } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const inspectors = Object.values(scripts).filter((script) => script.includes('ares-inspect'));
    expect(inspectors).not.toEqual([]);
    for (const script of inspectors) {
      expect(script).toMatch(/^node --require \.\/scripts\/only-local\.cjs node_modules\//);
    }
  });
});
