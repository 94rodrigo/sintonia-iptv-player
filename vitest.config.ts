import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'app',
          environment: 'jsdom',
          include: ['app/src/{i18n,page,platform,player,state,ui}/**/*.test.{ts,tsx}'],
          restoreMocks: true,
        },
      },
      {
        // No page here, just as in the worker.
        test: {
          name: 'data',
          environment: 'node',
          include: ['app/src/{domain,data,subtitles,workers}/**/*.test.ts'],
          restoreMocks: true,
        },
      },
      { test: { name: 'scripts', environment: 'node', include: ['{scripts,mock}/**/*.test.mjs'] } },
    ],
    coverage: {
      include: ['app/src/**/*.{ts,tsx}'],
      exclude: [
        'app/src/main.tsx',
        'app/src/page/main.ts',
        'app/src/workers/{importer,createImporter}.ts',
        '**/*.d.ts',
        '**/*.test.*',
      ],
      reporter: ['text', 'html'],
      thresholds: { lines: 90, branches: 85, functions: 90, statements: 90 },
    },
  },
});
