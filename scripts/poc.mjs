import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { createMockServer } from '../mock/server.mjs';
import { makeMedia, mediaDir } from './make-media.mjs';
import { checkDist } from './check-bundle.mjs';
import { packageIpk } from './package-ipk.mjs';
import {
  lanAddress,
  mergeReport,
  PORT,
  printable,
  readToken,
  reportsDir,
} from './poc-settings.mjs';

const root = path.resolve(import.meta.dirname, '..');
const reportFile = path.join(reportsDir, 'report.json');
const requestLog = path.join(reportsDir, 'requests.log');

function saveReport(report) {
  const previous = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : null;
  writeFileSync(reportFile, JSON.stringify(mergeReport(previous, report), null, 2));
  const { results } = report;
  const last = results[results.length - 1];
  if (last) console.log(printable(`${results.length} resultado(s). ${last.status}: ${last.label}`));
}

/** What the TV really asked for: helps to explain a video that failed. */
function logRequest({ method, url, headers }) {
  const address = url.replace(/token=[^&]*/, 'token=...');
  const parts = [method, address, headers.range ?? '-', headers['user-agent'] ?? '-'];
  appendFileSync(requestLog, `${new Date().toISOString()} ${printable(parts.join(' '))}\n`);
}

const address = lanAddress();
const token = readToken();
process.env.POC_SERVER = `http://${address}:${PORT}`;
process.env.POC_TOKEN = token;

console.log('Gerando os vídeos de teste (só na primeira vez)...');
await makeMedia();
await build({ root: path.join(root, 'poc'), logLevel: 'warn' });
// The page that the service opens on the phone is the one of the app.
await build({ configFile: path.join(root, 'app/vite.page.config.ts'), logLevel: 'warn' });
const dist = path.join(root, 'poc/dist');
if (!(await checkDist(dist, { worker: true }))) process.exit(1);
packageIpk({ dist, serviceId: 'com.sintonia.poc.service', diagnostic: true });

if (!process.argv.includes('--build-only')) {
  const server = createMockServer({
    mediaDir,
    token,
    onReport: saveReport,
    onRequest: logRequest,
  });
  server.listen(PORT, address, () => {
    console.log(`\nServidor de testes em ${process.env.POC_SERVER}. Ctrl+C encerra.`);
    console.log('Resultados: build/poc/report.json');
  });
}
