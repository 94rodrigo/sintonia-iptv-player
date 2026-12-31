import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { connect, poll } from './browser.mjs';
import { OPENING, PROBE, processMemory, sizeOf, slowKeys, summary, trend } from './probe.mjs';

/**
 * Follows the app while someone uses it on the TV, through the inspector of LG.
 * It presses nothing and changes nothing. Ends with Ctrl+C, or when the app
 * closes, and then tells what it saw.
 *
 *   npm run tv:measure                    the TV that was named `tv`
 *   npm run tv:measure -- --device sala   another one
 *
 * `--at ws://...` follows a browser of this computer, to rehearse.
 */
const root = path.resolve(import.meta.dirname, '..');
/** Refuses what it does not know: a rehearsal must never reach the TV by mistake. */
function readOptions() {
  const text = { type: 'string' };
  const options = { at: text, device: text, every: text, patience: text };
  try {
    const { values } = parseArgs({ options });
    const { at = null, device = 'tv', every = '60', patience = '30' } = values;
    if (at !== null && !URL.canParse(at)) throw new Error();
    if (at !== null && !at.startsWith('ws://')) throw new Error();
    if (!(Number(every) > 0 && Number(patience) > 0)) throw new Error();
    return { at, device, every: Number(every), patience: Number(patience) };
  } catch {
    console.error(
      'Opções: --device NOME, --every SEGUNDOS, --patience SEGUNDOS e, para ensaiar, --at ws://ENDEREÇO.',
    );
    return process.exit(1);
  }
}
const { at: given, device, every, patience } = readOptions();
const EVERY_MS = every * 1000;
/** Freeing the memory stops the page for a moment, so it is not done every time. */
const COLLECT_EVERY = 5;
/** Of docs/SPEC.md, section 9. */
const GOALS = { opening: 4000, key: 100, picture: 5000 };

const APP = 'com.sintonia.tv';
const tool = (name) => path.join(root, `node_modules/@webos-tools/cli/bin/${name}.js`);
const PATIENCE_MS = patience * 1000;
/** Readings while the app is still opening say nothing about growth. */
const WARM_UP = 5;
const onlyLocal = ['--require', path.join(root, 'scripts/only-local.cjs')];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let inspector;
let monitor;

/** One try. Null when the app has not reached the inspector yet. */
function askForPage() {
  const child = spawn(process.execPath, [
    ...onlyLocal,
    tool('ares-inspect'),
    ...['--device', device, '--app', APP],
  ]);
  inspector = child;
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => resolve(null), PATIENCE_MS);
    const read = (chunk) => {
      output += chunk;
      const found = /[?&]ws=([^\s&"]+)/.exec(output);
      if (found) resolve(`ws://${found[1].replace('localhost', '127.0.0.1')}`);
      else if (/http:\/\/localhost:\d+\s/.test(output)) resolve(null);
      else return;
      clearTimeout(timer);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', reject);
    child.on('close', () => reject(new Error(`A TV não respondeu.\n${output.trim()}`)));
  });
}

/** The address of the page, given by the tool of LG. Opens the app if it is closed. */
async function findPage() {
  if (given) return given;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const found = await askForPage();
    if (found) return found;
    inspector.kill();
    await pause(2000);
  }
  throw new Error('O app não apareceu no inspetor da TV. Abra-o na TV e tente de novo.');
}

/** Pictures and workers are not in the count of the page, but are in its process. */
function watchProcess() {
  if (given) return;
  monitor = spawn(process.execPath, [
    tool('ares-device'),
    ...['--device', device, '--resource-monitor', '--id-filter', APP],
    ...['--time-interval', String(EVERY_MS / 1000)],
  ]);
  createInterface({ input: monitor.stdout }).on('line', (line) => {
    if (line.includes(`<${APP}> is not running`)) finish('O app fechou na TV.');
    const size = processMemory(line, APP);
    if (size === null) return;
    latest = { size, at: Date.now() };
    seen.processes.push(size);
  });
  // Without it, the rest is still measured.
  monitor.on('error', () => undefined);
}

const clock = (at) => new Date(at).toLocaleTimeString('pt-BR');
const started = Date.now();
const seen = {
  steps: [],
  slow: [],
  busyKeys: [],
  processes: [],
  keys: [],
  channel: [],
  title: [],
  preview: [],
  heaps: [],
  nodes: [],
};
const count = { updating: 0, returns: 0, failures: 0, worst: 0, playing: 0, times: 0 };
let latest = { size: null, at: 0 };
let opening = null;
let answeredAt = started;
let isOver = false;

function finish(reason) {
  if (isOver) return;
  isOver = true;
  if (count.times === 0) {
    console.error(`${reason} Nada foi medido.`);
    process.exit(1);
  }
  const within = (times, goal) => {
    if (times.length === 0) return '';
    const good = times.filter((time) => time <= goal).length;
    return `; ${Math.round((good * 100) / times.length)}% dentro da meta de ${goal} ms`;
  };
  const minutes = Math.round((answeredAt - started) / 60_000);
  const lines = [
    `${reason} Última leitura às ${clock(answeredAt)}, depois de ${minutes} min.`,
    `Com vídeo em ${count.playing} de ${count.times} leituras.`,
    opening === null
      ? 'Abertura: não deu para medir.'
      : `Abertura: ${opening} ms${within([opening], GOALS.opening)}. Não conta o que a TV leva antes de abrir a página.`,
    `Resposta às teclas: ${summary(seen.keys)}${within(seen.keys, GOALS.key)}`,
    `  Enquanto a lista ou a programação atualizava (${count.updating} leituras): ${summary(seen.busyKeys)}${within(seen.busyKeys, GOALS.key)}`,
    ...slowKeys(seen.slow),
    `Troca de canal em tela cheia, da tecla à imagem: ${summary(seen.channel)}${within(seen.channel, GOALS.picture)}`,
    ...['o app pedir o canal', 'a TV abrir o vídeo', 'a imagem andar'].map(
      (name, at) => `  Até ${name}: ${summary(seen.steps.map((times) => times[at]))}`,
    ),
    `Prévia de canal: ${summary(seen.preview)}`,
    `Abrir filme ou episódio: ${summary(seen.title)}`,
    `Voltas da imagem sem tecla: ${count.returns}. Erros de vídeo: ${count.failures}. Maior pausa da tela: ${count.worst} ms`,
    `Memória da página, em MB: ${trend(seen.heaps, 1)}`,
    `Elementos da página: ${trend(seen.nodes, 1)}`,
    seen.processes.length === 0
      ? 'Processo da página: a TV não informou.'
      : `Processo da página, com as imagens, em MB: ${trend(seen.processes, WARM_UP)}`,
  ];
  console.log(`\n${lines.join('\n')}`);
  process.exit(0);
}

/** The tunnel to the TV does not tell when the other side is gone. */
function inTime(work) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('sem resposta')), PATIENCE_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// However it ends, the way to the TV must not stay open.
process.on('exit', () => {
  inspector?.kill();
  monitor?.kill();
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => finish('Medição encerrada.'));
}

async function measure(tab, file) {
  const taken = await tab.evaluate(`window.sintoniaProbe ? sintoniaProbe() : null`);
  if (!taken) {
    // The page opened again, and lost what was put in it.
    await tab.evaluate(PROBE);
    return;
  }
  opening ??= await tab.evaluate(OPENING);
  // Freeing the memory stops the page for a moment, so not while it opens.
  const collect = count.times % COLLECT_EVERY === COLLECT_EVERY - 1;
  const size = await sizeOf(tab, collect);
  if (collect) {
    seen.heaps.push(size.heap);
    seen.nodes.push(size.nodes);
  }
  const { pictures } = taken;
  count.times += 1;
  count.returns += pictures.returns;
  count.failures += taken.failures;
  count.worst = Math.max(count.worst, taken.long.worst);
  if (taken.isPlaying) count.playing += 1;
  seen.keys.push(...taken.keys);
  seen.busyKeys.push(...taken.busyKeys);
  if (taken.updating) count.updating += 1;
  seen.steps.push(...taken.steps);
  seen.slow.push(...taken.slow);
  for (const kind of ['channel', 'title', 'preview']) seen[kind].push(...pictures[kind]);
  answeredAt = Date.now();
  const whole = answeredAt - latest.at < 2.5 * EVERY_MS ? latest.size : null;
  appendFileSync(
    file,
    `${JSON.stringify({ at: answeredAt, ...taken, ...size, process: whole })}\n`,
  );
  const state = taken.isHidden ? 'fora da tela' : taken.isPlaying ? 'com vídeo' : 'sem vídeo';
  console.log(
    `${clock(answeredAt)}  ${size.heap} MB na página, ${whole ?? '?'} MB no processo, ${taken.keys.length + taken.busyKeys.length} teclas, ${state}${taken.updating ? ', atualizando a lista' : ''}`,
  );
}

try {
  console.log('Conectando à TV...');
  // Nothing that keeps the messages of the page: in hours, it would grow by itself.
  const tab = await inTime(connect(await findPage(), []));
  void tab.closed.then(() => finish('O app fechou, ou a conexão caiu.'));
  tab.on('Inspector.detached', () => finish('O app fechou na TV.'));
  tab.on('Inspector.targetCrashed', () => finish('O app quebrou na TV.'));
  await inTime(tab.send('Performance.enable'));
  // The page may still be opening.
  const install = () => inTime(tab.evaluate(PROBE)).catch(() => false);
  if (!(await poll(install, Boolean, 50))) {
    throw new Error('A sonda não funcionou neste navegador.');
  }
  // What happened before this measure does not count.
  await inTime(tab.evaluate('sintoniaProbe()'));
  const folder = path.join(root, 'build/tv');
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${new Date(started).toISOString().replace(/[:.]/g, '-')}.jsonl`);
  console.log('Medindo. Use a TV normalmente e aperte Ctrl+C aqui para terminar.');
  watchProcess();
  let missed = 0;
  while (!isOver) {
    try {
      await inTime(measure(tab, file));
      missed = 0;
    } catch (error) {
      missed += 1;
      console.log(`${clock(Date.now())}  leitura perdida: ${error.message}`);
      if (missed === 3) finish('A TV parou de responder.');
    }
    await pause(EVERY_MS);
  }
} catch (error) {
  if (!isOver) {
    console.error(error.message);
    process.exit(1);
  }
}
