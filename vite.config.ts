import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built app works from any sub-path (e.g. GitHub Pages).
  base: './',
  build: { target: 'es2022' },
  test: { environment: 'node' },
} as never);
