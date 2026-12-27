import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium68, openBrowser, poll, sleep } from './browser.mjs';

const root = path.resolve(import.meta.dirname, '..');
const page = path.join(root, 'app/dist/index.html');
const shots = path.join(root, 'build/smoke');
// The first run also builds the font cache, which takes about 25 s.
const TIMEOUT_MS = 90_000;

const KEYS = { L: 37, U: 38, R: 39, D: 40, O: 13, B: 461 };

/** What a step types into a field. */
const QUERY = 'farol';

/**
 * The walk over the mockup, with the remote only. Each step has its keys and a
 * text of the app that must show up. L, U, R, D are arrows, O is OK, B is Back.
 * H holds OK without the TV saying that it repeats, and T types.
 */
const steps = (texts, language) => [
  // A held OK must not also press the button of the next screen.
  ['method', language === 'en' ? 'H' : 'DH', texts.method.title],
  ['pair', 'O', texts.pair.step3],
  ['received', 'O', texts.pair.received],
  ['importing', 'O', texts.importing.wait],
  ['imported', '', texts.importing.done],
  ['home-first', 'O', texts.home.firstTitle],
  ['live', 'O', texts.live.next],
  ['live-down', 'DDDDDDDDDDDDDDD', texts.live.next],
  ['live-player', 'O', texts.live.zap],
  ['live-zap', 'UUUU', texts.live.zap],
  ['live-error', 'DDDDDDDDDDDDDDDDDDDD', texts.errors.unavailable.title],
  ['live-again', 'B', texts.live.next],
  ['live-category', 'LDDDDDDDD', texts.live.next],
  ['menu', 'L', texts.menu.settings],
  ['movies', 'DO', texts.menu.movies],
  ['movie', 'DO', texts.title.watch],
  ['player', 'O', texts.player.audio],
  ['timeline', 'U', texts.player.seekHint],
  ['subtitles', 'DRRRO', texts.subtitles.credit],
  ['subtitles-look', 'DDDDDDDDD', texts.subtitles.background],
  ['movies-again', 'BBB', texts.menu.movies],
  ['series', 'LLDO', texts.menu.series],
  ['episodes', 'DO', texts.common.favorite],
  ['episode-player', 'O', texts.player.audio],
  ['episode-list', 'BDD', texts.title.season.replace(/{{.*}}/, '2')],
  ['search', 'BLLDO', texts.search.help],
  ['search-typing', 'H', texts.search.help],
  ['search-found', 'T', texts.search.movies],
  ['search-rows', 'BDD', texts.search.series],
  ['settings', 'LDO', texts.settings.lists],
  ['appearance', 'DO', texts.subtitles.size],
  ['profiles', 'BUO', texts.profiles.add],
  ['profile-panel', 'O', texts.profiles.update],
  ['profile', 'DO', texts.profile.nameHelp],
  ['profile-end', 'DDDDDDDDDDDD', texts.profile.userAgentHelp],
  ['profile-remove', 'RDDO', texts.profile.removeDetail],
  ['profile-new', 'BBDDODO', texts.profile.new],
  ['profile-missing', 'RO', texts.profile.required],
  ['gallery', 'BBBDDDO', texts.gallery.caption],
  ...Object.keys(texts.errors)
    .filter((code) => texts.errors[code].title)
    .map((code, index) => [
      `error-${code}`,
      index === 0 ? 'DDD' : 'D',
      texts.errors[code].detail.slice(0, 40),
    ]),
  ['home', 'BDDOB', texts.home.lastChannel],
  ['home-rows', 'DDD', texts.home.favorites],
];

for (const [file, hint] of [
  [chromium68, 'npm run tools'],
  [page, 'npm run build'],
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
  // The areas that scroll end before the screen does.
  const area = active.closest('[data-scroll="y"]');
  const { top, bottom } = area ? area.getBoundingClientRect() : { top: 0, bottom: innerHeight };
  const middle = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  // Names from the provider may end in an ellipsis. Texts of the app may not.
  const mayCut = (node) =>
    node.closest('svg, .preview__title, .poster__title') ||
    getComputedStyle(node).textOverflow === 'ellipsis';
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
      box.top >= top - 1 &&
      box.bottom <= bottom + 1 &&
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

async function walk(client, language) {
  const texts = JSON.parse(readFileSync(path.join(root, `app/src/i18n/${language}.json`), 'utf8'));
  const problems = [];
  const expect = (condition, message) => {
    if (!condition) problems.push(`[${language}] ${message}`);
  };
  const read = async () => (await client.evaluate(`(${readScreen})()`)) ?? { text: '' };
  const press = async (letter) => {
    if (letter === 'T') {
      for (const text of QUERY) await client.send('Input.dispatchKeyEvent', { type: 'char', text });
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
    writeFileSync(path.join(shots, `${language}-${name}.jpg`), Buffer.from(data, 'base64'));
    return screen;
  };

  const point = (type, x, y) =>
    client.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      ...(type !== 'mouseMoved' && { button: 'left', clickCount: 1 }),
    });
  /** What the Magic Remote does, right after the step with that name. */
  const pointer = {
    'live-down': async () => {
      const active = () =>
        client.evaluate(
          `document.activeElement.querySelector('.grid__item--active').id.split('-').pop()`,
        );
      // The list slides under a pointer that stands still, which must not count.
      await point('mouseMoved', 900, 500);
      const before = Number(await active());
      for (const letter of 'DDDDD') await press(letter);
      await sleep(400);
      await point('mouseMoved', 900, 500);
      const after = Number(await active());
      expect(after === before + 5, `ponteiro parado: do item ${before} foi para ${after}`);
      await point('mouseMoved', 5, 1075);
    },
    player: async () => {
      await point('mouseMoved', 900, 300);
      await point('mousePressed', 900, 300);
      await point('mouseReleased', 900, 300);
      const { focused } = await read();
      expect(/button|timeline/.test(focused), `clique na imagem: foco em ${focused || 'nada'}`);
    },
    'search-typing': async () => {
      const { focused } = await read();
      expect(focused === 'field__input', `OK segurado no campo: foco em ${focused}`);
    },
  };

  // Stands in for the TV system, to prove that the Back key reaches it.
  await client.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.backCalls = 0; window.webOSSystem = { platformBack() { backCalls += 1; } };',
  });
  await client.send('Page.navigate', { url: pathToFileURL(page).href });
  // The test browser is in English, so the app must open in English too.
  const { agent, fonts, language: first } = await check('language', texts.language['pt-BR']);
  expect(/Chrome\/68\./.test(agent), `navegador inesperado: ${agent}`);
  expect(fonts > 0, 'nenhuma fonte embutida carregou');
  expect(first === 'en', `idioma inicial: ${first}`);
  await press('B');
  const calls = await client.evaluate('backCalls');
  expect(calls === 1, `Voltar chamou o sistema ${calls} vez(es), não 1`);

  for (const [name, keys, expected] of steps(texts, language)) {
    for (const letter of keys) await press(letter);
    const screen = await check(name, expected);
    // Off the path: the next steps would only wait for screens that never come.
    if (!screen.text.includes(expected)) {
      expect(false, `${name}: na tela: ${screen.text.replace(/\s+/g, ' ').slice(0, 200)}`);
      break;
    }
    expect(screen.language === language, `${name}: lang do documento: ${screen.language}`);
    await pointer[name]?.();
  }
  for (const error of client.errors) expect(false, `erro na página: ${error}`);
  return problems;
}

mkdirSync(shots, { recursive: true });
let timer;
const browsers = [];
const timeout = new Promise((_, reject) => {
  timer = setTimeout(() => reject(new Error('Tempo esgotado.')), TIMEOUT_MS);
});
try {
  const walks = ['en', 'pt-BR'].map(async (language) => {
    const browser = await openBrowser(chromium68);
    browsers.push(browser);
    return walk(browser.page, language);
  });
  const problems = (await Promise.race([Promise.all(walks), timeout])).flat();
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else console.log('Chromium 68: todas as telas do mockup em en e pt-BR, só com o controle.');
} catch (error) {
  console.error(error.message, error.cause?.message ?? '');
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  await Promise.all(browsers.map((browser) => browser.close()));
}
