import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDist } from './check-bundle.mjs';
import { valuesOf } from './check-secrets.mjs';
import { packageIpk } from './package-ipk.mjs';

const root = path.resolve(import.meta.dirname, '..');
const REPOSITORY = 'https://github.com/94rodrigo/sintonia-iptv-player';

/**
 * What the Homebrew Channel and the Device Manager read before they install.
 * They refuse a package whose hash is another one.
 */
export function manifestOf({ id, version, type, title, appDescription }, ipk) {
  const name = `${id}_${version}_all.ipk`;
  return {
    id,
    version,
    type,
    title,
    appDescription,
    iconUri: `https://raw.githubusercontent.com/${new URL(REPOSITORY).pathname.slice(1)}/main/app/public/largeIcon.png`,
    sourceUrl: REPOSITORY,
    rootRequired: false,
    ipkUrl: `${REPOSITORY}/releases/download/v${version}/${name}`,
    ipkHash: { sha256: createHash('sha256').update(ipk).digest('hex') },
    ipkSize: ipk.length,
  };
}

/** The files of `folder` that carry one of the values, whatever their kind. */
export const filesWith = (folder, values) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => {
      const content = readFileSync(file);
      return values.some((value) => content.includes(value));
    });

/**
 * The package that anyone may download, in `build/release`. It has no key of
 * OpenSubtitles.com: whoever has the package could take it out.
 */
async function release() {
  const output = path.join(root, 'build/release');
  const dist = path.join(output, 'app');
  rmSync(output, { recursive: true, force: true });
  const vite = (...args) =>
    execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), ...args], {
      cwd: path.join(root, 'app'),
      // It is worth more than the one in app/.env.local.
      env: { ...process.env, VITE_OPENSUBTITLES_API_KEY: '' },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  vite('build', '--outDir', dist, '--emptyOutDir');
  vite('build', '-c', 'vite.page.config.ts');
  if (!(await checkDist(dist, { worker: true }))) throw new Error('O pacote não passou.');

  const info = JSON.parse(readFileSync(path.join(dist, 'appinfo.json'), 'utf8'));
  packageIpk({ dist, serviceId: `${info.id}.service`, folder: output });
  const local = path.join(root, 'app/.env.local');
  const secrets = existsSync(local) ? valuesOf(readFileSync(local, 'utf8')) : [];
  // The package is compressed, so what went into it is what is looked at.
  if (filesWith(output, secrets).length > 0) {
    rmSync(output, { recursive: true, force: true });
    throw new Error('Uma chave de app/.env.local entrou no pacote, que foi apagado.');
  }

  const ipk = readFileSync(path.join(output, `${info.id}_${info.version}_all.ipk`));
  const manifest = path.join(output, `${info.id}.manifest.json`);
  writeFileSync(manifest, `${JSON.stringify(manifestOf(info, ipk), null, 2)}\n`);
  console.log(`Pronto em build/release, sem chave (${secrets.length} valor(es) conferido(s)).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await release();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
