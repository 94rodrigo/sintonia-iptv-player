import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'app',
          environment: 'jsdom',
          include: ['app/src/**/*.test.{ts,tsx}'],
          restoreMocks: true,
        },
      },
      { test: { name: 'scripts', environment: 'node', include: ['{scripts,mock}/**/*.test.mjs'] } },
    ],
    coverage: {
      include: ['app/src/**/*.{ts,tsx}'],
      exclude: ['app/src/main.tsx', '**/*.d.ts', '**/*.test.*'],
      reporter: ['text', 'html'],
      thresholds: { lines: 90, branches: 85, functions: 90, statements: 90 },
    },
  },
});
