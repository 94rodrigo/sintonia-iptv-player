import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { checkCss, checkHtml, checkScript, hasWorker } from './check-bundle.mjs';
import { findSecrets } from './check-secrets.mjs';

const root = path.resolve(import.meta.dirname, '..');

describe('bundle syntax', () => {
  it.each([
    'const a = b?.c;',
    'const a = b ?? c;',
    'class A { x = 1; }',
    'a ||= b;',
    'import("./x.js");',
    'const a = 1n;',
    'const a = 1_000;',
    'class A { #x() {} }',
    'class A { static {} }',
    'const a = /b/v;',
    'export const a = 1;',
    'await a;',
    'const a = ;',
  ])('rejects %s', (code) => {
    expect(checkScript(code)).toHaveLength(1);
  });

  it('also reads the worker that travels as text', () => {
    const bundle = (code) => `const a = ${JSON.stringify(`${code}/*${'x'.repeat(3000)}*/`)};`;
    expect(checkScript(bundle('self.onmessage = () => a?.b;'))).toHaveLength(1);
    expect(checkScript(bundle('self.onmessage = () => a.b;'))).toEqual([]);
    expect(hasWorker(bundle('self.onmessage = () => a.b;'))).toBe(true);
    expect(hasWorker('const a = 1;')).toBe(false);
  });

  it.each(['const a = { ...b };', 'async () => { for await (const x of y); };', 'try {} catch {}'])(
    'accepts %s',
    (code) => {
      expect(checkScript(code)).toEqual([]);
    },
  );

  it('accepts regular expressions that Chromium 68 supports', () => {
    expect(checkScript(String.raw`const a = /(?<=b)(?<year>\p{Nd})/su;`)).toEqual([]);
  });
});

describe('bundle HTML', () => {
  it('accepts a classic relative script', () => {
    expect(checkHtml('<script defer src="./app.js"></script>')).toEqual([]);
  });

  it.each([
    '<script type="module" src="./app.js"></script>',
    "<script type='module' src='./app.js'></script>",
    '<script type=module src=./app.js></script>',
    '<script crossorigin src="./app.js"></script>',
    '<script src="/app.js"></script>',
    '<script src="https://example.com/app.js"></script>',
    '<script src="//example.com/app.js"></script>',
    '<script src="./app.js"></script><link rel="stylesheet" href="/style.css">',
    '',
    '<p>empty</p>',
  ])('rejects %s', (html) => {
    expect(checkHtml(html)).not.toEqual([]);
  });
});

describe('CSS', () => {
  it.each([
    '.a { display: flex; gap: 8px; }',
    '.a { gap: 8px; }',
    '.a { display: flex; row-gap: 8px; }',
    '.a { display: inline-flex; column-gap: 8px; }',
    '.a { display: grid; } .a .b { gap: 8px; }',
    '@media (min-width: 1px) { .a { display: flex; gap: 8px; } }',
    '.a { inset: 0; }',
    '.a { inset-inline-start: 0; }',
    '.a { aspect-ratio: 16 / 9; }',
    '.a { width: clamp(1px, 2px, 3px); }',
    '.a { width: min(1px, 2px); }',
    '.a { width: calc(1px + max(1px, 2px)); }',
    '.a { --w: min(1px, 2px); }',
    '.a:focus-visible { color: red; }',
    '.a:is(.b) { color: red; }',
    '.a:where(.b) { color: red; }',
    '.a:has(.b) { color: red; }',
    '@layer x { .a { color: red; } }',
    '.a { height: 100dvh; }',
    '.a {',
    '.a { backdrop-filter: blur(1px); }',
    '.a { .b { color: red; } }',
    '@media (width >= 100px) { .a { color: red; } }',
  ])('rejects %s', async (css) => {
    expect(await checkCss(css)).not.toEqual([]);
  });

  it.each([
    '.a { display: grid; gap: 8px; }',
    '.a { gap: 8px; display: inline-grid; }',
    '.a { display: grid; grid-template-columns: minmax(1px, 1fr); }',
    '.a:focus { transform: scale(1.05); }',
    '@media (min-width: 100px) { .a { color: red; } }',
  ])('accepts %s', async (css) => {
    expect(await checkCss(css)).toEqual([]);
  });
});

describe('source lint', () => {
  const eslint = new ESLint({ cwd: root });
  const lint = async (code) => {
    const [result] = await eslint.lintText(code, {
      filePath: path.join(root, 'app/src/ui/App.tsx'),
    });
    return result.messages.map(({ ruleId }) => ruleId);
  };

  it('rejects a web API that Chromium 68 lacks', async () => {
    expect(await lint('export const x = new DecompressionStream("gzip");')).toContain(
      'compat/compat',
    );
  });

  it.each([
    'export const X = () => <p>Hello</p>;',
    'export const X = () => <button aria-label="Close" />;',
    'export const x = () => import("./other");',
  ])('rejects %s', async (code) => {
    expect(await lint(code)).toContain('no-restricted-syntax');
  });

  it('rejects any', async () => {
    expect(await lint('export const x: any = 1;')).toContain('@typescript-eslint/no-explicit-any');
  });

  it('accepts translated text', async () => {
    expect(await lint('export const X = ({ t }) => <p>{t("app.name")}</p>;')).toEqual([]);
  });
});

describe('secrets', () => {
  // Built at run time so this file does not trip the check itself.
  const url = (host, query) => ['http', `://${host}`, query].join('');

  it.each([
    [url('panel.provider.tv:8080/get.php', '?username=a&password=b')],
    [url('user:pass@provider.tv/list.m3u', '')],
    [['VITE_OPENSUBTITLES_API_', 'KEY=abcdef123456'].join('')],
    [['-----BEGIN RSA PRIVATE ', 'KEY-----'].join('')],
    [['-----BEGIN PRIVATE ', 'KEY-----'].join('')],
    [['-----BEGIN OPENSSH PRIVATE ', 'KEY-----'].join('')],
    [url('user:pass@provider.tv/list.m3u', '').toUpperCase()],
    // Hosts that only look like the reserved ones.
    [url('user:pass@example.com.provider.tv/', '')],
    [url('user:pass@notexample.com/', '')],
    [url('user:pass@localhost.provider.tv/', '')],
  ])('finds a secret and never repeats it', (line) => {
    const found = findSecrets(`ok\n${line}`);
    expect(found).not.toEqual([]);
    for (const problem of found) {
      // Only the line and the rule: nothing that could carry the value.
      expect(Object.keys(problem).sort()).toEqual(['line', 'rule']);
      expect(problem.line).toBe(2);
      expect(problem.rule).not.toMatch(/provider|pass@|abcdef/i);
    }
  });

  it('finds the secrets of every line, also with Windows line endings', () => {
    const secret = url('user:pass@provider.tv/', '');
    const found = findSecrets(`ok\r\n${secret}\r\nok\r\n${secret}\r\n`);
    expect(found.map(({ line }) => line)).toEqual([2, 4]);
  });

  it.each([
    url('example.com/get.php', '?username=demo&password=demo'),
    url('localhost:8080/get.php', '?username=demo&password=demo'),
    url('user:pass@iptv.example.com/list.m3u', ''),
    url('user:pass@panel.test/list.m3u', ''),
    'VITE_OPENSUBTITLES_API_KEY=',
    '',
  ])('accepts test data: %s', (line) => {
    expect(findSecrets(line)).toEqual([]);
  });
});

it('keeps the version equal in every manifest', () => {
  const version = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8')).version;
  expect(version('app/package.json')).toBe(version('package.json'));
  expect(version('app/public/appinfo.json')).toBe(version('package.json'));
  expect(version('service/package.json')).toBe(version('package.json'));
  const { packages } = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  for (const name of ['', 'app', 'service']) {
    expect(packages[name].version).toBe(version('package.json'));
  }
});

it('has a version that the TV accepts: three numbers, and nothing else', () => {
  const { version } = JSON.parse(readFileSync(path.join(root, 'app/public/appinfo.json'), 'utf8'));
  expect(version).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
});

describe('TV manifest', () => {
  const appinfo = JSON.parse(readFileSync(path.join(root, 'app/public/appinfo.json'), 'utf8'));

  it('delivers the Back key to the app and opens the packaged page', () => {
    expect(appinfo).toMatchObject({
      type: 'web',
      main: 'index.html',
      resolution: '1920x1080',
      disableBackHistoryAPI: true,
    });
  });

  it.each([
    ['icon', 80],
    ['largeIcon', 130],
  ])('has a square PNG %s of %i px', (field, size) => {
    const png = readFileSync(path.join(root, 'app/public', appinfo[field]));
    expect(png.toString('latin1', 1, 4)).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  });
});
