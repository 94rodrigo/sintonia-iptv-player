import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMockServer, REQUIRED_USER_AGENT } from '../mock/server.mjs';
import { openBrowser, poll, sleep } from './browser.mjs';
import { makeMedia, mediaDir } from './make-media.mjs';
import { stageService } from './package-ipk.mjs';
import { bridgeService } from './service-bridge.mjs';

// Live TV and films in H.264, in the Chrome of this computer. It proves the
// reconnection, the change of channels and where a film resumes, not how the TV
// decodes.
const root = path.resolve(import.meta.dirname, '..');
const page = pathToFileURL(path.join(root, 'app/dist/index.html')).href;
/** The app ignores what another version saved. */
const { version } = JSON.parse(readFileSync(path.join(root, 'app/package.json'), 'utf8'));
const output = path.join(root, 'build/rehearsal-live');
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
if (!existsSync(path.join(root, 'app/dist/index.html')) || !existsSync(CHROME)) {
  console.error('Rode npm run build antes. Também precisa do Google Chrome (variável CHROME).');
  process.exit(1);
}
mkdirSync(output, { recursive: true });
await makeMedia();

const KEYS = { left: 37, up: 38, right: 39, down: 40, ok: 13, back: 461 };

/** A server that can fall and come back. */
async function openServer() {
  const requests = [];
  const mock = createMockServer({ mediaDir, onRequest: ({ url }) => requests.push(url) });
  let isDown = false;
  const server = createServer((request, response) => {
    if (isDown) request.socket.destroy();
    else mock.emit('request', request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    requests,
    setDown: (down) => {
      isDown = down;
      if (down) server.closeAllConnections();
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Opens the app on a list, already in one of its sections. */
async function rehearse(name, profile, steps, screen = 'live') {
  const server = await openServer();
  const browser = await openBrowser(CHROME, [
    '--disable-web-security',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
    '--enable-blink-features=AudioVideoTracks',
  ]);
  const lines = [];
  const started = Date.now();
  const note = (text) =>
    lines.push(`${name} ${((Date.now() - started) / 1000).toFixed(1)}s: ${text}`);
  let endService = () => {};
  try {
    const { page: tab } = browser;
    endService = await bridgeService(tab, serviceFolder);
    // Without a window, the page neither has the focus nor the size of the TV.
    await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const size = { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false };
    await tab.send('Emulation.setDeviceMetricsOverride', size);
    const session = JSON.stringify({
      version,
      at: Date.now(),
      stack: [
        { route: { screen: 'home' }, memory: [] },
        { route: { screen }, memory: [] },
      ],
    });
    await tab.send('Page.navigate', { url: page });
    const text = () => tab.evaluate(`document.getElementById('root').innerText`);
    const waitText = async (part, seconds = 10) => {
      const last = await poll(text, (value) => value?.includes(part), seconds * 10);
      if (!last?.includes(part))
        throw new Error(`${name}: esperava "${part}", na tela: ${last?.replace(/\s+/g, ' ')}`);
    };
    const press = async (key) => {
      const event = { windowsVirtualKeyCode: KEYS[key], key: key === 'ok' ? 'Enter' : key };
      const type = key === 'ok' ? 'keyDown' : 'rawKeyDown';
      const typed = key === 'ok' ? { text: '\r' } : {};
      await tab.send('Input.dispatchKeyEvent', { type, ...event, ...typed });
      await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    };
    const video = () =>
      tab.evaluate(`(() => {
        const video = document.querySelector('video');
        return {
          on: video.classList.contains('video--on'),
          time: video.currentTime,
          width: video.videoWidth,
          source: video.src.slice(0, 5),
          tracks: video.audioTracks ? video.audioTracks.length : -1,
        };
      })()`);
    const playing = async (what, seconds = 15) => {
      const began = Date.now();
      const first = await poll(video, ({ on, width }) => on && width > 0, seconds * 10);
      const took = Date.now() - began;
      const next = await poll(video, ({ time }) => time > first.time, 30);
      if (!first.on || !(next.time > first.time)) {
        throw new Error(
          `${name}: sem imagem em "${what}": ${JSON.stringify(next)} ${await text()}`,
        );
      }
      note(
        `${what}: imagem em ${took} ms (${first.width}px, ${first.source}, áudios ${first.tracks})`,
      );
      return next;
    };
    const shot = async (file) => {
      const { data } = await tab.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
      writeFileSync(path.join(output, `${name}-${file}.jpg`), Buffer.from(data, 'base64'));
    };
    // The list goes straight to the storage, as the app would save it.
    await waitText('English');
    const saved = { ...profile, address: `${server.origin}${profile.address}` };
    await tab.evaluate(`new Promise((resolve, reject) => {
      const request = indexedDB.open('sintonia');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const change = request.result.transaction('profiles', 'readwrite');
        change.objectStore('profiles').put(${JSON.stringify(saved)});
        change.oncomplete = () => { request.result.close(); resolve(); };
      };
    })`);
    await tab.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (!sessionStorage.ready) {
        sessionStorage.ready = '1';
        localStorage.setItem('sintonia:language', 'en');
        localStorage.setItem('sintonia:session', ${JSON.stringify(session)});
      }`,
    });
    await tab.send('Page.reload');
    await steps({ tab, server, waitText, press, video, playing, shot, note, text });
    const errors = tab.errors.filter((error) => !/Failed to load resource|ERR_|net::/.test(error));
    for (const error of errors) note(`console: ${error.slice(0, 300)}`);
    // The address of a channel carries the password.
    if (tab.errors.some((error) => error.includes('/demo/demo/'))) {
      note('ATENÇÃO: um endereço com credenciais apareceu no console (do navegador ou do app)');
    }
  } catch (error) {
    process.exitCode = 1;
    note(`FALHOU: ${error.message}`);
  } finally {
    endService();
    await browser.close();
    server.close();
  }
  return lines;
}

const serviceFolder = stageService(
  'com.sintonia.tv.service',
  false,
  path.join(root, 'build/rehearsal-service'),
);

const account = {
  type: 'xtream',
  username: 'demo',
  password: 'demo',
  guide: '',
  userAgent: '',
  output: 'hls',
  refresh: 'daily',
};
const panel = { ...account, id: 'painel', name: 'Painel', address: '/panel/300-20-10' };

/** Falls while playing, and has to come back by itself. */
async function cutAndReturn({ server, waitText, playing, shot, note }, seconds) {
  server.setDown(true);
  const began = Date.now();
  await waitText('Reconnecting to', 40);
  note(`queda percebida em ${Date.now() - began} ms`);
  await shot('reconectando');
  await sleep(seconds * 1000);
  server.setDown(false);
  await playing(`volta depois de ${seconds} s fora`, 30);
}

/** Goes far into a film, loses the server, leaves, and takes it up again. */
const film = (name, moves) => () =>
  rehearse(
    name,
    panel,
    async (tools) => {
      const { waitText, press, playing, video, shot, note, server, text } = tools;
      const near = async (what, place) => {
        const { time } = await poll(video, ({ time }) => Math.abs(time - place) < 25, 200);
        note(`${what}: em ${time.toFixed(1)} s, esperado perto de ${place.toFixed(1)} s`);
        if (Math.abs(time - place) >= 25) throw new Error(`${what}: lugar errado`);
      };
      await waitText('Filme em MP4', 20);
      for (const key of moves) await press(key);
      await press('ok');
      await waitText('Add to favorites');
      await shot('pagina');
      await press('ok');
      await playing('do início');
      for (let step = 0; step < 30; step += 1) await press('right');
      await near('avanço de 5 min', 300);
      await playing('depois do avanço');
      await shot('avanco');
      const ranges = server.requests.filter((url) => url.includes('/movie/')).length;
      note(`${ranges} pedidos do filme até aqui`);
      server.setDown(true);
      for (let step = 0; step < 12; step += 1) await press('right');
      await sleep(4000);
      await shot('sem-servidor');
      server.setDown(false);
      await near('volta da queda', 425);
      await playing('volta da queda', 40);
      const { time: left } = await video();
      // With the controls on the screen, the first one only sends them away.
      if ((await text()).includes('Start over')) await press('back');
      await press('back');
      await waitText('Continue from');
      await shot('continuar');
      await press('ok');
      await near('retomada', left);
      await playing('retomada');
      await press('ok');
      await waitText('Play');
      const { time: paused } = await video();
      await sleep(1500);
      const { time: still } = await video();
      note(`pausa: andou ${(still - paused).toFixed(2)} s em 1,5 s`);
      await press('ok');
      await playing('depois da pausa');
    },
    'movies',
  );

const all = {
  mp4: film('mp4', ['right']),
  mkv: film('mkv', []),
  hls: () =>
    rehearse('hls', panel, async (tools) => {
      const { waitText, press, playing, shot } = tools;
      await waitText('Watch full screen', 20);
      await playing('prévia');
      await shot('previa');
      await press('ok');
      await waitText('Channel list');
      await playing('tela cheia');
      await shot('tela-cheia');
      for (let step = 0; step < 3; step += 1) await press('up');
      await waitText('Dois áudios');
      await playing('troca rápida de 3 canais');
      await shot('dois-audios');
      await cutAndReturn(tools, 5);
    }),
  ts: () =>
    rehearse('ts', { ...panel, output: 'ts' }, async (tools) => {
      const { waitText, press, playing, shot, text, note, tab } = tools;
      await waitText('Watch full screen', 20);
      await playing('prévia');
      await press('ok');
      await waitText('Channel list');
      await playing('tela cheia');
      await press('up');
      await playing('troca de canal');
      await cutAndReturn(tools, 5);
      for (let step = 0; step < 3; step += 1) await press('up');
      await waitText('This channel is off the air', 15);
      await shot('fora-do-ar');
      for (let step = 0; step < 2; step += 1) await press('up');
      await waitText('This TV cannot play this format', 30);
      await shot('formato');
      note(`na tela: ${(await text()).replace(/\s+/g, ' ').slice(0, 160)}`);
      await press('down');
      await press('down');
      await press('down');
      await waitText('Dois áudios');
      await playing('depois dos erros');
      await tab.send('HeapProfiler.collectGarbage');
      const { usedSize } = await tab.send('Runtime.getHeapUsage');
      note(`memória do JavaScript: ${Math.round(usedSize / 1e6)} MB`);
    }),
  proxy: () =>
    rehearse(
      'proxy',
      { ...panel, address: '/ua/panel/300-20-10', userAgent: REQUIRED_USER_AGENT, output: 'ts' },
      async (tools) => {
        const { waitText, press, playing, server, note } = tools;
        await waitText('Watch full screen', 30);
        await playing('prévia pelo proxy');
        await press('ok');
        await waitText('Channel list');
        await press('up');
        await playing('troca pelo proxy');
        const asked = server.requests.filter((url) => url.includes('/live/'));
        note(
          `${asked.length} pedidos de canal, todos por /ua/: ${asked.every((url) => url.startsWith('/ua/'))}`,
        );
        await cutAndReturn(tools, 3);
      },
    ),
  conta: () =>
    rehearse('conta', { ...panel, username: 'busy' }, async ({ waitText, press, shot, note }) => {
      await waitText('Watch full screen', 20);
      await press('ok');
      await waitText('Too many devices at once', 15);
      await shot('conta-em-uso');
      note('conta em uso: aviso certo');
    }),
};
const chosen = process.argv.slice(2);
const names = chosen.length > 0 ? chosen : Object.keys(all);
// Two at a time: each one decodes video in the processor.
const queue = [...names];
await Promise.all(
  [0, 1].map(async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      console.log((await all[name]()).join('\n'));
    }
  }),
);
