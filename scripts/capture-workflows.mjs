import { applyNoteBackground } from './capture-background.mjs';
/** 在隔离浏览器中录制操作示例，只使用内存文件、测试服务和编辑器实际组件。 */
import { chromium } from 'playwright';
import { setup, choose } from '../tests/e2e/windows-file-picker.fixture.mjs';
import { openSource, hoverWord, expectHover } from '../tests/e2e/lsp-hover.fixture.mjs';

const browser = await chromium.launch({ channel: process.env.MDE_BROWSER_CHANNEL || 'msedge' });
const baseURL = process.env.MDE_SCREENSHOT_URL || 'http://127.0.0.1:1421';
const errors = [];
/** 每个场景都从独立配置启动，禁用自动保存和外部请求。 */
async function scene(id, theme, capture) {
  if (process.argv.length > 2 && !process.argv.includes(id)) return;
  const page = await browser.newPage({
    baseURL,
    locale: 'zh-CN',
    viewport: { width: 1600, height: 1000 },
  });
  page.setDefaultTimeout(16000);
  page.on('pageerror', (error) => errors.push(id + ' ' + error.message));
  await page.addInitScript((color) => {
    localStorage.setItem(
      'mokidown-config',
      JSON.stringify({
        state: { language: 'zh', autoSave: false, fontSize: 15, previewFontSize: 16 },
        version: 0,
      }),
    );
    localStorage.setItem('mokidown-theme', JSON.stringify({ state: { theme: color }, version: 0 }));
  }, theme);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, (route) => route.abort());
  try {
    await capture(page);
  } catch (error) {
    errors.push(id + ' ' + error.stack);
    await page.screenshot({ path: '.cache/' + id + '-debug.png' });
  } finally {
    await page.close();
  }
}
/** 等待字体和标签切换完成后记录整个窗口。 */
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(750);
  await page.locator('.moki-has-background').first().waitFor({ state: 'attached', timeout: 3500 });
  await page.screenshot({ path: 'screenshots/' + name + '.png', animations: 'disabled' });
  console.log('Captured ' + name);
}
/** 准备编辑器及示例文档。 */
async function notes(page, files, mode = 'preview') {
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await applyNoteBackground(page);
  await page.evaluate(
    async ({ files, mode }) => {
      const { default: editor } = await import('/src/store/useEditorStore.js');
      const { default: store } = await import('/src/store/useFileStore.js');
      for (const [name, content] of Object.entries(files)) {
        const path = '/Notes/' + name;
        editor.getState().openFile({ name, path, content });
        store.getState().addRecentFile({ name, path });
      }
      editor.setState({ viewMode: mode, sidebarView: mode === 'preview' ? 'outline' : 'recent' });
    },
    { files, mode },
  );
  await page
    .locator(mode === 'preview' ? '.milkdown' : '.monaco-editor .view-lines')
    .first()
    .waitFor();
}
const diagram = [
  '# 文档发布流程',
  '',
  '## 从草稿到发布',
  '',
  '合并前先运行链接检查。找不到目标的链接会回到草稿，修正后重新检查。',
  '',
  '\x60\x60\x60mermaid',
  'flowchart LR',
  'A[本地草稿] --> B{链接有效？}',
  'B -->|是| C[生成预览]',
  'C --> D[发布文档]',
  'B -->|否| E[修正路径]',
  'E --> B',
  '\x60\x60\x60',
  '',
  '## 检查结果',
  '',
  '本次检查了 48 个链接，其中 2 个需要修复。',
  '',
  '$$',
  'P = \\frac{N_{\\mathrm{valid}}}{N_{\\mathrm{total}}} = \\frac{46}{48} \\approx 95.83\\%',
  '$$',
  '',
  '## 发布前确认',
  '',
  '- [x] 生成中英文目录',
  '- [ ] 检查图片的相对路径',
  '- [ ] 核对在线预览与下载地址',
].join('\n');
await scene('notes', 'light', async (page) => {
  await notes(page, {
    '开发环境.md':
      '# 开发环境\n\n启动预览服务后，在浏览器中打开本地地址。\n\n## 常用命令\n\n- 安装依赖\n- 运行测试',
    '校对清单.md': '# 校对清单\n\n- [ ] 检查在线预览的截图\n- [x] 更新安装说明',
    '发布流程.md': diagram,
  });
  await page.locator('.md-preview__mermaid svg').first().waitFor();
  await page.locator('.katex').first().waitFor();
  await shot(page, 'diagram');
  await page.keyboard.press('Control+p');
  await page.locator('.search-dropdown__modes').getByText('内容').click();
  await page.keyboard.insertText('预览');
  await page.locator('.search-dropdown__preview').first().waitFor();
  await shot(page, 'search-results');
});
await scene('settings', 'dark', async (page) => {
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await applyNoteBackground(page);
  await page.keyboard.press('Control+,');
  for (const [label, file] of [
    ['插件', 'plugins'],
    ['笔记', 'notes'],
    ['快速截图', 'snapshot'],
    ['快捷键', 'shortcuts'],
  ]) {
    await page.locator('.settings-nav__button[aria-label="' + label + '"]').click();
    await shot(page, file);
  }
});
await scene('picker', 'light', async (page) => {
  await setup(page, applyNoteBackground);
  const dialog = await choose(page, 'open', {
    defaultPath: 'C:\\Code\\MokiDown\\',
    multiple: true,
  });
  await dialog.getByText('README.md', { exact: true }).first().click();
  await page.mouse.move(0, 0);
  await shot(page, 'file-picker');
});
await scene('hover', 'dark', async (page) => {
  const sample = {
    name: 'release.ts',
    language: 'typescript',
    word: 'formatSize',
    label: 'function formatSize(bytes: number): string',
    docs: '将字节数转换为便于阅读的文件大小，保留一位小数。',
    content: [
      'import { formatSize } from "./format";',
      '',
      'interface Asset {',
      '  name: string;',
      '  bytes: number;',
      '}',
      '',
      '/** 为发布页面生成下载列表。 */',
      'export function downloadList(assets: Asset[]) {',
      '  return assets.map(({ name, bytes }) => {',
      '    const size = formatSize(bytes);',
      '    return { name, size };',
      '  });',
      '}',
      '',
      'const files = [',
      '  { name: "guide.pdf", bytes: 163840 },',
      '  { name: "preview.png", bytes: 409600 },',
      '];',
      '',
      'console.table(downloadList(files));',
    ].join('\n'),
  };
  await openSource(page, sample, applyNoteBackground);
  await hoverWord(page, 11, sample.word);
  await expectHover(page, sample.label, sample.docs);
  await shot(page, 'language-hover');
});
await scene('ai', 'light', async (page) => {
  await page.route('https://completion.invalid/**', (route) =>
    route.fulfill({
      json: {
        choices: [
          {
            message: {
              content:
                'const unit = bytes < 1024 ** 2 ? 1024 : 1024 ** 2;\n  const label = unit === 1024 ? "KB" : "MB";\n  return (bytes / unit).toFixed(1) + " " + label;',
            },
          },
        ],
      },
    }),
  );
  await notes(
    page,
    {
      'format.ts': [
        '/**',
        ' * 为下载列表格式化文件大小。',
        ' * 小文件使用字节，其他文件使用 KB 或 MB，保留一位小数。',
        ' */',
        'export function formatSize(bytes: number): string {',
        '  if (bytes < 1024) return bytes + " B";',
        '  ',
        '}',
        '',
        'export const preview = formatSize(163840);',
      ].join('\n'),
    },
    'edit',
  );
  await page.evaluate(async () => {
    const { saveInlineAi } = await import('/src/services/inlineCompletion.js');
    await saveInlineAi({
      enabled: true,
      model: 'demo',
      automatic: false,
      endpoint: 'https://completion.invalid/v1',
    });
    const { editor } = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const active = editor.getEditors()[0];
    active.focus();
    active.setPosition({ lineNumber: 7, column: 3 });
  });
  await page.keyboard.press('Alt+Backslash');
  await page.locator('.moki-completion-toolbar').waitFor();
  await shot(page, 'inline-completion');
});
const program = [
  'const files = [',
  '  { name: "guide.md", links: 12 },',
  '  { name: "install.md", links: 8 },',
  '  { name: "plugins.md", links: 28 },',
  '];',
  '',
  '/** 汇总每个页面中需要检查的链接。 */',
  'function report(pages) {',
  '  let total = 0;',
  '  for (const page of pages) {',
  '    total += page.links;',
  '    console.log(page.name, page.links);',
  '  }',
  '  return total;',
  '}',
  '',
  'console.log("链接总数", report(files));',
].join('\n');
await scene('terminal', 'dark', async (page) => {
  await notes(page, { 'check-links.mjs': program }, 'edit');
  await page.evaluate(async () => {
    const { mockIPC } = await import('/node_modules/@tauri-apps/api/mocks.js');
    mockIPC(
      (command, args) => {
        if (command === 'terminal_start') {
          const lines = [
            'PS C:\\Notes> \x1b[93mnode\x1b[0m check-links.mjs',
            'guide.md 12',
            'install.md 8',
            'plugins.md 28',
            '链接总数 48',
            '',
            'PS C:\\Notes> ',
          ];
          args.events.onmessage({
            kind: 'data',
            bytes: Array.from(new TextEncoder().encode(lines.join('\r\n'))),
          });
        }
        return null;
      },
      { shouldMockEvents: true },
    );
    const store = (await import('/src/store/useScriptStore.js')).default;
    store.setState({ open: true, toolTab: 'terminal' });
  });
  await page.locator('.xterm-rows').filter({ hasText: 'plugins.md' }).first().waitFor();
  await shot(page, 'terminal');
});
await scene('diff', 'light', async (page) => {
  await notes(page, { '校对记录.md': diagram });
  await page.evaluate(async (source) => {
    const history = (await import('/src/store/useHistoryStore.js')).default;
    const path = '/Notes/check-links.mjs';
    history.getState().openFileComparison(
      path,
      source
        .replace('links: 28', 'links: 25')
        .replace('total += page.links;', 'total++;')
        .replace('    console.log(page.name, page.links);\n', ''),
      {
        recoveryId: 'link-check',
        originalPath: path,
        modifiedPath: path,
        originalName: 'check-links.mjs',
        modifiedName: 'check-links.mjs',
        modified: source,
      },
      'Recovery',
    );
  }, program);
  await page
    .locator('.history-diff[data-ready="true"] .editor.modified .view-lines')
    .first()
    .waitFor();
  await shot(page, 'code-diff');
});
await scene('pictures', 'light', async (page) => {
  await setup(page, applyNoteBackground);
  await page.evaluate(() => {
    const { invoke } = window.__TAURI_INTERNALS__;
    const icons = [
      'hello-light',
      'hello-dark',
      'moki-icon',
      'search-empty-light',
      'search-empty-dark',
      'search-idle-light',
      'search-idle-dark',
      'moki-welcome-bust',
      'badge-moki',
    ];
    /** 读取项目自带透明插画，桌面缩略图接口在此用同格式的 RGBA 数据代替。 */
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'picker_list')
        return {
          entries: icons.map((name, i) => ({
            name: name + '.png',
            path: args.directory + '\\' + name + '.png',
            is_dir: false,
            size: 128000 + i * 53240,
            modified: 1780198201 + i * 9903,
          })),
        };
      if (command !== 'picker_thumbnail') return invoke(command, args);
      const name = args.path.split('\\').pop();
      const image = await createImageBitmap(
        await (await fetch('/src/assets/characters/' + name)).blob(),
      );
      const scale = args.edge / Math.max(image.width, image.height);
      const canvas = new OffscreenCanvas(
        Math.round(image.width * scale),
        Math.round(image.height * scale),
      );
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      image.close();
      const data = new Uint8Array(canvas.width * canvas.height * 4 + 8);
      data.set(new Uint8Array(new Uint32Array([canvas.width, canvas.height]).buffer));
      data.set(ctx.getImageData(0, 0, canvas.width, canvas.height).data, 8);
      return data.buffer;
    };
  });
  const dialog = await choose(page, 'open', {
    defaultPath: 'C:\\Code\\MokiDown\\src\\characters\\',
    filters: [{ name: 'PNG', extensions: ['png'] }],
  });
  await dialog.getByText('search-idle-light.png', { exact: true }).first().click();
  await page.keyboard.press('Alt+p');
  await dialog.locator('.wp-preview canvas').waitFor();
  await page.mouse.move(0, 0);
  await shot(page, 'thumbnails');
});
await scene('html', 'dark', async (page) => {
  await notes(page, {
    '项目说明.md': [
      '<h1 align="center">MokiDown</h1>',
      '',
      '<p align="center">',
      '  <strong>Markdown</strong> · 代码 · 知识树',
      '</p>',
      '',
      '## 本地开发',
      '',
      '打开项目目录，在集成终端中运行以下命令。',
      '',
      '\x60\x60\x60bash',
      'npm ci --legacy-peer-deps',
      'npm run tauri:dev',
      '\x60\x60\x60',
      '',
      '## 文档与贡献',
      '',
      '- [代码与提交规范](CONTRIBUTING.md)',
      '- [插件文档](plugins/SDK.md)',
    ].join('\n'),
  });
  const html = page.locator('.md-preview__html-block').first();
  await html.hover();
  await html.getByRole('button', { name: /编辑 HTML|Edit HTML/ }).click();
  await page.mouse.move(0, 0);
  await shot(page, 'html-edit');
  await page.locator('.sidebar').getByText('文档与贡献', { exact: true }).first().click();
  await page.locator('.sidebar').getByText('文档与贡献', { exact: true }).first().hover();
  await page.waitForTimeout(180);
  await page.screenshot({ path: 'screenshots/outline.png' });
});
await scene('rename', 'light', async (page) => {
  await notes(page, { '发布流程.md': diagram });
  await page.evaluate(async () => {
    const root = '/Notes';
    const names = [
      'docs/',
      'images/',
      'plugins/',
      'scripts/',
      'src/',
      '发布流程.md',
      '开发日志.md',
      '校对清单.md',
      'README.md',
      'LICENSE',
      'package.json',
    ];
    const items = names.map((file) => ({
      name: file.replace(/\/$/, ''),
      path: root + '/' + file.replace(/\/$/, ''),
      is_dir: file.endsWith('/'),
      is_file: !file.endsWith('/'),
      directoryState: 'readable',
    }));
    const { mockIPC } = await import('/node_modules/@tauri-apps/api/mocks.js');
    mockIPC(
      (cmd, args) => {
        if (cmd === 'open_directory_index')
          return { id: args.id, total: names.length, pageSize: 256 };
        if (cmd === 'read_directory_page')
          return items.slice(args.offset, args.offset + args.limit);
        if (cmd === 'locate_directory_entry')
          return items.findIndex((item) => item.path === args.path);
        return null;
      },
      { shouldMockEvents: true },
    );
    const files = (await import('/src/store/useFileStore.js')).default;
    files.setState({
      currentDir: root,
      explorerMode: 'project',
      directoryLoading: false,
      directoryIndex: {
        id: 'folder',
        path: root,
        pageSize: 256,
        total: items.length,
        pages: new Map(),
      },
      files: [],
      dirHistory: [root],
      historyIndex: 0,
    });
    (await import('/src/store/useEditorStore.js')).default.setState({ sidebarView: 'explorer' });
  });
  const folder = page.locator('[data-path="/Notes/docs"]');
  await folder.click({ button: 'right' });
  await shot(page, 'project-menu');
  await page.keyboard.press('Escape');
  await folder.press('F2');
  const input = page.locator('.file-tree__name-input');
  await input.fill('文档与示例');
  await input.selectText();
  await shot(page, 'rename');
});
await browser.close();
if (errors.length) throw Error(errors.join('\n'));
