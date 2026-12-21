import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  esbuild: {
    // Next.js source uses the automatic JSX runtime; tests must match it.
    jsx: 'automatic',
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Node for service-layer tests; jsdom via `@vitest-environment jsdom`
    // per-file for component tests (one environment per suite).
    environment: 'node',
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
