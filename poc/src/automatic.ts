import { version as reactVersion } from 'react';
import { requestLuna } from '../../app/src/platform/luna';
import {
  Cancelled,
  errorText,
  orCancel,
  request,
  SERVER,
  SERVICE,
  type Result,
  type Status,
} from './report';
import { runWorker, type ImportResult, type QuotaResult } from './worker';

interface Outcome {
  status: Status;
  detail: string;
  data?: unknown;
}

interface AutomaticTest {
  id: string;
  label: string;
  /** What to expect while waiting. */
  hint?: string;
  run: (signal: AbortSignal) => Promise<Outcome>;
}

const ok = (detail: string, data?: unknown): Outcome => ({ status: 'ok', detail, data });
const info = (detail: string, data?: unknown): Outcome => ({ status: 'info', detail, data });
const fail = (detail: string, data?: unknown): Outcome => ({ status: 'fail', detail, data });

const CODECS = {
  h264: 'video/mp4; codecs="avc1.640029"',
  hevc: 'video/mp4; codecs="hvc1.1.6.L123.B0"',
  aac: 'audio/mp4; codecs="mp4a.40.2"',
  ac3: 'audio/mp4; codecs="ac-3"',
  eac3: 'audio/mp4; codecs="ec-3"',
  mp3: 'audio/mpeg',
};

const VIDEO_TYPES = [
  'application/vnd.apple.mpegurl',
  'video/mp4',
  'video/x-matroska',
  'video/mp2t',
];

const REQUIRED_USER_AGENT = 'SintoniaTest/1.0';

async function getEcho(headers: Record<string, string>) {
  const response = await request('/echo', { headers });
  const body = (await response.json()) as { headers: Record<string, string> };
  return body.headers;
}

function usedHeapMegabytes(): number | null {
  const { memory } = performance as Performance & { memory?: { usedJSHeapSize: number } };
  return memory ? Math.round(memory.usedJSHeapSize / 1024 / 1024) : null;
}

function fileWorker(): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker('worker.js');
    const timer = setTimeout(() => reject(new Error('timeout')), 5000);
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    worker.onmessage = (event: MessageEvent<string>) => {
      finish();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'error'));
    };
  });
}

/** Moves many cards for two seconds and counts the frames. */
function measureFrames(): Promise<number> {
  return new Promise((resolve) => {
    const stage = document.createElement('div');
    stage.className = 'frames';
    for (let i = 0; i < 60; i += 1) {
      const card = document.createElement('div');
      card.textContent = String(i);
      stage.appendChild(card);
    }
    document.body.appendChild(stage);
    let frames = 0;
    let started: number | null = null;
    const step = (time: number) => {
      started = started ?? time;
      const elapsed = time - started;
      if (elapsed >= 2000) {
        stage.remove();
        resolve(Math.round((frames * 1000) / elapsed));
        return;
      }
      frames += 1;
      stage.style.transform = `translateX(${-elapsed / 4}px)`;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

const importTest = (count: number): AutomaticTest => ({
  id: `import-${count}`,
  label: `Lista com ${count.toLocaleString('pt-BR')} itens`,
  hint: 'pode levar até 3 minutos',
  run: async (signal) => {
    const url = `${SERVER}/list.m3u?count=${count}`;
    const result = await runWorker<ImportResult>('import', url, 180_000, signal);
    const seconds = (result.parseMs + result.storeMs) / 1000;
    const text = `${seconds.toFixed(1)} s (gravação: ${(result.storeMs / 1000).toFixed(1)} s)`;
    return result.items === count
      ? ok(text, result)
      : fail(`leu ${result.items} itens em ${text}`, result);
  },
});

const TESTS: AutomaticTest[] = [
  {
    id: 'engine',
    label: 'Motor web e React',
    run: async () => {
      const chrome = /Chrome\/(\S+)/.exec(navigator.userAgent)?.[1] ?? 'desconhecido';
      return ok(`Chromium ${chrome}, React ${reactVersion}`, {
        screen: [window.innerWidth, window.innerHeight, window.devicePixelRatio],
        heapMegabytes: usedHeapMegabytes(),
        origin: window.origin,
      });
    },
  },
  {
    id: 'device',
    label: 'Modelo e versão da TV',
    run: async () => {
      const reply = await requestLuna('luna://com.webos.service.tv.systemproperty/getSystemInfo', {
        keys: ['modelName', 'firmwareVersion', 'sdkVersion', 'UHD'],
      });
      return ok(`${String(reply['modelName'])}, webOS ${String(reply['sdkVersion'])}`, reply);
    },
  },
  {
    id: 'language',
    label: 'Idioma detectado',
    run: async () => {
      const reply = await requestLuna('luna://com.webos.settingsservice/getSystemSettings', {
        keys: ['localeInfo'],
      }).catch((error: unknown) => ({ error: errorText(error) }));
      const settings = (reply as { settings?: { localeInfo?: { locales?: { UI?: string } } } })
        .settings;
      const system = settings?.localeInfo?.locales?.UI;
      const text = `navegador: ${navigator.language}; sistema: ${system ?? 'não informado'}`;
      return system && system !== navigator.language ? fail(text, reply) : info(text, reply);
    },
  },
  {
    id: 'bridges',
    label: 'Recursos do webOS',
    run: async () => {
      const names = ['webOSSystem', 'PalmSystem', 'WebOSServiceBridge', 'PalmServiceBridge'];
      const present = names.filter((name) => name in window);
      const system = window.webOSSystem ?? window.PalmSystem;
      const back = typeof system?.platformBack;
      return info(`${present.join(', ') || 'nenhum'}; platformBack: ${back}`, { present, back });
    },
  },
  {
    id: 'http',
    label: 'Servidor só HTTP',
    run: async () => {
      const response = await request('/cors');
      return response.ok ? ok('acessa') : fail(`HTTP ${response.status}`);
    },
  },
  {
    id: 'cors',
    label: 'Resposta sem CORS',
    run: async () => {
      const response = await request('/nocors');
      return ok('o app consegue ler', await response.json());
    },
  },
  {
    id: 'redirect',
    label: 'Redirecionamento',
    run: async () => {
      const response = await request('/redirect/redirect/cors');
      return response.redirected && response.ok ? ok('segue') : fail(`HTTP ${response.status}`);
    },
  },
  {
    id: 'user-agent-fetch',
    label: 'User-Agent próprio direto no app',
    run: async () => {
      const headers = await getEcho({ 'User-Agent': REQUIRED_USER_AGENT });
      return headers['user-agent'] === REQUIRED_USER_AGENT
        ? ok('envia', headers)
        : fail('a TV envia o dela', headers);
    },
  },
  {
    id: 'custom-header',
    label: 'Cabeçalho X-User-Agent',
    run: async () => {
      const headers = await getEcho({ 'X-User-Agent': REQUIRED_USER_AGENT });
      return headers['x-user-agent'] ? ok('envia sem consulta prévia', headers) : fail('não envia');
    },
  },
  {
    id: 'service',
    label: 'Serviço JS na TV',
    run: async () => {
      const reply = await requestLuna(`${SERVICE}/diagnostics`);
      const { node } = reply;
      return typeof node === 'string' ? ok(`Node ${node}`, reply) : fail('sem versão', reply);
    },
  },
  {
    id: 'user-agent-service',
    label: 'User-Agent próprio pelo serviço',
    run: async () => {
      const reply = await requestLuna(`${SERVICE}/fetch`, {
        url: `${SERVER}/redirect/echo`,
        userAgent: REQUIRED_USER_AGENT,
      });
      const { headers } = JSON.parse(String(reply['text'])) as { headers: Record<string, string> };
      return headers['user-agent'] === REQUIRED_USER_AGENT ? ok('envia') : fail('não envia');
    },
  },
  {
    id: 'worker-file',
    label: 'Worker por arquivo',
    run: async () => ok(await fileWorker()),
  },
  importTest(10_000),
  importTest(50_000),
  importTest(100_000),
  {
    id: 'quota',
    label: 'Espaço para dados',
    hint: 'pode levar até 3 minutos',
    run: async (signal) => {
      const result = await runWorker<QuotaResult>('quota', 150, 180_000, signal);
      const text = result.error
        ? `${result.megabytes} MB (${result.error})`
        : `pelo menos ${result.megabytes} MB`;
      return result.megabytes >= 20 ? ok(text, result) : fail(text, result);
    },
  },
  {
    id: 'mse',
    label: 'Formatos aceitos pelo MSE',
    run: async () => {
      const supported = Object.entries(CODECS)
        .filter(([, type]) => MediaSource.isTypeSupported(type))
        .map(([name]) => name);
      return info(supported.join(', ') || 'nenhum', supported);
    },
  },
  {
    id: 'can-play',
    label: 'Formatos que a TV declara tocar',
    run: async () => {
      const video = document.createElement('video');
      const answers = VIDEO_TYPES.map((type) => [type, video.canPlayType(type) || 'não']);
      return info(answers.map((pair) => pair.join(': ')).join('; '), answers);
    },
  },
  {
    id: 'frames',
    label: 'Fluidez de animação',
    run: async () => {
      const frames = await measureFrames();
      return frames >= 30 ? ok(`${frames} quadros/s`) : fail(`${frames} quadros/s`);
    },
  },
];

export async function runAutomatic(
  signal: AbortSignal,
  onStart: (text: string) => void,
  onResult: (result: Result) => void,
) {
  for (const [index, { id, label, hint, run }] of TESTS.entries()) {
    onStart(`Teste ${index + 1} de ${TESTS.length}: ${label}${hint ? ` (${hint})` : ''}`);
    let outcome: Outcome;
    try {
      outcome = await orCancel(run(signal), signal);
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      outcome = fail(errorText(error));
    }
    onResult({ id, label, ...outcome });
  }
}
