import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        puntuacion: resolve(__dirname, 'puntuacion.html'),
      },
    },
  },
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
