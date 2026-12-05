import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');

/** Studio: define and connect (sources, ontology, pipelines …). Built to dist/studio/, next to the Console. */
export default defineConfig({
  base: './',
  envDir: root,
  plugins: [react(), tailwindcss()],
  server: { port: 5174 },
  build: {
    outDir: `${root}/dist/studio`,
    emptyOutDir: true,
  },
});
