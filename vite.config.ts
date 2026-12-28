import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  server: {
    fs: {
      allow: ['..', '/home/antigravity'],
    },
  },
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.ts'],
  },
});
