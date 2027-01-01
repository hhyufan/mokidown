import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { materialIconIndex } from './scripts/material-icon-index.mjs';
import { javascriptMethods } from './scripts/javascript-methods.mjs';

export default defineConfig({
  plugins: [materialIconIndex(), javascriptMethods()],
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: [
      {
        find: /^monaco-editor$/,
        replacement: resolve(
          import.meta.dirname,
          'node_modules/monaco-editor/esm/vs/editor/editor.main.js',
        ),
      },
      { find: '@', replacement: resolve(import.meta.dirname, 'src') },
      { find: '@utils', replacement: resolve(import.meta.dirname, 'src/utils') },
      { find: '@store', replacement: resolve(import.meta.dirname, 'src/store') },
      { find: '@components', replacement: resolve(import.meta.dirname, 'src/components') },
      { find: '@hooks', replacement: resolve(import.meta.dirname, 'src/hooks') },
      { find: '@styles', replacement: resolve(import.meta.dirname, 'src/assets/styles') },
    ],
  },
  test: {
    include: ['src/**/*.{test,spec}.{js,jsx}', 'notes-viewer/src/**/*.{test,spec}.{js,jsx}'],
    // 每个工作进程都有自己的 jsdom、编辑器模块图和语法表，避免在多核机器上同时载入几十份。
    maxWorkers: 4,
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.js'],
    coverage: { reporter: ['text', 'html'] },
  },
});
