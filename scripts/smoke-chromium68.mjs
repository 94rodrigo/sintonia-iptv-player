import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMockServer } from '../mock/server.mjs';
import {
  createMockSubtitles,
  redirectSubtitles,
  SUBDL_KEY,
  SUBTITLES_PATH,
} from '../mock/subtitles.mjs';
import { chromium68, openBrowser, poll, sleep } from './browser.mjs';
import { makeSmokeVideo, mediaDir } from './make-media.mjs';
import { availableMemory } from './memory.mjs';
import { stageService } from './package-ipk.mjs';
import { openPairPage } from './pair-page.mjs';
import { bridgeService, node8 } from './service-bridge.mjs';
import { openSimulator, simulators } from './simulator.mjs';

const root = path.resolve(import.meta.dirname, '..');
const page = path.join(root, 'app/dist/index.html');
// `npm run simulators -- 26 films`: the same walk, in the Simulators of LG. The
// other parts change the system of the TV for one of their own.
const inSimulator = process.argv[2] === '--simulator';
const chosen = process.argv.slice(inSimulator ? 3 : 2);
const versions = chosen.filter((word) => simulators.includes(word));
const parts = inSimulator
  ? ['app', 'films', 'live']
  : ['app', 'films', 'pair', 'live', 'slow', 'subtitles'];
const wantedParts = chosen.filter((word) => !versions.includes(word));
const unknown = wantedParts.filter((word) => !parts.includes(word));
if (unknown.length > 0 || (inSimulator && simulators.length === 0)) {
  console.error(
    unknown.length > 0
      ? `Não existe: ${unknown.join(', ')}. Partes: ${parts.join(', ')}.`
      : 'Falta baixar os Simulators. Veja docs/TV_SETUP.md.',
  );
  process.exit(1);
}
const wanted = wantedParts.length > 0 ? wantedParts : parts;
const shots = path.join(root, inSimulator ? 'build/simulators' : 'build/smoke');
const subtitlesPage = path.join(root, 'build/smoke-app/index.html');
// The first run also builds the font cache, which takes about 25 s, and with
// little memory only two parts run at a time.
const TIMEOUT_MS = inSimulator ? 1_200_000 : 240_000;

const KEYS = { L: 37, U: 38, R: 39, D: 40, O: 13, B: 461 };

/**
 * The walk over the app, with the remote only. Each step has its keys and a
 * text of the app that must show up. L, U, R, D are arrows, O is OK, B is Back.
 * H holds OK without the TV saying that it repeats, and T types the next of the
 * texts at the end of the step.
 *
 * First the app itself, with a list that comes from the test server.
 */
const appSteps = (texts, language, provider, origin) => [
  // A held OK must not also press the button of the next screen.
  ['method', language === 'en' ? 'H' : 'DH', texts.method.title],
  ['form', 'DO', texts.profile.nameHelp],
  ['form-name', 'OTO', texts.profile.nameHelp, 'Sala'],
  ['form-server', 'DDOTO', texts.profile.insecure, provider],
  ['form-account', 'DOTODOTO', texts.profile.output, 'demo', 'dem'],
  ['import-failed', 'RO', texts.listErrors.credentials.title],
  ['import-fix', 'O', texts.profile.edit],
  ['form-password', 'OTO', texts.profile.output, 'o'],
  ['form-test', 'RDO', texts.profile.works],
  ['importing', 'UO', texts.importing.done],
  ['home', 'O', texts.home.firstTitle],
  ['live', 'O', texts.live.watch],
  ['live-down', 'DDDDDDDDDDDDDDD', texts.live.watch],
  ['live-player', 'O', texts.player.channelList],
  // Over the picture, the first Back only takes the controls away.
  ['live-again', 'BB', texts.live.watch],
  ['live-category', 'LDDD', texts.live.watch],
  ['live-watch', 'RR', texts.live.watch],
  ['menu', 'LLL', texts.menu.settings],
  ['movies', 'DO', texts.menu.movies],
  ['movies-down', 'DDR', texts.menu.movies],
  ['series', 'LLLDO', texts.menu.series],
  ['settings', 'LLDDO', texts.settings.lists],
  ['language-panel', 'DO', texts.language['pt-BR']],
  ['lists', 'BUO', texts.profiles.add],
  ['list-panel', 'O', texts.profiles.update],
  ['list-form', 'DO', texts.profile.nameHelp],
  ['list-form-end', 'DDDDDDDDDDDD', texts.profile.userAgentHelp],
  ['list-remove', 'RDDO', texts.profile.removeDetail],
  ['list-new', 'BBDODO', texts.profile.new],
  ['list-missing', 'RO', texts.profile.required],
  ['second-form', 'LOTODRO', texts.profile.listAddress, 'Casa'],
  ['second-list', 'DOTORO', texts.importing.done, `${origin}/list.m3u?count=2000`],
  ['lists-both', 'B', texts.profiles.default],
  ['list-masked', 'ODDO', texts.profile.show.address],
  ['list-draft', 'OTO', texts.profile.show.address, ' 2'],
  ['list-left', 'BRO', texts.profiles.default],
  ['gallery', 'BDDDO', texts.gallery.caption],
  ...['listErrors', 'errors'].flatMap((group) =>
    Object.keys(texts[group])
      .filter((code) => texts[group][code].title)
      .map((code) => [
        `${group}-${code}`,
        group === 'listErrors' && code === 'offline' ? 'DDD' : 'D',
        texts[group][code].detail.slice(0, 40),
      ]),
  ),
];

/** The first download, seen from Home while the server takes its time. */
const slowSteps = (texts, language, origin) => [
  ['slow-method', language === 'en' ? 'O' : 'DO', texts.method.title],
  ['slow-form', 'DOOTODRO', texts.profile.listHelp, 'Sala'],
  ['slow-importing', 'DOTORO', texts.importing.title, `${origin}/slow.m3u`],
  ['slow-home', 'B', texts.lists.downloading],
  ['slow-follow', 'O', texts.importing.title],
  ['slow-cancelled', 'O', texts.lists.notDownloaded],
];

/**
 * Live TV with a real picture. The channels 5, 6 and 7 of the test server are
 * off the air, silent and in a format that nobody plays.
 */
const liveSteps = (texts, language, origin) => [
  ['tv-method', language === 'en' ? 'O' : 'DO', texts.method.title],
  ['tv-form', 'DOOTODRO', texts.profile.listHelp, 'Sala'],
  ['tv-imported', 'DOTORO', texts.importing.done, `${origin}/list.m3u?count=2000`],
  ['tv-home', 'O', texts.home.firstTitle],
  ['tv-live', 'O', texts.live.watch],
  ['tv-player', 'O', texts.player.channelList],
  ['tv-hidden', '', ''],
  ['tv-controls', 'O', texts.player.channelList],
  ['tv-zap', 'UUU', texts.player.channelList],
  ['tv-panel', 'O', 'Fora do ar'],
  ['tv-off', 'DDO', texts.errors.unavailable.title],
  ['tv-silent', 'U', texts.live.tuning.replace('{{name}}', 'Sem resposta')],
  ['tv-silent-panel', 'O', 'Formato inválido'],
  ['tv-format', 'BU', texts.live.otherFormat],
  ['tv-other', 'O', 'Formato inválido'],
  ['tv-next', 'BU', texts.player.channelList],
  ['tv-back', 'BB', texts.live.watch],
  ['tv-last', 'B', texts.home.lastChannel],
];

/**
 * The setup by phone. An empty step waits for what the phone does, which comes
 * right after the step with that name, in `phoneSteps`.
 */
const pairSteps = (texts, language) => [
  ['pair-method', language === 'en' ? 'O' : 'DO', texts.method.pairDetail],
  ['pair', 'O', texts.pair.step3],
  ['pair-connected', '', texts.pair.connectedDetail],
  ['pair-received', '', texts.pair.received],
  ['pair-discarded', 'RO', texts.pair.waitingList],
  ['pair-corrected', '', texts.pair.received],
  ['pair-imported', 'O', texts.importing.done],
  ['pair-settings', 'BLDDDDDO', texts.settings.lists],
  ['pair-add', 'O', texts.profiles.add],
  ['pair-second', 'DOO', texts.pair.step3],
  ['pair-second-file', '', texts.pair.received],
  ['pair-file-imported', 'O', texts.importing.done],
  ['pair-lists', 'B', texts.profiles.file],
  ['pair-panel', 'O', texts.lists.resendDetail],
  ['pair-again', 'DO', texts.pair.expires],
  ['pair-again-connected', '', texts.pair.connectedFile],
  ['pair-another', 'O', texts.pair.anotherTitle],
  ['pair-new-pin', 'RO', texts.pair.expires],
  ['pair-left', 'B', texts.profiles.file],
  ['pair-form', 'ODDO', texts.profile.userAgentHelp],
  // Its lists show what the one of the live part cannot: two formats, and
  // channels in more than one device of the home.
  ['pair-live', 'BBBO', texts.live.watch],
  ['pair-format', 'DDDDDDO', texts.errors.changeFormat],
  ['pair-format-other', 'O', texts.live.otherFormat],
  ['pair-use', 'BBLDDDDDOODOO', texts.profiles.default],
  ['pair-file-live', 'BBO', texts.live.pressOk],
  ['pair-ask', 'O', texts.live.watchAnyway],
  ['pair-allowed', 'O', texts.common.retry],
  ['pair-at-home', 'U', texts.live.watchAnyway],
];

/** The button that must have the focus when a screen changes by itself. */
const focusAfter = (texts) => ({
  'import-failed': texts.errors.editList,
  importing: texts.importing.start,
  'second-list': texts.importing.start,
  'slow-home': texts.lists.follow,
  'pair-imported': texts.importing.start,
  'pair-file-imported': texts.importing.start,
});

/** What a step types into the search. */
const QUERY = 'ma';

/** Films, series, Home with history and the search, on the list of the first part. */
const filmSteps = (texts, language, provider, origin) => {
  const start = appSteps(texts, language, provider, origin);
  return [
    ...start.slice(0, start.findIndex(([name]) => name === 'home') + 1),
    ['film-list', 'RO', texts.menu.movies],
    ['film-page', 'O', texts.common.favorite],
    ['film-player', 'O', texts.player.seekHint],
    ['film-seek', 'RRRR', texts.player.seekHint],
    ['film-hidden', '', ''],
    ['film-paused', 'O', texts.player.play],
    ['film-back', 'BB', texts.title.restart],
    ['film-favorite', 'RRO', texts.common.unfavorite],
    ['film-off', 'BRRO', texts.common.favorite],
    ['film-error', 'O', texts.errors.movieUnavailable.title],
    ['film-favorites', 'BBLLLU', texts.common.favorites],
    ['film-series', 'LDO', texts.menu.series],
    ['film-episodes', 'O', texts.title.season.replace('{{number}}', '2')],
    ['film-about', 'RRODD', texts.common.close],
    ['film-season', 'BDLD', texts.title.season.replace('{{number}}', '2')],
    ['film-episode-list', 'RDDD', texts.title.season.replace('{{number}}', '2')],
    ['film-episode', 'O', texts.player.seekHint],
    ['film-episode-seek', 'RRRR', texts.player.seekHint],
    ['film-episode-back', 'BB', texts.common.favorite],
    ['film-home', 'BLLUUUO', texts.home.continue],
    ['film-tidy', 'RRRRO', texts.home.tidyHelp],
    ['film-tidy-out', 'O', texts.home.undo],
    ['film-tidy-back', 'OB', texts.home.tidy],
    ['film-home-rows', 'LLD', texts.home.savedTitles],
    ['film-search', 'LDDDDO', texts.search.help],
    ['film-search-typing', 'H', texts.search.help],
    ['film-search-found', 'T', texts.search.series, QUERY],
    // With the keyboard of the Simulator open, Back goes to it, and not to the app.
    ['film-search-rows', inSimulator ? 'ODDD' : 'BDDD', texts.search.series],
    ['film-search-page', 'O', texts.common.favorite],
    ['film-search-again', 'B', texts.search.series],
    ['film-search-none', 'UUUOTO', texts.search.noneDetail, 'xq'],
    // By then, the row is full.
    ['film-many', 'B', texts.home.tidy],
    ['film-many-tidy', 'URRRRRUO', texts.home.takeAway],
    ['film-many-taken', 'DDDO', texts.home.tidied],
    ['film-many-closed', 'B', texts.home.tidy],
  ];
};

/** Subtitles, in a copy of the app with a key that only the stand-in for the provider takes. */
const subtitleSteps = (texts, language, provider, origin) => {
  const start = appSteps(texts, language, provider, origin);
  return [
    ...start.slice(0, start.findIndex(([name]) => name === 'home') + 1),
    ['sub-settings', 'LDDDDDO', texts.settings.lists],
    ['sub-screen', 'DDO', texts.subtitles.preview],
    ['sub-look', 'RDRDR', texts.subtitles.colors.yellow],
    ['sub-account', 'DD', texts.subtitles.accountDetail],
    ['sub-wrong', 'OTODOTODO', texts.subtitles.wrongAccount, 'demo', 'dem'],
    ['sub-signed', 'UOTODO', texts.subtitles.signOut, 'o'],
    ['sub-subdl', 'D', texts.subtitles.subdl.detail],
    ['sub-typing', 'ROD', texts.subtitles.subdl.title],
    ['sub-pair', 'UUO', texts.subtitles.subdl.pairTitle],
    ['sub-pair-connected', '', texts.subtitles.subdl.connected],
    ['sub-key', '', texts.subtitles.subdl.received],
    ['sub-key-wrong', 'O', texts.subtitles.subdl.rejected],
    ['sub-key-discarded', 'O', texts.subtitles.subdl.discarded],
    ['sub-key-again', '', texts.subtitles.subdl.received],
    ['sub-key-saved', 'O', texts.subtitles.subdl.remove],
    ['sub-films', 'BLUUUO', texts.menu.movies],
    ['sub-film', 'RO', texts.common.favorite],
    ['sub-player', 'O', texts.player.seekHint],
    ['sub-panel', 'DRRO', texts.subtitles.creditBoth],
    ['sub-later', 'UUURO', texts.subtitles.delayed.split('{{seconds}}')[1]],
    ['sub-list', 'DDDD', texts.subtitles.forDeaf],
    ['sub-more', 'DDDDO', texts.subtitles.automatic],
    ['sub-end', 'DDDDDDDD', texts.subtitles.backgrounds.solid],
    ['sub-whole', 'BB', ''],
    ['sub-controls', 'O', texts.player.seekHint],
    ['sub-again', 'DRRO', texts.subtitles.syncHelp],
    ['sub-off', 'UO', texts.subtitles.noTrack],
    ['sub-left', 'BBB', texts.common.favorite],
  ];
};

for (const [file, hint] of [
  [chromium68, 'npm run tools'],
  [page, 'npm run build'],
  [path.join(root, 'build/page/index.html'), 'npm run build'],
  [node8, 'npm run tools'],
]) {
  if (!existsSync(file)) {
    console.error(`Falta ${path.relative(root, file)}. Rode ${hint}.`);
    process.exit(1);
  }
}

/** Runs in the page: what the user sees, where the focus is and what does not fit. */
function readScreen() {
  const all = [...document.querySelectorAll('#root *')];
  const active = document.activeElement;
  const box = active.getBoundingClientRect();
  // The Simulator shows the screen smaller, and scrolls by whole points of it.
  const slack = Math.max(1, 2 / globalThis.devicePixelRatio);
  // The areas that scroll end before the screen does.
  const area = active.closest('[data-scroll="y"]');
  const { top, bottom } = area ? area.getBoundingClientRect() : { top: 0, bottom: innerHeight };
  const middle = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  // Names from the provider may end in an ellipsis. Texts of the app may not.
  const mayCut = (node) =>
    node.closest(
      'svg, .preview__title, .poster__title, .card__title, .title__name, .title__synopsis, .option__title--file',
    ) || getComputedStyle(node).textOverflow === 'ellipsis';
  return {
    agent: navigator.userAgent,
    language: document.documentElement.lang,
    text: document.getElementById('root').innerText,
    focused: active === document.body ? '' : active.className || active.tagName,
    ready: document.fonts.status === 'loaded',
    fonts: [...document.fonts].filter(({ status }) => status === 'loaded').length,
    focusInside:
      box.left >= 0 &&
      box.right <= innerWidth &&
      box.top >= top - slack &&
      box.bottom <= bottom + slack &&
      active.contains(middle),
    // Rows of pictures: going down must not leave the row before cut in half.
    halved: [...document.querySelectorAll('.home button, .results button')]
      .filter((node) => {
        const { top } = node.closest('[data-scroll="y"]').getBoundingClientRect();
        const item = node.getBoundingClientRect();
        return item.top < top - 1 && item.bottom > top + 1;
      })
      .map((node) => node.innerText),
    clipped: all
      .filter(
        (node) =>
          [...node.childNodes].some((child) => child.nodeType === 3 && child.data.trim()) &&
          !mayCut(node) &&
          (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 8) &&
          node.clientWidth > 0,
      )
      .map((node) => `${node.className}: ${node.innerText}`),
  };
}

/**
 * Runs in the page. The Simulator always says that its TV has no network, and
 * the app believes it. Everything else still goes to the system of LG. And the
 * mouse and keyboard of who is at the computer do not reach the window.
 */
function prepareSimulator() {
  const names = 'mousemove mouseover mouseout mousedown mouseup click wheel keydown keypress keyup';
  for (const name of names.split(' ')) {
    const block = (event) => {
      if (name === 'mousemove') globalThis.pointerAt = event.clientX;
      if (globalThis.isWalking) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    globalThis.addEventListener(name, block, { capture: true, passive: false });
  }
  const { PalmServiceBridge: Bridge } = globalThis;
  const reply = { returnValue: true, isInternetConnectionAvailable: true };
  globalThis.WebOSServiceBridge = class {
    call(uri, parameters) {
      if (uri.includes('connectionmanager')) {
        setTimeout(() => this.onservicecallback && this.onservicecallback(JSON.stringify(reply)));
        return;
      }
      this.bridge = new Bridge();
      this.bridge.onservicecallback = (text) =>
        this.onservicecallback && this.onservicecallback(text);
      this.bridge.call(uri, parameters);
    }
    cancel() {
      if (this.bridge) this.bridge.cancel();
    }
  };
}

async function walk(browser, part, language, origin, version) {
  const client = browser.page;
  const texts = JSON.parse(readFileSync(path.join(root, `app/src/i18n/${language}.json`), 'utf8'));
  const problems = [];
  const label = version ? `${version}-${language}` : language;
  const expect = (condition, message) => {
    if (!condition) problems.push(`[${label}] ${message}`);
  };
  /** A page that is opening again has no answer yet. */
  const read = async () =>
    (await client.evaluate(`(${readScreen})()`).catch(() => null)) ?? { text: '' };
  const press = async (letter, typed = []) => {
    // The keyboard of the Simulator takes a while to come and go.
    if (version) await sleep(120);
    if (letter === 'T') {
      for (const text of typed.shift())
        await client.send('Input.dispatchKeyEvent', { type: 'char', text });
      return undefined;
    }
    if (letter === 'H') {
      const down = {
        type: 'keyDown',
        windowsVirtualKeyCode: KEYS.O,
        key: 'Enter',
        text: '\r',
      };
      for (let time = 0; time < 4; time += 1) await client.send('Input.dispatchKeyEvent', down);
      return client.send('Input.dispatchKeyEvent', { ...down, text: undefined, type: 'keyUp' });
    }
    const key = { windowsVirtualKeyCode: KEYS[letter], key: letter === 'O' ? 'Enter' : letter };
    const ok = letter === 'O';
    await client.send('Input.dispatchKeyEvent', {
      type: ok ? 'keyDown' : 'rawKeyDown',
      ...key,
      ...(ok && { text: '\r' }),
    });
    return client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  };
  const check = async (name, expected) => {
    const screen = await poll(read, ({ text, focused, ready }) => {
      return text.includes(expected) && focused && ready;
    });
    expect(screen.text.includes(expected), `${name}: texto ausente: ${expected}`);
    expect(screen.focused, `${name}: foco perdido`);
    expect(screen.focusInside, `${name}: foco fora da tela em ${screen.focused}`);
    expect(!screen.clipped?.length, `${name}: texto cortado: ${screen.clipped?.join(' / ')}`);
    expect(!screen.halved?.length, `${name}: cortado no topo: ${screen.halved?.join(' / ')}`);
    // Lets the slides finish before the picture.
    await sleep(200);
    const { data } = await client.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
    writeFileSync(path.join(shots, `${label}-${name}.jpg`), Buffer.from(data, 'base64'));
    return screen;
  };

  /** Some Simulators count the points of their window, which is smaller than the screen. */
  let ratio = version ? 0 : 1;
  const point = async (type, x, y) => {
    if (ratio === 0) {
      await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 5 });
      ratio = 100 / (await client.evaluate('globalThis.pointerAt'));
    }
    return client.send('Input.dispatchMouseEvent', {
      type,
      x: x * ratio,
      y: y * ratio,
      ...(type !== 'mouseMoved' && { button: 'left', clickCount: 1 }),
    });
  };
  /** The list slides under a pointer that stands still, which must not count. */
  const followPointer = async () => {
    const active = () =>
      client.evaluate(
        `document.activeElement.querySelector('.grid__item--active').id.split('-').pop()`,
      );
    await point('mouseMoved', 900, 500);
    const before = Number(await active());
    for (const letter of 'DDDDD') await press(letter);
    await sleep(400);
    await point('mouseMoved', 900, 500);
    const after = Number(await active());
    expect(after === before + 5, `ponteiro parado: do item ${before} foi para ${after}`);
    await point('mouseMoved', 5, 1075);
  };
  /** What the Magic Remote does, right after the step with that name. */
  const pointer = {
    'live-down': followPointer,
    // The browser is from 2018, and its rules for the time of each place too.
    settings: async () => {
      const shown = await client.evaluate(`document.querySelector('.page__clock').textContent`);
      const times = [0, 60_000].map((ago) =>
        new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit' })
          .format(Date.now() - ago)
          .replace(/^0(?=\d)|\s/g, ''),
      );
      expect(
        times.includes(shown.replace(/^0(?=\d)|\s/g, '')),
        `relógio: ${shown}, e são ${times[0]}`,
      );
    },
    // Only for who tests: the pictures of Settings before it are the real ones.
    'list-left': () => client.evaluate(`localStorage.setItem('sintonia:review', '1')`),
    'film-search-none': async () => {
      await client.evaluate(`new Promise((resolve, reject) => {
        const opening = indexedDB.open('sintonia');
        opening.onerror = reject;
        opening.onsuccess = () => {
          const change = opening.result.transaction('marks', 'readwrite');
          const marks = change.objectStore('marks');
          marks.getAll().onsuccess = ({ target }) => {
            const mark = target.result.find(({ type }) => type === 'watched');
            for (let index = 1; index <= 9; index += 1) {
              const name = index === 2
                ? 'Um.Nome.Muito.Comprido.Sem.Nenhum.Espaco.2023.1080p.WEB-DL.DUAL.5.1.x264-GRUPO.mkv'
                : 'Título ' + index;
              const id = 'copy-' + index;
              marks.put({ ...mark, id, at: mark.at - index, item: { ...mark.item, id, name } });
            }
          };
          change.oncomplete = () => { opening.result.close(); resolve(); };
        };
      })`);
      await client.send('Page.reload');
      await check('film-search-reopened', texts.menu.search);
    },
    'film-search-typing': async () => {
      const { focused } = await read();
      expect(focused === 'field__input', `OK segurado no campo: foco em ${focused}`);
    },
  };

  /** Waits for a picture that moves, in the only media element of the app. */
  const isPlaying = async (name) => {
    const time = () =>
      client.evaluate(`(() => {
        const [video, ...others] = document.querySelectorAll('video');
        return others.length === 0 && video.classList.contains('video--on') && video.currentTime;
      })()`);
    const first = await poll(time, Boolean, 80);
    const next = await poll(time, (value) => value > first, 20);
    expect(first !== false && next > first, `${name}: a imagem não anda (${first}, ${next})`);
    const { data } = await client.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
    writeFileSync(path.join(shots, `${label}-${name}-playing.jpg`), Buffer.from(data, 'base64'));
    return next;
  };
  let previewAt = 0;
  const liveChecks = {
    'tv-live': async () => {
      previewAt = await isPlaying('tv-live');
    },
    'live-player': () => isPlaying('live-player'),
    'tv-player': async () => {
      // The same picture goes on: it does not start again on the whole screen.
      const at = await isPlaying('tv-player');
      expect(at > previewAt, `tv-player: a imagem recomeçou (${previewAt}, ${at})`);
      const gone = await poll(
        () => client.evaluate(`!document.querySelector('.controls')`),
        Boolean,
        90,
      );
      expect(gone, 'tv-player: os controles não saíram');
    },
    'film-player': () => isPlaying('film-player'),
    'film-seek': async () => {
      const time = () => client.evaluate(`document.querySelector('video').currentTime`);
      const at = await poll(time, (value) => value > 38, 30);
      expect(at > 38, `film-seek: não avançou (${at})`);
      await isPlaying('film-seek');
    },
    'film-hidden': async () => {
      const gone = await poll(
        () => client.evaluate(`!document.querySelector('.controls')`),
        Boolean,
        90,
      );
      expect(gone, 'film-hidden: os controles não saíram');
    },
    'film-episode': () => isPlaying('film-episode'),
    'film-episode-seek': async () => {
      await isPlaying('film-episode-seek');
    },
    'sub-player': () => isPlaying('sub-player'),
    'sub-panel': async () => {
      await press('D');
      await press('O');
      const text = () =>
        client.evaluate(`(document.querySelector('.captions') || {}).innerText || ''`);
      expect(await poll(text, Boolean, 60), 'sub-panel: a legenda não apareceu');
      await check('sub-chosen', texts.subtitles.saved);
    },
    'sub-whole': async () => {
      const seen = await poll(
        () =>
          client.evaluate(
            `!document.querySelector('.controls') && !!document.querySelector('.captions')`,
          ),
        Boolean,
        90,
      );
      expect(seen, 'sub-whole: a legenda não ficou sozinha na imagem');
      await check('sub-alone', '');
    },
    'tv-zap': () => isPlaying('tv-zap'),
    'tv-next': () => isPlaying('tv-next'),
    'tv-back': async () => {
      await isPlaying('tv-back');
      const chosen = await client.evaluate(
        `document.querySelector('.browse__channels .grid__item--active').innerText`,
      );
      expect(chosen.includes('Cai a cada 20 s'), `tv-back: voltou em ${chosen}`);
    },
  };

  /** Opens the page as the camera does, from the code that is on the screen. */
  const scan = async () => {
    const [address, pin] = await client.evaluate(
      `['.pair__address', '.pair__pin'].map((name) => document.querySelector(name).innerText)`,
    );
    return openPairPage(browser, `http://${address}/#${pin.replace(' ', '')}`);
  };
  const account = { address: `${origin}/panel/900-600-120`, username: 'demo' };
  let phone;
  const photo = async (name) => {
    expect(!(await phone.isWide()), `${name}: a página é mais larga que o celular`);
    const { data } = await phone.phone.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 85,
    });
    writeFileSync(path.join(shots, `${label}-${name}.jpg`), Buffer.from(data, 'base64'));
  };
  const hangUp = async (name, view) => {
    await phone.waitFor(view);
    await photo(`phone-${name}`);
    for (const error of phone.phone.errors) {
      // The browser asks for an icon that the page does not have.
      if (!error.startsWith('Failed to load resource')) expect(false, `erro no celular: ${error}`);
    }
    phone.phone.close();
  };
  const phoneSteps = {
    'sub-pair': async () => {
      phone = await scan();
      await phone.waitFor('list', texts.page.forKey.list);
      await photo('phone-key');
    },
    'sub-pair-connected': async () => {
      await phone.submit({ key: 'duas palavras' });
      await phone.waitFor('list', texts.page.badKey);
      await phone.submit({ key: 'outra-chave' });
      await phone.waitFor('waiting', texts.page.forKey.waitingDetail);
    },
    'sub-key-discarded': async () => {
      await phone.waitFor('list', texts.page.forKey.discarded);
      await phone.submit({ key: SUBDL_KEY });
    },
    'sub-key-saved': () => hangUp('key-done', 'done'),
    pair: async () => {
      phone = await scan();
      await phone.waitFor('list');
      await photo('phone-list');
    },
    'pair-connected': async () => {
      // The first try has a field missing.
      await phone.submit({ name: 'Sala', ...account });
      await phone.waitFor('list', texts.profile.required);
      await photo('phone-missing');
      await phone.submit({ password: 'errada' });
      await phone.waitFor('waiting');
      await photo('phone-waiting');
    },
    'pair-discarded': async () => {
      await phone.waitFor('list', texts.page.discarded);
      await phone.submit({ password: 'demo' });
    },
    'pair-imported': () => hangUp('done', 'done'),
    'pair-second': async () => {
      phone = await scan();
      await phone.waitFor('list');
      await phone.chooseType('file');
      await phone.chooseFile(listFile);
      await photo('phone-file');
      await phone.submit({ name: 'Arquivo' });
    },
    'pair-file-imported': () => hangUp('file-done', 'done'),
    'pair-again': async () => {
      phone = await scan();
      await phone.waitFor('list', texts.page.fileAgain);
      await photo('phone-again');
    },
    'pair-new-pin': async () => {
      await phone.chooseFile(listFile);
      await phone.submit();
      await phone.waitFor('pin', texts.page.problems.unpaired);
      await photo('phone-pin');
    },
    'pair-left': async () => {
      // The service says goodbye for half a second. After that nobody answers,
      // and there is no PIN to ask for.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await phone.submit({ pin: '123456' });
      await phone.waitFor('lost', texts.page.lost.unreachable);
      await photo('phone-lost');
      phone.phone.close();
    },
  };

  // Stands in for the TV system, to prove that the Back key reaches it.
  if (version) {
    const { send } = client;
    client.send = async (method, parameters) => {
      if (!method.startsWith('Input.')) return send(method, parameters);
      await client.evaluate('globalThis.isWalking = true');
      const reply = await send(method, parameters);
      await client.evaluate('globalThis.isWalking = false');
      return reply;
    };
    const source = `(${prepareSimulator})()`;
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source });
  } else {
    await client.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.backCalls = 0; window.webOSSystem = { platformBack() { backCalls += 1; } };',
    });
  }
  if (part === 'pair' || part === 'subtitles') {
    // The page only answers in the address that it was called by.
    const onReply = (body) => (body.addresses ? { ...body, addresses: ['127.0.0.1'] } : body);
    services.push(await bridgeService(client, serviceFolder, onReply));
  }
  const hasSubtitles = part === 'subtitles';
  if (hasSubtitles) {
    const source = redirectSubtitles(origin);
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source });
  }
  const opened = hasSubtitles ? subtitlesPage : page;
  await client.send('Page.navigate', { url: pathToFileURL(opened).href });
  // The test browser is in English, so the app must open in English too.
  const { agent, fonts, language: first } = await check('language', texts.language['pt-BR']);
  if (!version) expect(/Chrome\/68\./.test(agent), `navegador inesperado: ${agent}`);
  expect(fonts > 0, 'nenhuma fonte embutida carregou');
  expect(first === 'en', `idioma inicial: ${first}`);
  if (!version) {
    await press('B');
    const calls = await client.evaluate('backCalls');
    expect(calls === 1, `Voltar chamou o sistema ${calls} vez(es), não 1`);
  }

  // As if the TV ended the app after hiding it: it must come back to the same place.
  const reopened = async (name, expected) => {
    await client.evaluate(`
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));`);
    // A field has no text of its own, and a list has only one name.
    const where = `[
      document.activeElement.dataset.focusId,
      document.activeElement.innerText,
    ].join(' ')`;
    const before = await client.evaluate(where);
    await client.send('Page.reload');
    await check(`${name}-reopened`, expected);
    const after = await poll(
      () => client.evaluate(where),
      (text) => text === before,
      20,
    );
    expect(after === before, `${name}: reabriu em outro lugar: ${after}`);
  };

  const provider = `${origin}/panel/900-600-120`;
  const steps = {
    app: () => appSteps(texts, language, provider, origin),
    films: () => filmSteps(texts, language, provider, origin),
    subtitles: () => subtitleSteps(texts, language, provider, origin),
    slow: () => slowSteps(texts, language, origin),
    pair: () => pairSteps(texts, language),
    live: () => liveSteps(texts, language, origin),
  }[part]();
  const mainButtons = focusAfter(texts);
  // Where the TV ends the app, and what must be on the screen after that.
  const endings = {
    'live-category': texts.live.watch,
    'movies-down': texts.menu.movies,
    'film-back': texts.title.restart,
    'film-favorite': texts.common.unfavorite,
    'film-episode-back': texts.common.favorite,
    'list-form-end': texts.profile.userAgentHelp,
    'list-draft': texts.profile.resumed,
  };
  for (const [name, keys, expected, ...typed] of steps) {
    for (const letter of keys) await press(letter, typed);
    const screen = await check(name, expected);
    // Off the path: the next steps would only wait for screens that never come.
    if (!screen.text.includes(expected)) {
      expect(false, `${name}: na tela: ${screen.text.replace(/\s+/g, ' ').slice(0, 200)}`);
      break;
    }
    expect(screen.language === language, `${name}: lang do documento: ${screen.language}`);
    const main = mainButtons[name];
    if (main) {
      const label = await client.evaluate('document.activeElement.innerText.trim()');
      expect(label === main, `${name}: foco em ${label}, não em ${main}`);
    }
    await pointer[name]?.();
    await phoneSteps[name]?.();
    await liveChecks[name]?.();
    if (endings[name]) await reopened(name, endings[name]);
  }
  // The pictures of the test list do not exist.
  const errors = client.errors.filter((error) => !error.startsWith('Failed to load resource'));
  for (const error of errors) expect(false, `erro na página: ${error}`);
  return problems;
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));

mkdirSync(shots, { recursive: true });
// Two pieces, so that one of them has to wait for the other.
const listFile = path.join(shots, 'lista.m3u');
const entries = Array.from(
  { length: 6000 },
  (_, index) =>
    `#EXTINF:-1 group-title="Notícias",Canal ${index}\nhttp://127.0.0.${1 + (index % 2)}/live/${index}.ts\n`,
);
writeFileSync(listFile, `#EXTM3U\n${entries.join('')}`);
const serviceFolder = stageService(
  'com.sintonia.tv.service',
  false,
  path.join(root, 'build/smoke-service'),
);
const services = [];
await makeSmokeVideo();
const mock = createMockServer({ mediaDir, liveFile: 'smoke.webm' });
const subtitles = createMockSubtitles({ registered: 1000 });
const server = createServer((request, response) => {
  if (request.url.startsWith(SUBTITLES_PATH)) {
    const address = decodeURIComponent(request.url.slice(SUBTITLES_PATH.length));
    // A server for each walk would be one more, so all of them share the limit.
    void subtitles.handle(request, response, address);
    return;
  }
  if (!request.url.startsWith('/slow')) {
    mock.emit('request', request, response);
    return;
  }
  // Sends a piece of the list, and then nothing else.
  const entry = '#EXTINF:-1 group-title="A",Canal\nhttp://127.0.0.1/a.ts\n';
  response.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
  response.write(`#EXTM3U\n${entry.repeat(3000)}`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let timer;
const browsers = [];
let isOver = false;
const timeout = new Promise((_, reject) => {
  timer = setTimeout(() => reject(new Error('Tempo esgotado.')), TIMEOUT_MS);
});
try {
  // The parts do not depend on each other, and four browsers take around 1.5 GB.
  // `npm run smoke -- pair` runs only that one.
  if (wanted.includes('subtitles')) {
    const vite = path.join(root, 'node_modules/vite/bin/vite.js');
    const folder = path.dirname(subtitlesPage);
    execFileSync(process.execPath, [vite, 'build', '--outDir', folder, '--emptyOutDir'], {
      cwd: path.join(root, 'app'),
      // Worth more than the real one, which must not be in a test.
      env: { ...process.env, VITE_OPENSUBTITLES_API_KEY: 'smoke' },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  }
  const queue = inSimulator
    ? // The two languages take turns.
      (versions.length > 0 ? versions : simulators).flatMap((version, index) =>
        wanted.map((part, at) => [part, (index + at) % 2 === 0 ? 'pt-BR' : 'en', version]),
      )
    : wanted.flatMap((part) => [
        [part, 'en'],
        [part, 'pt-BR'],
      ]);
  const run = async ([part, language, version]) => {
    const common = [
      '--mute-audio',
      // Nothing leaves this computer, not even for the pictures of the list.
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ];
    const browser = version
      ? await openSimulator(version, common)
      : await openBrowser(chromium68, [
          // The TV does not apply CORS to packaged apps.
          '--disable-web-security',
          '--autoplay-policy=no-user-gesture-required',
          ...common,
        ]);
    // Another part failed meanwhile, and nobody else would close this one.
    if (isOver) {
      await browser.close();
      return [];
    }
    browsers.push(browser);
    const problems = await walk(browser, part, language, origin, version);
    // Each one takes twice the memory of a browser.
    if (version) {
      await browser.close();
      const result = problems.length === 0 ? 'ok   ' : 'FALHA';
      console.log(`${result} webOS TV ${version}, ${part} em ${language} (${browser.engine})`);
      for (const problem of problems.splice(0)) console.error(problem);
      if (result === 'FALHA') process.exitCode = 1;
    }
    return problems;
  };
  // Two windows take the focus, and the keyboard of the TV, from each other.
  const walks = Array.from(
    { length: inSimulator ? 1 : availableMemory() < 3000 ? 2 : 4 },
    async () => {
      const problems = [];
      for (let task = queue.shift(); task && !isOver; task = queue.shift())
        problems.push(...(await run(task)));
      return problems;
    },
  );
  const problems = (await Promise.race([Promise.all(walks), timeout])).flat();
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else if (!inSimulator)
    console.log(
      chosen.length > 0
        ? `Chromium 68: ${chosen.join(', ')} em en e pt-BR.`
        : 'Chromium 68: todas as telas, em en e pt-BR, só com o controle, e a configuração pelo celular.',
    );
} catch (error) {
  console.error(error.message, error.cause?.message ?? '');
  process.exitCode = 1;
} finally {
  isOver = true;
  clearTimeout(timer);
  services.forEach((end) => end());
  await Promise.all(browsers.map((browser) => browser.close()));
  server.closeAllConnections();
  server.close();
}
