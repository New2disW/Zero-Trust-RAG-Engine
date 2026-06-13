import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Standalone Vitest configuration.
 *
 * Kept separate from vite.config.ts to avoid pulling in the Vite build
 * pipeline (rollup native binaries) when running unit tests.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/__tests__/**/*.test.ts'],
    coverage: {
      reporter: ['text', 'html'],
      include: ['src/utils/**/*.ts']
    }
  }
});
