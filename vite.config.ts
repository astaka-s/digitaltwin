import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // Relative asset paths: the build works from any sub-path, e.g. GitHub Pages
  // project sites (https://<user>.github.io/<repo>/), without knowing the repo name.
  base: './',
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  build: {
    chunkSizeWarningLimit: 1500,
  },
});
