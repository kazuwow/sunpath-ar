/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// GitHub Pages では https://kazuwow.github.io/sunpath-ar/ に置かれるため base を合わせる
export default defineConfig({
  base: '/sunpath-ar/',
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
