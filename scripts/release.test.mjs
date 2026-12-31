import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { filesWith, manifestOf } from './release.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const info = read('app/public/appinfo.json');

let folder;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'sintonia-release-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

it('descreve o pacote para o Homebrew Channel', () => {
  const manifest = manifestOf(info, Buffer.from('abc'));
  expect(manifest).toMatchObject({
    id: 'com.sintonia.tv',
    version: info.version,
    type: 'web',
    rootRequired: false,
    ipkSize: 3,
    ipkHash: { sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' },
  });
  expect(manifest.ipkUrl).toMatch(
    new RegExp(`/releases/download/v${info.version}/${info.id}_${info.version}_all\\.ipk$`),
  );
});

it('mantém o repositório do Homebrew de acordo com o app', () => {
  const { packages } = read('homebrew/apps.json');
  const manifest = manifestOf(info, Buffer.from(''));
  expect(packages).toHaveLength(1);
  expect(packages[0]).toMatchObject({
    id: info.id,
    title: info.title,
    iconUri: manifest.iconUri,
    // Of the newest release, so that this file does not change with each one.
    manifestUrl: `${manifest.sourceUrl}/releases/latest/download/${info.id}.manifest.json`,
  });
});

it('acha uma chave em qualquer arquivo do pacote', () => {
  mkdirSync(path.join(folder, 'service'));
  writeFileSync(path.join(folder, 'app.js'), 'nada aqui');
  writeFileSync(path.join(folder, 'service/main.js'), 'const a="segredo-1";');
  expect(filesWith(folder, ['segredo-1'])).toEqual([path.join(folder, 'service/main.js')]);
  expect(filesWith(folder, ['segredo-2'])).toEqual([]);
  expect(filesWith(folder, [])).toEqual([]);
});
