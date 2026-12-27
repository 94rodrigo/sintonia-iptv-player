import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const chrome = path.join(root, '.cache/chromium68/chrome-linux/chrome');
const page = path.join(root, 'app/dist/index.html');
const shots = path.join(root, 'build/smoke');
// The first run also builds the font cache, which takes about 25 s.
const TIMEOUT_MS = 60_000;
const BACK_KEY = 461;

const translations = Object.fromEntries(
  ['en', 'pt-BR'].map((language) => [
    language,
    JSON.parse(readFileSync(path.join(root, `app/src/i18n/${language}.json`), 'utf8')),
  ]),
);

for (const [file, hint] of [
  [chrome, 'npm run chromium68'],
  [page, 'npm run build'],
]) {
  if (!existsSync(file)) {
    console.error(`Falta ${path.relative(root, file)}. Rode ${hint}.`);
    process.exit(1);
  }
}

/** Runs in the page: what the user sees, plus any text that does not fit. */
function readScreen() {
  const all = [...document.querySelectorAll('#root *')];
  return {
    agent: navigator.userAgent,
    language: document.documentElement.lang,
    text: document.getElementById('root').innerText,
    focused: document.activeElement.tagName,
    clipped: all
      .filter((node) => node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0)
      .map((node) => node.className),
    outside: all
      .filter((node) => {
        const box = node.getBoundingClientRect();
        return box.right > innerWidth || box.bottom > innerHeight || box.left < 0 || box.top < 0;
      })
      .map((node) => node.className),
  };
}

function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const errors = [];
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
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      nextId += 1;
      pending.set(nextId, { resolve, reject });
      socket.send(JSON.stringify({ id: nextId, method, params }));
    });
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve({ send, errors, close: () => socket.close() }));
    socket.addEventListener('error', () => reject(new Error('Falha ao conectar no Chromium 68.')));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function poll(read, accept) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const value = await read();
    if (accept(value)) return value;
    await sleep(100);
  }
  return read();
}

const profile = mkdtempSync(path.join(tmpdir(), 'sintonia-smoke-'));
// This build crashes while reading the font settings of current distributions,
// so it gets a minimal file of its own. The font cache is kept between runs:
// rebuilding it takes most of the test time.
const fontCache = path.join(root, '.cache/chromium68/fonts');
mkdirSync(fontCache, { recursive: true });
const fonts = path.join(profile, 'fonts.conf');
writeFileSync(
  fonts,
  `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig><dir>/usr/share/fonts</dir><cachedir>${fontCache}</cachedir></fontconfig>`,
);
// --no-sandbox: this 2018 build cannot use the sandbox on current Ubuntu. It
// opens only our own local file.
const browser = spawn(
  chrome,
  [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--hide-scrollbars',
    '--window-size=1920,1080',
    '--lang=en-US',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, FONTCONFIG_FILE: fonts } },
);
const exited = new Promise((resolve) => browser.once('close', resolve));

function debuggerPort() {
  return new Promise((resolve, reject) => {
    let output = '';
    browser.stderr.on('data', (chunk) => {
      output += chunk;
      const match = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(output);
      if (match) resolve(match[1]);
    });
    browser.once('error', reject);
    browser.once('close', () => reject(new Error(`Chromium 68 não abriu:\n${output}`)));
  });
}

async function test() {
  const port = await debuggerPort();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const client = await connect(targets.find(({ type }) => type === 'page').webSocketDebuggerUrl);
  const problems = [];
  const expect = (condition, message) => {
    if (!condition) problems.push(message);
  };

  for (const domain of ['Page', 'Runtime', 'Log']) await client.send(`${domain}.enable`);
  const read = async () => {
    const { result } = await client.send('Runtime.evaluate', {
      expression: `(${readScreen})()`,
      returnByValue: true,
    });
    return result.value ?? { text: '' };
  };
  const press = async (key) => {
    for (const type of ['rawKeyDown', 'char', 'keyUp']) {
      if (type === 'char' && !key.text) continue;
      await client.send('Input.dispatchKeyEvent', { type, ...key });
    }
  };

  const checkScreen = async (language) => {
    const { app, foundation } = translations[language];
    const expected = [app.name, app.tagline, foundation.status, foundation.switchLanguage];
    const screen = await poll(read, ({ text }) => expected.every((part) => text.includes(part)));
    for (const part of expected) {
      expect(screen.text.includes(part), `[${language}] texto ausente: ${part}`);
    }
    expect(screen.language === language, `[${language}] lang do documento: ${screen.language}`);
    expect(screen.focused === 'BUTTON', `[${language}] foco perdido em ${screen.focused}`);
    expect(screen.clipped?.length === 0, `[${language}] texto cortado: ${screen.clipped}`);
    expect(screen.outside?.length === 0, `[${language}] fora da tela: ${screen.outside}`);
    await sleep(300);
    const { data } = await client.send('Page.captureScreenshot');
    writeFileSync(path.join(shots, `${language}.png`), Buffer.from(data, 'base64'));
    return screen;
  };

  // Stands in for the TV system, to prove that the Back key reaches it.
  await client.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.backCalls = 0; window.webOSSystem = { platformBack() { backCalls += 1; } };',
  });
  await client.send('Page.navigate', { url: pathToFileURL(page).href });
  const { agent } = await checkScreen('en');
  expect(/Chrome\/68\./.test(agent), `navegador inesperado: ${agent}`);

  await press({ key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await checkScreen('pt-BR');

  await press({ key: 'GoBack', windowsVirtualKeyCode: BACK_KEY });
  const { result } = await client.send('Runtime.evaluate', { expression: 'backCalls' });
  expect(result.value === 1, `Voltar chamou o sistema ${result.value} vez(es), não 1`);
  await checkScreen('pt-BR');

  for (const error of client.errors) problems.push(`erro na página: ${error}`);
  client.close();
  return problems;
}

mkdirSync(shots, { recursive: true });
let timer;
const timeout = new Promise((_, reject) => {
  timer = setTimeout(() => reject(new Error('Tempo esgotado.')), TIMEOUT_MS);
});
try {
  const problems = await Promise.race([test(), timeout]);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else console.log('Chromium 68: o app abre por file:// em en e pt-BR, sem erros.');
} catch (error) {
  console.error(error.message, error.cause?.message ?? '');
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  browser.kill('SIGKILL');
  await exited;
  rmSync(profile, { recursive: true, force: true });
}
