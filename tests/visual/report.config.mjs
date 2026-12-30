import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import visual from '../playwright.visual.config.mjs';

// 在仓库根目录执行 npx playwright test -c tests/visual/report.config.mjs。
// 复用现有场景、快照路径和断言。Playwright 每次只清理本次报告的专用输出目录。
export default defineConfig({
  ...visual,
  testDir: '.',
  outputDir: '../../.cache/quality-report/visual',
  globalSetup: './report.mjs',
  metadata: { visualReport: true },
  webServer: {
    ...visual.webServer,
    cwd: resolve(import.meta.dirname, '../..'),
    command:
      'npm run dev -- --config tests/visual/vite.config.mjs --host 127.0.0.1 --port 1496 --strictPort',
  },
});
