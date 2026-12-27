import react from '@vitejs/plugin-react';
import compat from 'core-js-compat';
import { defineConfig, type Plugin } from 'vite';

const TARGET = 'chrome68';
const POLYFILLS_ID = 'virtual:polyfills';

/** Imports only the core-js modules that Chromium 68 lacks. */
function polyfills(): Plugin {
  const resolvedId = `\0${POLYFILLS_ID}`;
  return {
    name: 'sintonia:polyfills',
    resolveId: (id) => (id === POLYFILLS_ID ? resolvedId : null),
    load(id) {
      if (id !== resolvedId) return null;
      const { list } = compat({
        targets: 'chrome 68',
        modules: [/^es\./, 'web.queue-microtask', 'web.structured-clone'],
      });
      return list.map((name) => `import 'core-js/modules/${name}.js';`).join('\n');
    },
  };
}

/** Packaged apps open over file://, where Chromium blocks ES modules. */
function classicScript(): Plugin {
  return {
    name: 'sintonia:classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: (html) =>
      html
        .replace(/<script type="module" crossorigin/g, '<script defer')
        .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"'),
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), polyfills(), classicScript()],
  build: {
    target: TARGET,
    cssTarget: TARGET,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: { format: 'iife', entryFileNames: 'app.js', assetFileNames: '[name][extname]' },
    },
  },
});
