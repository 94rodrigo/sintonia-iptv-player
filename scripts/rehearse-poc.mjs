import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createMockServer } from '../mock/server.mjs';
import { chromium68, openBrowser, poll, sleep } from './browser.mjs';
import { mediaDir } from './make-media.mjs';
import { lanAddress, PORT, readToken } from './poc-settings.mjs';

// Rehearses the TV script on the computer, with the packaged files. It proves
// that the tool works, not how the TV behaves. Needs: npm run poc -- --build-only
const root = path.resolve(import.meta.dirname, '..');
const page = `${pathToFileURL(path.join(root, 'poc/dist/index.html')).href}?watch=1000`;
const output = path.join(root, 'build/rehearsal');
const node8 = path.join(root, '.cache/node8/package/bin/node');
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';

/** Page side of the Luna bus. */
const BRIDGE = `
  window.lunaCalls = {};
  window.lunaReply = (id, body) => {
    const bridge = lunaCalls[id];
    if (bridge && bridge.onservicecallback) bridge.onservicecallback(JSON.stringify(body));
  };
  window.PalmServiceBridge = class {
    call(uri, parameters) {
      this.id = Date.now() + Math.floor(Math.random() * 1e6);
      lunaCalls[this.id] = this;
      console.debug('luna', JSON.stringify({ id: this.id, uri, payload: JSON.parse(parameters) }));
    }
    cancel() { console.debug('luna', JSON.stringify({ id: this.id, cancel: true })); }
  };
`;

async function rehearse(name, binary, steps) {
  const service = spawn(node8, [path.join(root, 'build/service/main.js')], {
    env: { ...process.env, NODE_PATH: path.join(root, 'service/test/fake') },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  // The TV is reported not to apply CORS to packaged apps; this imitates it.
  const browser = await openBrowser(binary, [
    '--disable-web-security',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
  ]);
  try {
    const { page: tab } = browser;
    // Chromium 68 has no Runtime.addBinding, so the calls leave by the console.
    tab.on('Runtime.consoleAPICalled', ({ args }) => {
      if (args[0]?.value === 'luna') service.stdin.write(`${args[1].value}\n`);
    });
    createInterface({ input: service.stdout }).on('line', (line) => {
      const { id, body } = JSON.parse(line);
      void tab.evaluate(`lunaReply(${id}, ${JSON.stringify(body)})`);
    });
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: BRIDGE });
    await tab.send('Page.navigate', { url: page });

    const text = (selector) =>
      tab.evaluate(`(document.querySelector('${selector}') || {}).innerText || ''`);
    const click = (label) =>
      tab.evaluate(
        `[...document.querySelectorAll('button:not(:disabled)')]
          .filter((button) => button.innerText.includes(${JSON.stringify(label)}))
          .map((button) => button.click()).length`,
      );
    const waitMessage = async (part, seconds, onWait = () => {}) => {
      const accept = (value) => value.includes(part);
      const read = async () => {
        await onWait();
        return text('.poc__message');
      };
      const last = await poll(read, accept, seconds * 10);
      if (!accept(last)) throw new Error(`${name}: esperava "${part}", veio "${last}"`);
      return last;
    };
    const shot = async (file) => {
      const { data } = await tab.send('Page.captureScreenshot');
      writeFileSync(path.join(output, `${name}-${file}.png`), Buffer.from(data, 'base64'));
    };
    await waitMessage('Fase 3: faça', 10);
    await steps({ tab, browser, click, waitMessage, shot, text });
    const results = await tab.evaluate(
      `[...document.querySelectorAll('.poc__results li')].map((item) => item.innerText.replace(/\\n+/g, ' '))`,
    );
    return [name, ...results, ...tab.errors.map((error) => `console: ${error.slice(0, 200)}`)];
  } finally {
    service.kill();
    await browser.close();
  }
}

async function press(tab, key) {
  const text = key === 13 ? { text: '\r' } : {};
  await tab.send('Input.dispatchKeyEvent', {
    type: key === 13 ? 'keyDown' : 'rawKeyDown',
    windowsVirtualKeyCode: key,
    ...text,
  });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: key });
}

/** Fills in the pairing page as a person would, in another tab. */
async function pair(message, browser) {
  const [, address] = /(http:\/\/[\d.]+:\d+)/.exec(message);
  const [, pin] = /Código: (\d{6})/.exec(message);
  const phone = await browser.newPage();
  await phone.send('Page.navigate', { url: address });
  await poll(
    () => phone.evaluate("typeof nacl === 'object' && document.readyState === 'complete'"),
    Boolean,
  );
  const fill = (value) =>
    phone.evaluate(
      `form.pin.value = '${value}'; form.querySelector('button').click()`.replaceAll(
        'form.',
        "document.getElementById('form').",
      ),
    );
  const status = () => phone.evaluate("document.getElementById('status').innerText");
  await fill(pin === '000000' ? '111111' : '000000');
  const wrong = await poll(status, (value) => value.includes('incorreto'));
  if (!wrong.includes('incorreto')) throw new Error(`PIN errado respondeu: ${wrong}`);
  await sleep(600);
  await fill(pin);
  const right = await poll(status, (value) => value.includes('Enviado'));
  if (!right.includes('Enviado')) throw new Error(`PIN certo respondeu: ${right}`);
  phone.close();
}

mkdirSync(output, { recursive: true });
const server = createMockServer({
  mediaDir,
  token: readToken(),
  onReport: (report) => writeFileSync(path.join(output, 'report.json'), JSON.stringify(report)),
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(PORT, lanAddress(), resolve);
});

/** Phase 3: large imports, and the app closed in the middle of one. */
const rehearseData = () =>
  rehearse('dados', chromium68, async ({ tab, click, waitMessage, shot, text }) => {
    await sleep(850);
    await click('7.');
    await waitMessage('Importações concluídas', 400);
    await shot('importacao');
    await sleep(850);
    await click('8.');
    await waitMessage('AGORA aperte Home', 60);
    await poll(
      () => text('.poc__message'),
      (value) => /[1-9][\d.]* itens/.test(value),
      100,
    );
    await tab.send('Page.reload');
    await waitMessage('Fase 3: faça', 10);
    const results = await poll(
      () => text('.poc__results'),
      (value) => value.includes('interrompida'),
    );
    if (!results.includes('a lista está inteira')) throw new Error('a lista não sobreviveu');
  });

const runs = await Promise.allSettled(
  process.argv.includes('--data')
    ? [rehearseData()]
    : [
        rehearse('chromium68', chromium68, async ({ tab, browser, click, waitMessage, shot }) => {
          await sleep(850);
          await click('1.');
          await waitMessage('automáticos concluídos', 100);
          await shot('automaticos');
          await sleep(850);
          await click('3.');
          const message = await waitMessage('abra http', 10);
          await shot('conexao');
          await pair(message, browser);
          await waitMessage('A TV recebeu', 5);
          await sleep(850);
          await click('5.');
          await waitMessage('toque em Voltar', 5);
          await press(tab, 461);
          for (const key of [37, 415]) await press(tab, key);
          await waitMessage('Todos os testes', 40);
        }),
        rehearse('chrome', CHROME, async ({ tab, click, waitMessage, shot, text }) => {
          const question = () => text('.poc__question');
          /** Answers like a person: waits, walks to the option and presses OK. */
          const answer = async () => {
            if ((await question()) === '') return;
            const focused = await tab.evaluate('document.activeElement.className');
            if (focused !== 'poc__question')
              throw new Error(`a pergunta não tem o foco: ${focused}`);
            await press(tab, 13);
            if ((await question()) === '')
              throw new Error('um OK sem escolha respondeu a pergunta');
            await sleep(850);
            await press(tab, 40);
            await press(tab, 13);
            await sleep(150);
          };
          await sleep(850);
          await click('2.');
          await waitMessage('Vídeo 5 de', 30, answer);
          await poll(question, Boolean, 100);
          await shot('video');
          await waitMessage('Vídeos concluídos', 110, answer);
          await sleep(850);
          const suggested = await tab.evaluate('document.activeElement.innerText');
          if (!suggested.startsWith('3.')) throw new Error(`foco depois do teste 2: ${suggested}`);
          await click('4.');
          await waitMessage('aperte Home', 10);
          await sleep(3000);
          const hide = (hidden) =>
            tab.evaluate(
              `Object.defineProperty(document, 'hidden', { value: ${hidden}, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'))`,
            );
          await hide(true);
          await sleep(1000);
          await hide(false);
          await poll(question, Boolean, 200);
          await answer();
          await waitMessage('Registrado', 5);
          // Reopening keeps what was saved, also when the TV ended the app.
          const count = () => tab.evaluate("document.querySelectorAll('.poc__results li').length");
          const before = await count();
          await tab.evaluate("localStorage.setItem('hidden-at', String(Date.now() - 5000))");
          await tab.send('Page.reload');
          await waitMessage('Fase 3: faça', 10);
          if ((await count()) !== before) throw new Error('reabrir o app perdeu resultados');
        }),
      ],
);
for (const { status, value, reason } of runs) {
  if (status === 'fulfilled') console.log(`\n${value.join('\n')}`);
  else {
    console.error(`\n${reason.stack}`);
    process.exitCode = 1;
  }
}
server.closeAllConnections();
server.close();
