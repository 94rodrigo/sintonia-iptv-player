import path from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkCss, checkHtml } from './check-bundle.mjs';

// Gaps found by the Phase 0 reviews. Each one fails or is ignored in Chromium 68.
const root = path.resolve(import.meta.dirname, '..');
const eslint = new ESLint({ cwd: root });

async function lint(code) {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, 'app/src/ui/App.tsx') });
  return result.messages.map(({ ruleId }) => ruleId);
}

// Loading ESLint with its types takes seconds, more so beside other checks.
beforeAll(() => lint(''), 30_000);

describe('source lint rejects', () => {
  it.each([
    'export const x = AbortSignal.timeout(1);',
    'export const x = URL.canParse("a");',
    'document.body.replaceChildren();',
    'export const x = indexedDB.databases();',
    'export const x = new Intl.DateTimeFormat("en", { timeStyle: "short" });',
    'export const x = new Intl.NumberFormat("en", { notation: "compact" });',
    'export const x = new Intl.NumberFormat("en", { style: "unit", unit: "byte" });',
    'export const x = new Intl.RelativeTimeFormat("en");',
    'export const x = new WeakRef({});',
    "export const X = () => <p>{'Hello'}</p>;",
    'export const X = () => <p>{`Hello`}</p>;',
    "export const X = ({ a }) => <p>{a ? 'Yes' : 'No'}</p>;",
    "export const X = () => <button aria-label={'Close'} />;",
    'export const X = () => <p>Привет</p>;',
    "export const X = () => <p style={{ display: 'flex', gap: 8 }} />;",
    'export const X = () => <p style={{ inset: 0 }} />;',
  ])('%s', async (code) => {
    expect(await lint(code)).toContain('no-restricted-syntax');
  });
});

describe('source lint accepts', () => {
  it.each([
    'export const x = [1].at(-1);',
    'export const x = [1].findLast(Boolean);',
    'export const x = "a".replaceAll("a", "b");',
    'export const x = Object.hasOwn({}, "a");',
    'export const x = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" });',
    "export const X = ({ a }) => <p className={a ? 'on' : 'off'} style={{ top: 8 }} />;",
  ])('%s', async (code) => {
    expect(await lint(code)).toEqual([]);
  });
});

describe('CSS', () => {
  it.each([
    '.a { display: grid; display: flex; gap: 8px; }',
    '.a { display: flex; grid-gap: 8px; }',
    '.a { display: flex; GAP: 8px; }',
    '.a:not(.b, .c) { color: red; }',
    '.a { margin-inline-start: 8px; }',
    '.a { overflow: clip; }',
    '.a { overflow-wrap: anywhere; }',
    '.a { scroll-snap-type: x mandatory; }',
    '.a { height: 100dvb; }',
    '.a { height: 1dvmin; }',
    '.a { color: light-dark(red, blue); }',
    '.a { -webkit-backdrop-filter: blur(1px); }',
  ])('rejects %s', async (css) => {
    expect(await checkCss(css)).not.toEqual([]);
  });

  it.each(['.a { columns: 2; column-gap: 8px; }', '.a { overflow: hidden; }'])(
    'accepts %s',
    async (css) => {
      expect(await checkCss(css)).toEqual([]);
    },
  );
});

describe('HTML rejects', () => {
  const script = '<script defer src="./app.js"></script>';

  it.each([
    '<script type = "module" src="./app.js"></script>',
    `${script}<script>a?.b</script>`,
    `${script}<style>.a { gap: 8px; }</style>`,
    `<!-- ${script} -->`,
    '<script data-src="./app.js"></script>',
  ])('%s', (html) => {
    expect(checkHtml(html)).not.toEqual([]);
  });
});
