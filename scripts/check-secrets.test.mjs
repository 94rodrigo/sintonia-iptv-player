import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findSecrets, valuesOf } from './check-secrets.mjs';

const root = path.resolve(import.meta.dirname, '..');

// "~" breaks the samples up so this file does not trip the check itself.
const sample = (text) => text.replaceAll('~', '');

describe('credentials that must be found', () => {
  it.each([
    'http:/~/panel.tv/live/ana/s3nha/1.ts',
    'http:/~/panel.tv:8080/movie/ana/s3nha/22.mkv',
    'http:/~/panel.tv:8080/ana/s3nha/333',
    'http:/~/panel.tv/ana/s3nha/333?x=1',
    'http:/~/panel.tv/ana/s3nha/333.flv',
    'http:/~/panel.tv/list?p~wd=abc',
    'const API_~KEY: string = "abc123def456";',
    'API_~KEY=abcdefghijkl',
    'http:/~/panel.tv/list?PASS~WORD=abc',
    'http:/~/panel.tv/list?to~ken=abc',
    'http:/~/panel.tv/get.p~hp?username=a&amp;password=b',
    'http%3A%2F%2Fpanel.tv%2Fget.p~hp%3Fusername%3Da%26pass~word%3Db',
    'panel.tv:8080/get.p~hp?username=a&password=b',
    'rtmp:/~/ana:s3nha@panel.tv/app',
    'http:/~/panel.tv/minha-lista.m3u',
    'const api~Key = "abc123def456";',
    '"Api-~Key": "abc123def456"',
    "pass~word: 'hunter22'",
    'PASS~WORD=hunter22',
    'pass~phrase: "A1B2C3"',
    'Authorization: Bea~rer abcdefghijklmnopqrstuvwxyz',
    'gh~p_abcdefghijklmnopqrstuvwxyz0123456789',
  ])('%s', (text) => {
    const found = findSecrets(`ok\n${sample(text)}`);
    expect(found).not.toEqual([]);
    expect(found.every(({ line }) => line === 2)).toBe(true);
    expect(JSON.stringify(found)).not.toMatch(/s3nha|hunter|abc/);
  });
});

describe('ordinary text that must pass', () => {
  it.each([
    'http://localhost:8080/live/demo/demo/1.ts',
    'http://panel.example/get.php?username=demo&password=demo',
    'https://forum.webostv.developer.lge.com/t/open-http-server/9585',
    'https://github.com/owner/repo/issues/230',
    'https://www.npmjs.com/a/b/123',
    '"password": "Password"',
    'const token = readToken();',
    'type Props = { password: string };',
    'URL `get.php` é detectada',
    'https://example.com/%E0%A4%A',
  ])('%s', (text) => {
    expect(findSecrets(text)).toEqual([]);
  });
});

it.each(['lista.m3u', 'x.har', 'id_rsa', 'webos_rsa', 'app/.env.local', 'app/env.local', 'a.ipk'])(
  'git ignores %s',
  (file) => {
    expect(() => execFileSync('git', ['check-ignore', '-q', file], { cwd: root })).not.toThrow();
  },
);

it('finds the real key of this computer wherever it is, without telling it', () => {
  const known = valuesOf('# note\nVITE_KEY=Qw3rty~Uiop\nEMPTY=\nSHORT=abc\n');
  expect(known).toEqual(['Qw3rty~Uiop']);
  expect(findSecrets('a\nask("Qw3rty~Uiop")', known)).toEqual([
    { line: 2, rule: 'chave de app/.env.local' },
  ]);
  expect(findSecrets('a', known)).toEqual([]);
});
