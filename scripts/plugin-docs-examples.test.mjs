import { drawingSource, drawings } from '../docs/plugin-development/drawing-guides.js';
import { blockGuides } from '../docs/plugin-development/block-guides.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import ts from 'typescript';
import { transformSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { guides, exampleCode } from '../docs/plugin-development/component-guides.js';
import { ui } from '../plugins/sdk/index.mjs';

test('分别按 TSX 装饰器和 JSX 语法编译组件与指南中的完整示例', () => {
  assert.deepEqual(Object.keys(guides).sort(), [...ui.components].sort());
  const root = resolve(import.meta.dirname, '..');
  const sources = new Map();
  /** 构建可供类型检查的插件示例入口。 */
  function entry(name, code) {
    sources.set(
      resolve(root, 'docs/plugin-development', name + '.tsx').replaceAll(
        String.fromCharCode(92),
        '/',
      ),
      code,
    );
  }
  entry(
    'block-guides',
    [
      "import type {PluginUiBlock} from '@mokidown/sdk';",
      'const blocks = ' +
        JSON.stringify(blockGuides.map(([, , block]) => block)) +
        ' as const satisfies PluginUiBlock[];',
      "type Missing=Exclude<PluginUiBlock['type'], (typeof blocks)[number]['type']|'component'>;",
      'const complete: Missing extends never ? true : false = true;',
    ].join('\n'),
  );
  for (const name of ui.components) {
    entry(name, exampleCode(name));
    transformSync(exampleCode(name, 'js'), { loader: 'jsx' });
  }
  for (const [name, guide] of Object.entries(drawings)) {
    entry(name, drawingSource(guide, 'di'));
    transformSync(drawingSource(guide, 'js'), { loader: 'js' });
  }
  const dom = new JSDOM(readFileSync(resolve(root, 'public/docs/plugins/commands.html'), 'utf8'));
  const examples = dom.window.document.querySelectorAll('pre[data-file="src/index.ts"]');
  assert.equal(examples.length, 2);
  for (const js of dom.window.document.querySelectorAll('pre[data-file="src/index.js"]'))
    transformSync(js.textContent, { loader: 'js' });
  examples.forEach((pre, i) => entry('command-' + i, pre.textContent));
  dom.window.close();
  for (const chapter of [
    'file-view',
    'lifecycle',
    'presentation',
    'locations',
    'agent',
    'inline-completion',
    'drawing',
    'syntax',
    'bridge',
    'editor',
    'views',
  ]) {
    const guide = new JSDOM(
      readFileSync(resolve(root, 'public/docs/plugins', chapter + '.html'), 'utf8'),
    );
    const snippets = guide.window.document.querySelectorAll(
      'pre[data-arch][data-file^="src/index."],pre[data-arch][data-file^="src/summary."]',
    );
    assert.ok(snippets.length >= 2, chapter);
    snippets.forEach((pre, i) => {
      assert.match(
        pre.textContent,
        pre.dataset.arch === 'di' ? /@Module\(/ : /export default plugin\(/,
      );
      if (pre.dataset.arch === 'js')
        transformSync(pre.textContent, { loader: pre.dataset.file.endsWith('jsx') ? 'jsx' : 'js' });
      else entry(chapter + '-' + i, pre.textContent);
    });
    guide.window.close();
  }
  const options = {
    noEmit: true,
    experimentalDecorators: true,
    strict: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: '@mokidown/sdk',
    paths: {
      '@mokidown/sdk': [resolve(root, 'plugins/sdk/index.d.ts')],
      '@mokidown/sdk/jsx-runtime': [resolve(root, 'plugins/sdk/jsx-runtime.d.ts')],
    },
  };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile;
  /** 让 TypeScript 从内存中的示例代码读取源文件。 */
  host.getSourceFile = (path, ...args) =>
    sources.has(path)
      ? ts.createSourceFile(path, sources.get(path), options.target)
      : original(path, ...args);
  const program = ts.createProgram([...sources.keys()], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, host));
});

test('文档的站内链接、组件预览入口和章节锚点指向实际生成的页面', () => {
  const base = new URL('https://example.org/docs/plugins/');
  const root = resolve(import.meta.dirname, '../public/docs/plugins');
  const todo = new Set(['index.html']);
  const fragments = [];
  const targets = new Map();
  for (const page of todo) {
    const url = new URL(page, base);
    const dom = new JSDOM(readFileSync(resolve(root, page), 'utf8'), { url });
    const { document } = dom.window;
    assert.equal(document.querySelectorAll('#playground,script[src$="practice.js"]').length, 0);
    assert.ok(document.querySelector('main h1,main #catalog-entry'), page);
    assert.equal(document.querySelector('.crumbs .source-switch'), null, page);
    for (const block of document.querySelectorAll('.code-block')) {
      const dual = block.querySelector('pre[data-file^="src/"], pre[data-arch], pre[data-create]');
      assert.equal(
        block.querySelectorAll('.code-header .source-switch').length,
        dual ? 1 : 0,
        page,
      );
      if (!dual) continue;
      for (const language of ['di', 'js']) {
        assert.ok(block.querySelector('[data-choose="' + language + '"]'), page);
        assert.ok(block.querySelector('[data-arch="' + language + '"]'), page);
      }
    }
    targets.set(page, new Set(Array.from(document.querySelectorAll('[id]'), (node) => node.id)));
    for (const link of document.querySelectorAll('a[href]')) {
      const to = new URL(link.href);
      if (to.origin !== base.origin) continue;
      const dest = to.pathname.slice(base.pathname.length);
      if (!dest.endsWith('.html')) continue;
      todo.add(dest);
      if (to.hash) fragments.push([page, dest, to.hash.slice(1)]);
    }
    dom.window.close();
  }
  for (const [from, dest, id] of fragments) {
    if (dest.startsWith('component-') && ['demo', 'props', 'events'].includes(id)) continue;
    assert.ok(targets.get(dest).has(id), from + ' -> ' + dest + '#' + id);
  }
  for (const name of ui.components) assert.ok(todo.has('component-' + name + '.html'), name);
});
