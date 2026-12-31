import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMockServer } from '../mock/server.mjs';
import { chromium68, openBrowser, poll, sleep } from './browser.mjs';
import { pageMemory } from './memory.mjs';
import { makeSmokeVideo, mediaDir } from './make-media.mjs';
import { OPENING, PROBE, sizeOf, summary } from './probe.mjs';

/**
 * Uses the app over and over in the Chromium of the TV, and tells whether its
 * memory keeps growing. The processor is slowed down, but only the TV can tell
 * how long things take there.
 *
 *   npm run endurance              the same walk, many times
 *   npm run endurance -- large     a list as large as the real ones
 */
const root = path.resolve(import.meta.dirname, '..');
const page = path.join(root, 'app/dist/index.html');
const isLarge = process.argv.includes('large');
const MINUTES = Number(/^\d+$/.exec(process.argv.at(-1))?.[0] ?? 1);
const SIZES = isLarge ? '58000-139000-31000' : '2000-8000-3000';
const SLOWER = isLarge ? 1 : 4;
const KEYS = { L: 37, U: 38, R: 39, D: 40, O: 13, B: 461 };
/** The first rounds fill the caches. */
const WARM_UP = 3;
/** What may grow from the end of the warm up to the end, in a page that does not leak. */
const ALLOWED = { heap: 4, nodes: 400, listeners: 60, documents: 0 };

if (!existsSync(page)) {
  console.error('Rode npm run build antes.');
  process.exit(1);
}
await makeSmokeVideo();
/** As large as the posters that some lists have. */
const ffmpeg = createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
const posterSize = process.env.POSTER ?? '1000x1500';
const poster = path.join(mediaDir, `poster-${posterSize}.jpg`);
if (!existsSync(poster)) {
  const picture = [
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${posterSize}`,
    '-frames:v',
    '1',
    '-q:v',
    '6',
  ];
  execFileSync(ffmpeg, ['-v', 'error', ...picture, poster]);
}
const image = readFileSync(poster);
const mock = createMockServer({ mediaDir, liveFile: 'smoke.webm' });
const server = createServer((request, response) => {
  if (!/\.jpg$/.test(request.url)) return mock.emit('request', request, response);
  return response.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(image);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const profile = {
  id: 'longo',
  name: 'Longo',
  type: 'xtream',
  address: `http://127.0.0.1:${port}/panel/${SIZES}`,
  username: 'demo',
  password: 'demo',
  guide: '',
  userAgent: '',
  output: 'hls',
  refresh: 'daily',
};
const texts = JSON.parse(readFileSync(path.join(root, 'app/src/i18n/en.json'), 'utf8'));

const browser = await openBrowser(chromium68, [
  '--disable-web-security',
  '--autoplay-policy=no-user-gesture-required',
  '--mute-audio',
  `--host-resolver-rules=MAP images.example.com:80 127.0.0.1:${port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
]);
const { page: tab } = browser;
const text = () => tab.evaluate(`document.getElementById('root').innerText`);
const waitText = async (part, seconds = 15) => {
  const last = await poll(text, (value) => value?.includes(part), seconds * 10);
  if (!last?.includes(part)) {
    throw new Error(`Esperava "${part}", na tela: ${last?.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
};
const press = async (letters, wait = 40) => {
  for (const letter of letters) {
    const event = { windowsVirtualKeyCode: KEYS[letter], key: letter === 'O' ? 'Enter' : letter };
    const isOk = letter === 'O';
    const type = isOk ? 'keyDown' : 'rawKeyDown';
    await tab.send('Input.dispatchKeyEvent', { type, ...event, ...(isOk && { text: '\r' }) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    await sleep(wait);
  }
};
/** By the menu, wherever the focus is. */
const go = async (label, expected) => {
  const isThere = await tab.evaluate(`(() => {
    const item = [...document.querySelectorAll('nav button')]
      .find((button) => button.textContent.trim() === ${JSON.stringify(label)});
    if (item) item.focus();
    return Boolean(item);
  })()`);
  if (!isThere) throw new Error(`Sem "${label}" no menu.`);
  await press('O');
  await waitText(expected);
};
const isPlaying = `(() => {
  const video = document.querySelector('video');
  return Boolean(video && video.classList.contains('video--on') && video.currentTime > 0);
})()`;
const waitPicture = async () => {
  if (!(await poll(() => tab.evaluate(isPlaying), Boolean, 150))) throw new Error('Sem imagem.');
};
const type = async (letters) => {
  for (const letter of letters)
    await tab.send('Input.dispatchKeyEvent', { type: 'char', text: letter });
};

/** Everything that a person does in an evening, in a few seconds. */
async function round() {
  await go(texts.menu.live, texts.live.watch);
  await press('DDDDDDDDDDDDDDDDDDDD');
  await press('O');
  await waitText(texts.player.channelList);
  await waitPicture();
  for (let time = 0; time < 4; time += 1) {
    await press('U');
    await sleep(200);
    await waitPicture();
  }
  await press('BBB', 300);
  await go(texts.menu.movies, texts.menu.movies);
  await press('RRDDDDDDDDDDDDDDDD');
  await sleep(500);
  await press('O');
  await waitText(texts.common.favorite);
  await press('B', 300);
  await go(texts.menu.series, texts.menu.series);
  await press('RRDDDDDDDD');
  await sleep(400);
  await press('O');
  await waitText(texts.common.favorite);
  await press('B', 300);
  await go(texts.menu.home, texts.menu.home);
  await sleep(200);
}

/** The page alone, and the whole process, with the workers and the pictures. */
const measure = async () => ({ ...(await sizeOf(tab)), process: pageMemory(browser.pid) });
const took = async (work) => {
  const started = Date.now();
  await work();
  return Date.now() - started;
};
let code = 0;
try {
  await tab.send('Performance.enable');
  await tab.send('Emulation.setCPUThrottlingRate', { rate: SLOWER });
  await tab.send('Page.navigate', { url: pathToFileURL(page).href });
  await waitText('English');
  // Straight to the storage, as the app would save it.
  await tab.evaluate(`new Promise((resolve, reject) => {
    const request = indexedDB.open('sintonia');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const change = request.result.transaction('profiles', 'readwrite');
      change.objectStore('profiles').put(${JSON.stringify(profile)});
      change.oncomplete = () => { request.result.close(); resolve(); };
    };
  })`);
  await tab.evaluate(`localStorage.setItem('sintonia:language', 'en')`);
  const imported = await took(async () => {
    await tab.send('Page.reload');
    await sleep(300);
    await poll(
      () =>
        tab.evaluate(`new Promise((resolve) => {
          const request = indexedDB.open('sintonia');
          request.onsuccess = () => {
            const all = request.result.transaction('catalogs').objectStore('catalogs').count();
            all.onsuccess = () => { request.result.close(); resolve(all.result > 0); };
          };
        }).catch(() => false)`),
      Boolean,
      900,
    );
  });
  console.log(`Lista de ${SIZES} pronta em ${(imported / 1000).toFixed(1)} s.`);
  await tab.send('Page.reload');
  await waitText(texts.menu.live);
  await sleep(500);
  console.log(`Abertura com a lista guardada: ${await tab.evaluate(OPENING)} ms.`);
  if (!(await tab.evaluate(PROBE))) throw new Error('A sonda não funcionou neste navegador.');
  const keys = [];
  const pictures = [];
  let worst = 0;
  const collect = async () => {
    const taken = await tab.evaluate('sintoniaProbe()');
    keys.push(...taken.keys, ...taken.busyKeys);
    pictures.push(...taken.pictures.channel);
    worst = Math.max(worst, taken.long.worst);
  };
  if (isLarge) {
    console.log('Antes da busca:', await measure());
    await go(texts.menu.search, texts.search.help);
    await press('O');
    const first = await took(async () => {
      await type('bal');
      await waitText(texts.search.series);
    });
    console.log(`Primeira busca: ${first} ms. Depois dela:`, await measure());
    await press('B');
    await go(texts.menu.movies, texts.menu.movies);
    await press('RR');
    await press('D'.repeat(60));
    await collect();
    console.log('Depois da grade:', await measure());
  } else {
    const sizes = [];
    const end = Date.now() + MINUTES * 60_000;
    while (Date.now() < end || sizes.length < WARM_UP + 2) {
      await round();
      await collect();
      sizes.push(await measure());
      const { heap, nodes, listeners, process: whole } = sizes.at(-1);
      console.log(
        `Volta ${sizes.length}: ${heap} MB na página, ${whole} MB no processo, ${nodes} nós, ${listeners} ouvintes`,
      );
    }
    const [from, to] = [sizes[WARM_UP - 1], sizes.at(-1)];
    for (const [name, limit] of Object.entries(ALLOWED)) {
      if (to[name] - from[name] <= limit) continue;
      code = 1;
      console.error(`FALHA: ${name} foi de ${from[name]} para ${to[name]}.`);
    }
  }
  console.log(`Resposta às teclas, ${SLOWER}x mais lento: ${summary(keys)}`);
  if (pictures.length > 0) console.log(`Troca de canal, da tecla à imagem: ${summary(pictures)}`);
  console.log(`Maior pausa da tela: ${worst} ms`);
  const errors = tab.errors.filter((error) => !error.startsWith('Failed to load resource'));
  for (const error of errors.slice(0, 5)) console.error(`Console: ${error.slice(0, 300)}`);
  if (errors.length > 0) code = 1;
} catch (error) {
  console.error(error.message);
  code = 1;
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
process.exitCode = code;
