import { defineConfig, type Plugin } from 'vite';

/** Identifies this build, so an open app can tell when a newer one has been deployed. */
const BUILD_ID = new Date().toISOString();

/** Writes version.json next to index.html; the app polls it (see src/update.ts). */
function versionFile(): Plugin {
  return {
    name: 'clientview-version',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) });
    },
  };
}

export default defineConfig({
  // Relative base so the built app works from any sub-path (e.g. GitHub Pages).
  base: './',
  build: { target: 'es2022' },
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [versionFile()],
  test: { environment: 'node' },
} as never);
