import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
export const chromium68 = path.join(root, '.cache/chromium68/chrome-linux/chrome');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads until the value is accepted. Returns the last one if it never is. */
export async function poll(read, accept, attempts = 50) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = await read();
    if (accept(value)) return value;
    await sleep(100);
  }
  return read();
}

/** Listens only to the `domains`: some of them keep what the page writes. */
export function connect(url, domains = ['Page', 'Runtime', 'Log']) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const errors = [];
  const listeners = new Map();
  let nextId = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const { text, exception } = message.params.exceptionDetails;
      errors.push(exception?.description ?? text);
    } else if (
      message.method === 'Runtime.consoleAPICalled' &&
      ['error', 'warning'].includes(message.params.type)
    ) {
      errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      errors.push(message.params.entry.text);
    }
    listeners.get(message.method)?.(message.params);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      nextId += 1;
      pending.set(nextId, { resolve, reject });
      socket.send(JSON.stringify({ id: nextId, method, params }));
    });
  /** Runs an expression in the page and returns its value. */
  const evaluate = async (expression) => {
    const { result } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return result.value;
  };
  const on = (method, listener) => listeners.set(method, listener);
  const closed = new Promise((resolve) => socket.addEventListener('close', resolve));
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', async () => {
      for (const domain of domains) await send(`${domain}.enable`);
      resolve({ send, evaluate, on, errors, closed, close: () => socket.close() });
    });
    socket.addEventListener('error', () => reject(new Error('Falha ao conectar no navegador.')));
  });
}

/** Opens a headless browser with a temporary profile. */
export async function openBrowser(binary, extraArguments = []) {
  const profile = mkdtempSync(path.join(tmpdir(), 'sintonia-browser-'));
  const args = [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--window-size=1920,1080',
    '--lang=en-US',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    ...extraArguments,
  ];
  const env = { ...process.env };
  if (binary === chromium68) {
    // This 2018 build cannot use the sandbox on current Ubuntu. It opens only
    // our own local files.
    args.push('--no-sandbox');
    // It also crashes while reading the font settings of current distributions,
    // so it gets a minimal file of its own. The font cache is kept between
    // runs: rebuilding it takes most of the test time.
    const fontCache = path.join(root, '.cache/chromium68/fonts');
    mkdirSync(fontCache, { recursive: true });
    env.FONTCONFIG_FILE = path.join(profile, 'fonts.conf');
    writeFileSync(
      env.FONTCONFIG_FILE,
      `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig><dir>/usr/share/fonts</dir><cachedir>${fontCache}</cachedir></fontconfig>`,
    );
  }
  const browser = spawn(binary, [...args, 'about:blank'], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env,
  });
  const exited = new Promise((resolve) => browser.once('close', resolve));
  const close = async () => {
    browser.kill('SIGKILL');
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const port = await new Promise((resolve, reject) => {
      let output = '';
      browser.stderr.on('data', (chunk) => {
        output += chunk;
        const match = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(output);
        if (match) resolve(match[1]);
      });
      browser.once('error', reject);
      browser.once('close', () => reject(new Error(`O navegador não abriu:\n${output}`)));
    });
    // The first page may come a little after the port.
    const first = await poll(
      async () => {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        return targets.find(({ type }) => type === 'page');
      },
      Boolean,
      100,
    );
    if (!first) throw new Error('O navegador abriu sem nenhuma página.');
    const page = await connect(first.webSocketDebuggerUrl);
    const newPage = async () => {
      const { targetId } = await page.send('Target.createTarget', { url: 'about:blank' });
      return connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
    };
    return { page, newPage, close, pid: browser.pid, inspect: first.webSocketDebuggerUrl };
  } catch (error) {
    await close();
    throw error;
  }
}
