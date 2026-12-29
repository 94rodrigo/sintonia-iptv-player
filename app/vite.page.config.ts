import path from 'node:path';
import { defineConfig, mergeConfig } from 'vite';
import { webosConfig } from '../scripts/vite-webos.ts';

/**
 * The page that the service of the TV serves to the phone or computer. The TV
 * is not the one that opens it, but old computers do not go past this either.
 */
export default defineConfig(
  mergeConfig(webosConfig(), {
    root: path.join(import.meta.dirname, 'src/page'),
    build: {
      outDir: path.join(import.meta.dirname, '../build/page'),
      emptyOutDir: true,
      target: ['chrome68', 'firefox68', 'safari12'],
      cssTarget: ['chrome68', 'firefox68', 'safari12'],
    },
  }),
);
