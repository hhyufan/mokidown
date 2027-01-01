import { mermaidPoster } from '../scripts/mermaid-poster-plugin.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../node_modules/.vite-installer', import.meta.url)),
  plugins: [react(), mermaidPoster()],
  resolve: {
    alias: {
      '@components': fileURLToPath(new URL('../src/components', import.meta.url)),
      '@utils': fileURLToPath(new URL('../src/utils', import.meta.url)),
      '@store': fileURLToPath(new URL('../src/store', import.meta.url)),
      '@': fileURLToPath(new URL('../src', import.meta.url)),
    },
  },
  server: { port: 1423, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, target: ['chrome105', 'edge105', 'safari16.4'] },
});
