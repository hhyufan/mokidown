/**
 * 对同一运行环境中的长文打开成本取样。每个场景先预热，再独立打开三份同规模文档。
 * 计时从 openFile 开始，到目标标题已出现且浏览器再绘制两帧为止。只在隔离浏览器
 * 中写入生成的正文，禁用自动保存，不读取本机笔记。运行 npm run benchmark:editor。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const output = resolve(import.meta.dirname, '../.cache/quality-report/performance');
const port = 1497;
const scenarios = [
  { name: 'outline', sizes: [6, 900, 900, 900], panel: '.outline', first: '.outline__jump' },
  { name: 'preview', sizes: [2, 360, 360, 360], panel: '.md-preview', first: '.md-preview h1' },
  { name: 'formatted', sizes: [2, 360, 360, 360], panel: '.md-preview', first: '.md-preview h1' },
];

/** 构造性能测试用的文档内容。 */
function sampleSource(scenario, name, size) {
  const ending =
    scenario === 'formatted'
      ? '## **长文**阅读\n\n先运行 `npm test`，*确认* ~~旧的~~ **最新的** 结果。\n\n'
      : '## 长文阅读\n\n第二节：后面的内容。\n\n';
  return Array.from({ length: size }, (_, i) =>
    scenario === 'outline'
      ? `# ${name} · 章节 ${i}\n\n## 主题 ${i}\n\n- [x] 任务 ${i}\n- 内容 ${i}\n\n`
      : `# ${name} 第 ${i} 章\n\n` +
        ('一段轻量的纯文本内容，保持滚动、布局和分节。 '.repeat(4) + '\n\n').repeat(6) +
        ending,
  ).join('');
}

/** 每个场景使用独立的浏览器上下文，避免缓存、标签与侧栏状态在场景间相互影响。 */
async function measure(browser, scenario) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(90000);
  const outline = scenario.name === 'outline';
  const rows = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('.editor-content__welcome').waitFor();
    await page.evaluate(async (outline) => {
      const { default: editor } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      await (await import('/src/utils/monacoRuntimeBoot.js')).preloadMonacoEditor();
      config.getState().setConfig('autoSave', false);
      editor.getState().setViewMode(outline ? 'edit' : 'split');
      editor.getState().setSidebarVisible(outline);
      if (outline) editor.getState().setSidebarView('outline');
      /** 在页面内打开指定的性能测试样本。 */
      window.openBenchmark = (entry) => {
        performance.mark('open-document');
        editor.getState().openFile(entry);
      };
    }, outline);
    for (const [index, size] of scenario.sizes.entries()) {
      const name = (outline ? 'outline' : 'text-') + (index + 1) + '.md';
      const content = sampleSource(scenario.name, name, size);
      await page.evaluate((entry) => window.openBenchmark(entry), {
        path: '/notes/' + name,
        name,
        content,
      });
      await page.waitForFunction(
        ({ selector, name }) => document.querySelector(selector)?.innerText.includes(name),
        { selector: scenario.first, name },
      );
      const panel = page.locator(scenario.panel).first();
      const metrics = await panel.evaluate(async (element) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const ms = Math.round(performance.measure('document-ready', 'open-document').duration);
        return {
          ms,
          elements: element.querySelectorAll('*').length,
          height: element.scrollHeight,
          rendered: element.querySelectorAll('.outline__item, .md-preview__source-block').length,
        };
      });
      if (!index) continue;
      if (outline) assert.ok(metrics.rendered > 0 && metrics.rendered < 80, '大纲未按可视范围挂载');
      else assert.equal(metrics.rendered, size * 9, '长文的可选择正文必须完整');
      if (scenario.name === 'formatted') {
        assert.equal(await panel.locator('strong, em, del, code').count(), size * 5);
      }
      rows.push({ characters: content.length, ...metrics });
      if (index === 1) {
        await page.evaluate(() => document.fonts.ready);
        await panel.screenshot({
          path: resolve(output, scenario.name + '.png'),
          animations: 'disabled',
        });
      }
    }
    assert.deepEqual(errors, []);
    const medianMs = rows.map((item) => item.ms).sort((a, b) => a - b)[1];
    console.log(scenario.name, { medianMs, rows });
    return { name: scenario.name, medianMs, rows };
  } finally {
    await page.close();
  }
}

await mkdir(output, { recursive: true });
const server = await createServer({
  root: resolve(import.meta.dirname, '..'),
  cacheDir: 'node_modules/.vite-benchmark',
  server: { port, strictPort: true, host: '127.0.0.1', hmr: false },
  logLevel: 'error',
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const results = [];
  for (const scenario of scenarios) results.push(await measure(browser, scenario));
  await writeFile(
    resolve(output, 'metrics.json'),
    JSON.stringify({ browser: browser.version(), results }, null, 2) + '\n',
  );
} finally {
  await browser?.close();
  await server.close();
}
