import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');

/** Console: the operating app (3D twin, dashboards, intelligence). Built to dist/. */
export default defineConfig({
  // Relative asset paths: the build works from any sub-path, e.g. GitHub Pages
  // project sites (https://<user>.github.io/<repo>/), without knowing the repo name.
  base: './',
  envDir: root,
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  build: {
    outDir: `${root}/dist`,
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
});
