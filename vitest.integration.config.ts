import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/mcp/integration.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
