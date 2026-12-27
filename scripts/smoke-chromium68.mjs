import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium68, openBrowser, poll, sleep } from './browser.mjs';

const root = path.resolve(import.meta.dirname, '..');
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
  [chromium68, 'npm run tools'],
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

async function test(client) {
  const problems = [];
  const expect = (condition, message) => {
    if (!condition) problems.push(message);
  };

  const read = async () => (await client.evaluate(`(${readScreen})()`)) ?? { text: '' };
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
  const calls = await client.evaluate('backCalls');
  expect(calls === 1, `Voltar chamou o sistema ${calls} vez(es), não 1`);
  await checkScreen('pt-BR');

  for (const error of client.errors) problems.push(`erro na página: ${error}`);
  return problems;
}

mkdirSync(shots, { recursive: true });
let timer;
let browser;
const timeout = new Promise((_, reject) => {
  timer = setTimeout(() => reject(new Error('Tempo esgotado.')), TIMEOUT_MS);
});
try {
  browser = await openBrowser(chromium68);
  const problems = await Promise.race([test(browser.page), timeout]);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else console.log('Chromium 68: o app abre por file:// em en e pt-BR, sem erros.');
} catch (error) {
  console.error(error.message, error.cause?.message ?? '');
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  await browser?.close();
}
