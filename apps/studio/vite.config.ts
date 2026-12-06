import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');

/** Studio: define and connect (sources, ontology, pipelines …). Built to dist/studio/, next to the Console. */
// In development the Studio is served under /studio/ and the Console's dev server
// forwards /studio/ here, so links between the two work as on the built site.
export default defineConfig(({ command }) => ({
  base: command === 'serve' ? '/studio/' : './',
  envDir: root,
  plugins: [react(), tailwindcss()],
  server: { port: Number(process.env.STUDIO_PORT ?? 5174), strictPort: true },
  build: {
    outDir: `${root}/dist/studio`,
    emptyOutDir: true,
  },
}));
