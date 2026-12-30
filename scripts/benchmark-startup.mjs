/**
 * 运行 node scripts/benchmark-startup.mjs 对现有 dist 取样，不触发构建。
 * 每次新建 Edge 上下文，从导航开始到前端调用 main_window_ready 为止。
 * 使用模拟的桌面 IPC，结果不包含原生进程启动、真实文件读取及窗口显示耗时。
 */
import assert from 'node:assert/strict';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { installStartupFixture } from '../tests/production/startup-fixture.mjs';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, '.cache/quality-report/startup');
const port = 15488;
const scenarios = ['welcome', 'preview', 'split'];
const viewport = { width: 1280, height: 800 };

/** 在交接当下记录可见内容和已经完成的请求，避免把稍后空闲时预加载的脚本算入首屏。 */
function installMeasurement() {
  performance.setResourceTimingBufferSize(4096);
  /** 在页面内测量启动页向工作区交接的耗时。 */
  window.measureStartupHandover = () => {
    const ms = performance.now();
    const resources = performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.startsWith(location.origin + '/') && entry.responseEnd <= ms);
    const scripts = resources
      .filter((entry) => /\.m?js(?:[?#]|$)/.test(entry.name))
      .map((entry) => ({
        path: new URL(entry.name).pathname,
        bytes: entry.decodedBodySize,
        encodedBytes: entry.encodedBodySize,
      }));
    /** 提取页面上实际可见的文本。 */
    const visibleText = (selector) => {
      const element = document.querySelector(selector);
      const rect = element?.getBoundingClientRect();
      return Boolean(
        rect?.height &&
        rect.width &&
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < innerHeight &&
        rect.left < innerWidth &&
        element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
        element.innerText.trim(),
      );
    };
    window.startupMeasurement = {
      ms: Math.round(ms),
      // 资源时序不含导航请求，单独加上入口 HTML。
      requestCount: resources.length + 1,
      jsCount: scripts.length,
      jsBytes: scripts.reduce((total, item) => total + item.bytes, 0),
      jsEncodedBytes: scripts.reduce((total, item) => total + item.encodedBytes, 0),
      scripts,
      welcome: visibleText('.editor-content__welcome .moki-action--primary'),
      preview: visibleText('.md-preview h1'),
      source: visibleText('.monaco-editor .view-lines'),
    };
  };
}

/** 在同一主题、窗口和启动设置下比较三种首屏。未交接、空白或未完成高亮的样本直接报错。 */
async function sample(browser, mode) {
  const context = await browser.newContext({ viewport, locale: 'zh-CN' });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(installMeasurement);
    await page.addInitScript(installStartupFixture, {
      mode,
      startupAnimation: false,
      theme: 'light',
    });
    const response = await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'commit' });
    assert.ok(response.ok(), `入口页面返回 ${response.status()}`);
    await page.waitForFunction(() => window.workspaceAtHandover, null, { timeout: 60000 });
    const { metrics, frame } = await page.evaluate(() => ({
      metrics: window.startupMeasurement,
      frame: window.workspaceAtHandover,
    }));
    assert.deepEqual(errors, []);
    assert.ok(metrics.ms > 0 && metrics.jsBytes > 0, '首屏资源时序缺失');
    assert.ok(frame.wallpaperReady && frame.fontsReady, '首屏壁纸或字体未就绪');
    assert.equal(metrics.welcome, mode === 'welcome');
    assert.equal(metrics.preview, mode !== 'welcome');
    assert.equal(metrics.source, mode === 'split');
    if (mode !== 'welcome') {
      assert.equal(frame.firstRead, '/startup.md');
      assert.equal(frame.heading, 'Startup note');
      assert.ok(frame.checked && frame.codeHighlighted, '恢复的 Markdown 缺少任务状态或代码高亮');
      assert.equal(frame.sourceHighlighted, mode === 'split');
    }
    return metrics;
  } finally {
    await context.close();
  }
}

await access(resolve(root, 'dist/index.html'));
const server = await preview({
  root,
  configFile: false,
  preview: { port, strictPort: true, host: '127.0.0.1' },
  logLevel: 'error',
});
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const results = scenarios.map((name) => ({ name, rows: [] }));
  // 按轮交替测量，避免资源缓存和机器负载变化集中影响某个场景。
  for (let round = 0; round < 3; round++) {
    for (const result of results) {
      const row = await sample(browser, result.name);
      result.rows.push(row);
      console.log(
        result.name,
        round + 1,
        row.ms,
        'ms',
        row.jsCount,
        'JS',
        row.requestCount,
        '次请求',
      );
    }
  }
  for (const result of results) {
    result.medianMs = result.rows.map((row) => row.ms).sort((a, b) => a - b)[1];
    console.log(result.name, '中位数', result.medianMs, 'ms');
  }
  const report = { browser: browser.version(), viewport, results };
  await mkdir(output, { recursive: true });
  const json = JSON.stringify(report, null, 2) + '\n';
  await writeFile(resolve(output, 'metrics.json'), json);
  if (process.argv.includes('--baseline')) {
    await writeFile(resolve(output, 'baseline.json'), json, { flag: 'wx' });
  }
} finally {
  await browser?.close();
  await server.close();
}
