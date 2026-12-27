import { defineConfig } from 'vite';
import { webosConfig } from '../scripts/vite-webos.ts';

export default defineConfig({
  ...webosConfig(),
  define: {
    // Address of the test server on the computer. Set by scripts/poc.mjs.
    __TEST_SERVER__: JSON.stringify(process.env.POC_SERVER ?? 'http://localhost:8090'),
    __TEST_TOKEN__: JSON.stringify(process.env.POC_TOKEN ?? ''),
  },
});
