import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Same Node version as webOS TV 5.x and 6.x services. Kept out of
// node_modules because its "node" command would replace the current one.
const ADDRESS = 'https://registry.npmjs.org/node-linux-x64/-/node-linux-x64-8.12.0.tgz';
const SHA256 = '3bad57dc71b39f7f388bc2564abda0739e2179d0602b3898d5776e9712c22dbf';

const folder = path.resolve(import.meta.dirname, '../.cache/node8');
const file = path.join(folder, 'node.tgz');

if (process.platform !== 'linux' || process.arch !== 'x64') {
  console.error('Download automático só para Linux x64.');
  process.exit(1);
}

mkdirSync(folder, { recursive: true });
if (!existsSync(file)) {
  const response = await fetch(ADDRESS);
  if (!response.ok) throw new Error(`Download falhou: HTTP ${response.status}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}
const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
if (hash !== SHA256) {
  console.error(`Arquivo diferente do esperado. Apague ${file} e tente de novo.`);
  process.exit(1);
}
execFileSync('tar', ['xzf', file, '-C', folder, 'package/bin/node']);
console.log('Node 8.12 pronto.');
