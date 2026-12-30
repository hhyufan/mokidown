import { defineConfig } from '@playwright/test';

// 基准与差异图只保存在本机。创建基准后，常规比对禁止自动补图或覆盖旧图。
export default defineConfig({
  testDir: './visual',
  timeout: 90000,
  workers: 1,
  snapshotPathTemplate: '{testDir}/../../.cache/visual-baseline/{platform}/{arg}{ext}',
  outputDir: '../.cache/visual-results',
  updateSnapshots: 'none',
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      threshold: 0,
      maxDiffPixels: 0,
      timeout: 8000,
    },
  },
  use: {
    baseURL: 'http://127.0.0.1:1496',
    channel: 'msedge',
    headless: true,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Shanghai',
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 1496 --strictPort',
    url: 'http://127.0.0.1:1496',
  },
});
