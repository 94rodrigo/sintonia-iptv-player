import { parse } from 'acorn';
import { JSDOM } from 'jsdom';
import { setImmediate } from 'node:timers';
import { afterEach, describe, expect, it } from 'vitest';
import { OPENING, PROBE, processMemory, slowKeys, summary, trend } from './probe.mjs';

const APP = 'com.sintonia.tv';

describe('medidor', () => {
  it.each([
    ['PROBE', PROBE],
    ['OPENING', OPENING],
  ])('%s usa só a sintaxe do Chromium 68', (_, code) => {
    expect(() => parse(code, { ecmaVersion: 2019 })).not.toThrow();
  });

  it('lê a memória do app na linha do monitor da LG', () => {
    expect(processMemory(`2131  ${APP}  0  12.5  18.20  262144`, APP)).toBe(256);
  });

  it.each([
    'PID   ID   DISPLAY ID  CPU(%)  MEMORY(%)  MEMORY(KB)',
    `2140  ${APP}.service  0  0.1  2.00  32768`,
    `<${APP}> is not running. Please launch the app or service.`,
    '====================',
    '',
  ])('ignora a linha "%s"', (line) => {
    expect(processMemory(line, APP)).toBeNull();
  });

  it('resume os tempos, em qualquer ordem', () => {
    expect(summary([30, 10, 20])).toBe('20 ms na metade, 30 ms em 9 de 10, pior 30 ms (3 vezes)');
    expect(summary([])).toBe('nenhum');
  });

  it('explica as cinco teclas mais lentas, da pior para a melhor', () => {
    const key = (drawing, more) => ({
      queued: 5,
      drawing,
      isBack: false,
      lostFocus: false,
      ...more,
    });
    const lines = slowKeys([key(1100), key(9000, { isBack: true, lostFocus: true })]);
    expect(lines).toEqual([
      '  Tecla lenta (Voltar): 5 ms na fila, 9000 ms até desenhar, e o app perdeu o foco',
      '  Tecla lenta: 5 ms na fila, 1100 ms até desenhar',
    ]);
    expect(slowKeys(Array.from({ length: 9 }, () => key(1100)))).toHaveLength(5);
    expect(slowKeys([])).toEqual([]);
  });

  it('mostra a tendência, sem as primeiras leituras', () => {
    expect(trend([90, 10, 20, 15, 12], 1)).toBe('10 no começo, 20 na metade, 12 no fim, pior 20');
    expect(trend([10], 1)).toBe('poucas leituras');
  });
});

/**
 * A page with the probe in it, as the TV gets it: the text runs in the window.
 * The clock is of the test, and nothing is drawn until it says so.
 */
function openPage({ observer = null } = {}) {
  const dom = new JSDOM('<main></main><video class="video"></video>', {
    runScripts: 'outside-only',
  });
  const { window } = dom;
  const { document } = window;
  let now = 1000;
  let frames = [];
  let isHidden = false;
  window.performance.now = () => now;
  const marks = new Set();
  window.performance.getEntriesByName = (name) => (marks.has(name) ? [{ name }] : []);
  window.requestAnimationFrame = (callback) => frames.push(callback);
  window.setTimeout = (callback) => callback();
  Object.defineProperty(document, 'hidden', { get: () => isHidden });
  if (observer) window.PerformanceObserver = observer;
  const video = document.querySelector('video');
  const main = document.querySelector('main');
  const fire = (target, type, more = {}) => {
    const event = new window.Event(type, { bubbles: type === 'keydown' });
    for (const [name, value] of Object.entries({ timeStamp: now, ...more })) {
      Object.defineProperty(event, name, { value });
    }
    target.dispatchEvent(event);
  };
  /** The observer of the page is told after the work that changed it. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const page = {
    marks,
    window,
    video,
    isInstalled: window.eval(PROBE),
    read: () => window.sintoniaProbe(),
    pass: (ms) => (now += ms),
    key: (more) => fire(document.body, 'keydown', more),
    draw: () => {
      const waiting = frames;
      frames = [];
      for (const callback of waiting) callback();
    },
    load: () => fire(video, 'loadstart'),
    data: () => fire(video, 'loadedmetadata'),
    fail: (target = video) => fire(target, 'error'),
    show: async () => {
      video.className = 'video video--on';
      await settle();
    },
    lose: async () => {
      video.className = 'video';
      await settle();
    },
    watch: (kind) => {
      if (kind === null) main.removeAttribute('data-watching');
      else main.setAttribute('data-watching', kind);
    },
    hide: (value) => {
      isHidden = value;
      fire(document, 'visibilitychange');
    },
    /** What the app does for a channel: the key, the wait, the address and the picture. */
    tune: async (ms) => {
      page.key();
      await page.lose();
      page.pass(ms / 2);
      page.load();
      page.pass(ms / 2);
      await page.show();
    },
  };
  return page;
}

const NONE = { channel: [], title: [], preview: [], returns: 0 };

describe('sonda na página', () => {
  let page;
  afterEach(() => page.window.close());

  it('instala uma vez só, e responde sem nada para contar', () => {
    page = openPage();
    expect(page.isInstalled).toBe(true);
    const { sintoniaProbe } = page.window;
    expect(page.window.eval(PROBE)).toBe(true);
    expect(page.window.sintoniaProbe).toBe(sintoniaProbe);
    page.key();
    page.draw();
    // Twice in the page, it would count every key two times.
    expect(page.read().keys).toHaveLength(1);
    expect(page.read()).toEqual({
      keys: [],
      busyKeys: [],
      slow: [],
      updating: null,
      pictures: NONE,
      steps: [],
      long: { count: 0, worst: 0 },
      failures: 0,
      isHidden: false,
      isPlaying: false,
      dropped: null,
      images: 0,
    });
  });

  it('funciona sem vídeo na página e sem aviso de tarefas longas', () => {
    const observer = function PerformanceObserver() {
      throw new TypeError('longtask');
    };
    page = openPage({ observer });
    page.video.remove();
    expect(page.isInstalled).toBe(true);
    expect(page.read()).toMatchObject({ isPlaying: false, dropped: null });
  });

  it('conta as pausas longas e guarda a pior de cada leitura', () => {
    let tell;
    const observer = function PerformanceObserver(callback) {
      tell = (...durations) =>
        callback({ getEntries: () => durations.map((duration) => ({ duration })) });
      this.observe = () => undefined;
    };
    page = openPage({ observer });
    tell(80.4, 210.6);
    tell(60);
    expect(page.read().long).toEqual({ count: 3, worst: 211 });
    expect(page.read().long).toEqual({ count: 0, worst: 0 });
  });

  describe('teclas', () => {
    it('mede da tecla até depois do quadro que a mostra', () => {
      page = openPage();
      page.key();
      page.pass(42);
      expect(page.read().keys).toEqual([]);
      page.draw();
      expect(page.read().keys).toEqual([42]);
      expect(page.read().keys).toEqual([]);
    });

    it('inclui o tempo que a tecla esperou na fila', () => {
      page = openPage();
      page.key({ timeStamp: 970 });
      page.pass(20);
      page.draw();
      expect(page.read().keys).toEqual([50]);
    });

    it.each([
      ['de outro relógio', 1_700_000_000_000],
      ['zerada', -70_000],
    ])('não confia em uma hora %s', (_, timeStamp) => {
      page = openPage();
      page.key({ timeStamp });
      page.pass(20);
      page.draw();
      expect(page.read().keys).toEqual([20]);
    });

    it.each(['catalog', 'guide'])('separa as teclas durante a atualização de "%s"', (task) => {
      page = openPage();
      page.marks.add(`sintonia:${task}`);
      page.key();
      page.pass(150);
      // It ended meanwhile, but the key was pressed with it on its way.
      page.marks.clear();
      page.draw();
      page.key();
      page.pass(30);
      page.draw();
      expect(page.read()).toMatchObject({ keys: [30], busyKeys: [150], updating: null });
      page.marks.add(`sintonia:${task}`);
      expect(page.read()).toMatchObject({ keys: [], busyKeys: [], updating: task });
    });

    it('não conta a repetição de uma tecla segurada', () => {
      page = openPage();
      page.key();
      page.key({ repeat: true });
      page.key({ repeat: true });
      page.draw();
      expect(page.read().keys).toHaveLength(1);
    });

    it('não conta a tecla que tirou o app da frente', () => {
      page = openPage();
      page.key();
      page.hide(true);
      page.pass(90_000);
      page.hide(false);
      page.draw();
      expect(page.read().keys).toEqual([]);
      page.key();
      page.pass(30);
      page.draw();
      expect(page.read().keys).toEqual([30]);
    });

    it('diz onde a tecla muito lenta esperou, e se o app perdeu o foco', () => {
      page = openPage();
      page.window.document.hasFocus = () => true;
      page.key({ timeStamp: 600, keyCode: 40 });
      page.pass(1500);
      page.draw();
      page.key({ keyCode: 461 });
      page.window.dispatchEvent(new page.window.Event('blur'));
      page.pass(12_000);
      page.draw();
      page.key({ keyCode: 461 });
      page.pass(900);
      page.draw();
      expect(page.read().slow).toEqual([
        { queued: 400, drawing: 1500, isBack: false, lostFocus: false },
        { queued: 0, drawing: 12_000, isBack: true, lostFocus: true },
      ]);
      expect(page.read().slow).toEqual([]);
    });

    it('guarda no máximo 600 por leitura, e volta a contar na seguinte', () => {
      page = openPage();
      for (let time = 0; time < 5000; time += 1) page.key();
      page.draw();
      expect(page.read().keys).toHaveLength(600);
      page.key();
      page.draw();
      expect(page.read().keys).toHaveLength(1);
    });
  });

  describe('imagem', () => {
    it.each(['channel', 'title'])('mede da tecla até a imagem em "%s"', async (kind) => {
      page = openPage();
      page.watch(kind);
      await page.tune(1200);
      expect(page.read().pictures).toEqual({ ...NONE, [kind]: [1200] });
      expect(page.read().pictures).toEqual(NONE);
    });

    it('separa as etapas da troca de canal, e só dela', async () => {
      page = openPage();
      for (const kind of ['title', 'channel']) {
        page.watch(kind);
        page.key();
        await page.lose();
        page.pass(500);
        page.load();
        page.pass(1500);
        page.data();
        page.pass(2000);
        await page.show();
      }
      const taken = page.read();
      expect(taken.pictures.channel).toEqual([4000]);
      expect(taken.steps).toEqual([[500, 1500, 2000]]);
      expect(page.read().steps).toEqual([]);
    });

    it('não separa as etapas de um canal que foi recusado antes de abrir', async () => {
      page = openPage();
      page.watch('channel');
      page.key();
      await page.lose();
      page.load();
      page.fail();
      page.pass(1400);
      page.load();
      page.data();
      await page.show();
      expect(page.read()).toMatchObject({ steps: [], pictures: { channel: [1400] } });
      page.key();
      await page.lose();
      page.load();
      page.data();
      page.pass(900);
      await page.show();
      expect(page.read().steps).toEqual([[0, 0, 900]]);
    });

    it('não separa as etapas quando a TV não avisa do começo do vídeo', async () => {
      page = openPage();
      page.watch('channel');
      page.data();
      await page.tune(1000);
      expect(page.read()).toMatchObject({ steps: [], pictures: { channel: [1000] } });
    });

    it('chama de prévia a imagem fora da tela cheia', async () => {
      page = openPage();
      await page.tune(900);
      page.watch('channel');
      await page.tune(1500);
      page.watch(null);
      await page.tune(700);
      expect(page.read().pictures).toEqual({ ...NONE, preview: [900, 700], channel: [1500] });
    });

    it('não conta de novo a prévia que vai para a tela cheia', async () => {
      page = openPage();
      await page.tune(900);
      page.key();
      page.watch('channel');
      // The app writes the class again at every change of state.
      await page.show();
      expect(page.read().pictures).toEqual({ ...NONE, preview: [900] });
    });

    it('conta uma reconexão como volta sem tecla, e não como troca', async () => {
      page = openPage();
      page.watch('channel');
      await page.tune(1000);
      page.pass(60_000);
      await page.lose();
      page.pass(4000);
      page.load();
      page.pass(1000);
      await page.show();
      expect(page.read().pictures).toEqual({ ...NONE, channel: [1000], returns: 1 });
    });

    it('conta desde a tecla quando o endereço é recusado e tentado de novo', async () => {
      page = openPage();
      page.watch('channel');
      page.key();
      await page.lose();
      page.pass(800);
      page.load();
      page.fail();
      page.pass(2000);
      page.load();
      page.pass(700);
      await page.show();
      expect(page.read()).toMatchObject({ failures: 1, pictures: { ...NONE, channel: [3500] } });
    });

    it('em uma troca rápida, conta só o último canal, desde a última tecla', async () => {
      page = openPage();
      page.watch('channel');
      await page.tune(1000);
      page.pass(10_000);
      for (let time = 0; time < 5; time += 1) {
        page.key();
        await page.lose();
        page.pass(200);
      }
      page.pass(300);
      page.load();
      page.pass(600);
      await page.show();
      expect(page.read().pictures).toEqual({ ...NONE, channel: [1000, 1100] });
    });

    it('não conta a abertura que passou de um minuto', async () => {
      page = openPage();
      page.watch('channel');
      await page.show();
      await page.tune(60_000);
      expect(page.read().pictures).toEqual(NONE);
      await page.tune(59_999);
      expect(page.read().pictures.channel).toEqual([59_999]);
    });

    it('não conta o tempo em que o app ficou oculto', async () => {
      page = openPage();
      page.watch('channel');
      page.key();
      await page.lose();
      page.pass(500);
      page.load();
      page.hide(true);
      expect(page.read().isHidden).toBe(true);
      page.pass(30_000);
      page.hide(false);
      page.load();
      page.pass(1000);
      await page.show();
      expect(page.read()).toMatchObject({ isHidden: false, pictures: { ...NONE, returns: 1 } });
    });

    it('conta desde a tecla mesmo quando o endereço demora a ser pedido', async () => {
      page = openPage();
      page.key();
      page.watch('title');
      page.draw();
      page.pass(3000);
      page.load();
      page.pass(600);
      await page.show();
      expect(page.read().pictures).toEqual({ ...NONE, title: [3600] });
    });

    it('com a tecla segurada, conta desde a última repetição', async () => {
      page = openPage();
      page.watch('channel');
      await page.show();
      page.read();
      page.key();
      await page.lose();
      for (let time = 0; time < 30; time += 1) {
        page.pass(100);
        page.key({ repeat: true });
      }
      page.pass(500);
      page.load();
      page.pass(700);
      await page.show();
      expect(page.read().pictures).toEqual({ ...NONE, channel: [1200] });
    });

    it('não conta uma troca que começou e acabou no mesmo instante', async () => {
      page = openPage();
      page.watch('channel');
      await page.tune(1000);
      page.read();
      page.video.className = 'video';
      await page.show();
      expect(page.read().pictures).toEqual(NONE);
    });

    it('guarda no máximo 600 de cada tipo por leitura', async () => {
      page = openPage();
      page.watch('channel');
      for (let time = 0; time < 650; time += 1) await page.tune(10);
      page.watch('title');
      await page.tune(20);
      const { pictures } = page.read();
      expect(pictures.channel).toHaveLength(600);
      expect(pictures.title).toEqual([20]);
    });

    it('conta só os erros do vídeo, e não os das capas', () => {
      page = openPage();
      const cover = page.window.document.body.appendChild(
        page.window.document.createElement('img'),
      );
      page.fail(cover);
      page.fail();
      expect(page.read()).toMatchObject({ failures: 1, images: 1 });
      expect(page.read().failures).toBe(0);
    });
  });

  it('só entrega números: nada do que se assiste', async () => {
    page = openPage();
    page.video.src = 'http://painel.example.com/live/demo/demo/1.ts';
    page.window.document.querySelector('main').textContent = 'Canal Secreto';
    page.watch('channel');
    await page.tune(1000);
    page.draw();
    expect(JSON.stringify(page.read())).not.toMatch(/example|demo|Secreto/);
  });
});
