import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'build');

/**
 * Copies the TV service with its only dependency, its final name and the page
 * that the phone or computer opens, which `npm run build` makes.
 */
export function stageService(id, diagnostic = false, folder = path.join(output, 'service')) {
  const library = path.join(folder, 'node_modules/tweetnacl');
  rmSync(folder, { recursive: true, force: true });
  cpSync(path.join(root, 'service/src'), folder, { recursive: true });
  cpSync(path.join(output, 'page'), path.join(folder, 'page'), { recursive: true });
  mkdirSync(library, { recursive: true });
  for (const file of ['package.json', 'nacl-fast.js', 'nacl-fast.min.js', 'LICENSE']) {
    cpSync(path.join(root, 'node_modules/tweetnacl', file), path.join(library, file));
  }
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const write = (file, content) =>
    writeFileSync(path.join(folder, file), JSON.stringify(content, null, 2));
  write('package.json', { name: id, version, main: 'main.js', diagnostic });
  write('services.json', { id, description: 'Sintonia', services: [{ name: id }] });
  return folder;
}

/** `diagnostic` adds the methods that only the test app uses. */
export function packageIpk({ dist, serviceId, diagnostic = false, folder = output }) {
  mkdirSync(folder, { recursive: true });
  const service = path.join(folder, 'service');
  const folders = [dist, ...(serviceId ? [stageService(serviceId, diagnostic, service)] : [])];
  // The bundle is already minified for Chromium 68. A second pass by the CLI
  // could change its syntax, so it stays off.
  execFileSync(
    path.join(root, 'node_modules/.bin/ares-package'),
    ['--no-minify', ...folders, '--outdir', folder],
    // The CLI records USER as the owner of every file in the public package.
    { stdio: 'inherit', cwd: root, env: { ...process.env, USER: 'sintonia' } },
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = path.join(root, 'app/dist');
  const { id } = JSON.parse(readFileSync(path.join(dist, 'appinfo.json'), 'utf8'));
  // The name that app/src/main.tsx calls. It must begin with the one of the app.
  packageIpk({ dist, serviceId: `${id}.service` });
}
