import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { freemem } from 'node:os';

/** Memory that programs can still take, in MB. On Linux, freemem() leaves out the cache. */
function availableMemory() {
  const file = '/proc/meminfo';
  const line = existsSync(file) && /MemAvailable:\s+(\d+)/.exec(readFileSync(file, 'utf8'));
  return line ? Number(line[1]) / 1024 : freemem() / 1024 ** 2;
}

// Everything at once has already used up the memory of a computer with 7 GB,
// and the system then closed other programs.
const isLow = availableMemory() < 4000;
const MAX_PARALLEL = isLow ? 1 : 3;
if (isLow) process.env.VITEST_MAX_WORKERS ??= '2';
const npm = (script) => ({ name: script, command: 'npm', args: ['run', '--silent', script] });

const STAGES = [
  ['typecheck', 'lint', 'lint:css', 'format:check', 'test', 'test:service', 'check:secrets'].map(
    npm,
  ),
  [npm('build')],
  [
    npm('check:bundle'),
    npm('smoke'),
    { name: 'ipk', command: process.execPath, args: ['scripts/package-ipk.mjs'] },
  ],
];

function run({ name, command, args }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = '';
    const child = spawn(command, args);
    const collect = (chunk) => (output += chunk);
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const finish = (ok) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${ok ? 'ok   ' : 'FALHA'} ${name} (${seconds}s)`);
      if (!ok || name === 'test') console.log(output.trimEnd());
      resolve(ok);
    };
    child.on('error', (error) => {
      output += error.message;
      finish(false);
    });
    child.on('close', (code) => finish(code === 0));
  });
}

async function runStage(tasks) {
  const queue = [...tasks];
  const results = [];
  const worker = async () => {
    for (let task = queue.shift(); task; task = queue.shift()) results.push(await run(task));
  };
  await Promise.all(Array.from({ length: MAX_PARALLEL }, worker));
  return results.every(Boolean);
}

for (const stage of STAGES) {
  if (!(await runStage(stage))) {
    console.error('Verificação interrompida.');
    process.exit(1);
  }
}
console.log('Tudo certo.');
