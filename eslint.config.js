import js from '@eslint/js';
import compat from 'eslint-plugin-compat';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const HARDCODED_TEXT = 'Texto visível deve vir de app/src/i18n.';
const TEXT_ATTRIBUTE = 'JSXAttribute[name.name=/^(aria-label|title|alt|placeholder)$/]';
const CHILD = ':matches(JSXElement, JSXFragment) > JSXExpressionContainer';

const hardcodedText = [
  'JSXText[value=/\\p{L}/u]',
  `${CHILD} > Literal[value=/\\p{L}/u]`,
  `${CHILD} > TemplateLiteral`,
  `${CHILD} > :matches(ConditionalExpression, LogicalExpression) > Literal[value=/\\p{L}/u]`,
  `${TEXT_ATTRIBUTE} > Literal[value=/\\p{L}/u]`,
  `${TEXT_ATTRIBUTE} > JSXExpressionContainer > :matches(Literal, TemplateLiteral)`,
].map((selector) => ({ selector, message: HARDCODED_TEXT }));

/** Missing in Chromium 68, not supplied by core-js and not caught by eslint-plugin-compat. */
const unsupported = [
  {
    selector: 'ImportExpression',
    message: 'import() não funciona em file://.',
  },
  {
    selector: 'Property[key.name=/^(dateStyle|timeStyle|notation)$/]',
    message: 'O Chromium 68 ignora esta opção sem erro. Use hour, minute, day e month.',
  },
  {
    selector: 'Property[key.name="style"][value.value="unit"]',
    message: 'O Chromium 68 não formata unidades.',
  },
  {
    selector:
      'MemberExpression[object.name="Intl"][property.name=/^(RelativeTimeFormat|ListFormat|DisplayNames|Segmenter)$/]',
    message: 'Não existe no Chromium 68.',
  },
  {
    selector: 'Identifier[name=/^(WeakRef|FinalizationRegistry)$/]',
    message: 'Não existe no Chromium 68, e o core-js não fornece.',
  },
  {
    selector: 'MemberExpression[object.name="AbortSignal"][property.name=/^(timeout|any)$/]',
    message: 'Não existe no Chromium 68. Use AbortController com setTimeout.',
  },
  {
    selector: 'MemberExpression[object.name="URL"][property.name=/^(canParse|parse)$/]',
    message: 'Não existe no Chromium 68. Use new URL() com try/catch.',
  },
  {
    selector: 'MemberExpression[property.name=/^(replaceChildren|toggleAttribute|databases)$/]',
    message: 'Não existe no Chromium 68.',
  },
  {
    selector:
      'JSXAttribute[name.name="style"] Property[key.name=/^(gap|rowGap|columnGap|inset\\w*|aspectRatio|backdropFilter)$/]',
    message: 'CSS não suportado no Chromium 68. Use uma classe.',
  },
];

export default tseslint.config(
  { ignores: ['**/dist/', '**/node_modules/', 'coverage/', 'build/', '.cache/'] },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.strict],
  },
  {
    files: ['{app,poc}/src/**/*.{ts,tsx}'],
    extends: [compat.configs['flat/recommended'], reactHooks.configs.flat.recommended],
    settings: {
      // JavaScript built-ins that core-js supplies in the build.
      polyfills: [
        'AggregateError',
        'Array.at',
        'Array.findLast',
        'Array.findLastIndex',
        'Array.flat',
        'Array.flatMap',
        'Object.fromEntries',
        'Object.hasOwn',
        'Promise.allSettled',
        'Promise.any',
        'String.at',
        'String.matchAll',
        'String.replaceAll',
        'globalThis',
        'queueMicrotask',
        'structuredClone',
      ],
    },
    rules: {
      'no-restricted-syntax': ['error', ...hardcodedText, ...unsupported],
    },
  },
  {
    // An address of a list carries its password.
    files: ['app/src/**/*.{ts,tsx}', 'service/src/**/*.js'],
    rules: { 'no-console': 'error' },
  },
  {
    // Loaded by the tools of LG, which are CommonJS.
    files: ['scripts/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
  {
    // Pure rules: they must run in the worker and in tests without a browser.
    files: ['app/src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['react*', '../data/*', '../platform/*', '../ui/*', '../workers/*'] },
      ],
    },
  },
  {
    // Internal tool in Portuguese only, thrown away after Phase 1.
    files: ['poc/src/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', ...unsupported] },
  },
  {
    // Node 8.12, as on webOS TV 5.x.
    files: ['service/**/*.js'],
    languageOptions: {
      ecmaVersion: 2018,
      sourceType: 'commonjs',
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        __dirname: 'readonly',
      },
    },
    // Node 8 has no catch without a variable.
    rules: { 'no-unused-vars': ['error', { caughtErrors: 'none' }] },
  },
  {
    files: ['poc/public/*.js'],
    languageOptions: { sourceType: 'script', globals: { self: 'readonly' } },
  },
  {
    files: ['{scripts,mock}/**/*.mjs', '*.js', '*.ts'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        fetch: 'readonly',
        AbortController: 'readonly',
        WebSocket: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        Buffer: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
  },
  {
    // readScreen() runs inside the page.
    files: ['scripts/smoke-chromium68.mjs'],
    languageOptions: {
      globals: {
        document: 'readonly',
        navigator: 'readonly',
        getComputedStyle: 'readonly',
        innerWidth: 'readonly',
        innerHeight: 'readonly',
      },
    },
  },
);
