import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Build that LG links for the webOS TV 5.x Web Inspector:
// https://webostv.developer.lge.com/develop/getting-started/app-debugging
const URL_LINUX =
  'https://commondatastorage.googleapis.com/chromium-browser-snapshots/Linux_x64/561747/chrome-linux.zip';
const SHA256 = '2a6fb4ea57215bcdfc3561d5f2e5e21cf566473b3c4e469b776e0048afdef271';

const folder = path.resolve(import.meta.dirname, '../.cache/chromium68');
const zip = path.join(folder, 'chrome-linux.zip');

if (process.platform !== 'linux' || process.arch !== 'x64') {
  console.error('Download automático só para Linux x64. Veja os links da LG neste script.');
  process.exit(1);
}

mkdirSync(folder, { recursive: true });
if (!existsSync(zip)) {
  console.log('Baixando o Chromium 68 (cerca de 100 MB)...');
  const response = await fetch(URL_LINUX);
  if (!response.ok) throw new Error(`Download falhou: HTTP ${response.status}`);
  writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
}
const hash = createHash('sha256').update(readFileSync(zip)).digest('hex');
if (hash !== SHA256) {
  console.error(`Arquivo diferente do esperado. Apague ${zip} e tente de novo.`);
  process.exit(1);
}
execFileSync('unzip', ['-q', '-o', zip, '-d', folder], { stdio: 'inherit' });
console.log('Chromium 68 pronto.');
