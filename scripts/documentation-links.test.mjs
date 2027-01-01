import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';

const root = resolve(import.meta.dirname, '..');
const parser = unified().use(remarkParse).use(remarkGfm);

// 遍历 Markdown 语法树，跳过教程代码块里的演示链接，同时检查文末的引用式定义。
/** 从文档内容抽取需要核验的链接。 */
function* links(node) {
  if (['link', 'image', 'definition'].includes(node.type)) yield node;
  for (const child of node.children ?? []) yield* links(child);
}

test('项目说明、功能文档和插件 SDK 的本地链接指向仓库内现有的文件或目录', () => {
  const pages = [
    'README.md',
    'README_EN.md',
    'screenshots/README.md',
    'plugins/SDK.md',
    'plugins/sdk/README.md',
  ];
  const docs = resolve(root, 'docs');
  for (const name of readdirSync(docs, { recursive: true })) {
    if (name.endsWith('.md')) pages.push(resolve(docs, name));
  }

  const broken = [];
  for (const name of pages) {
    const file = resolve(root, name);
    const tree = parser.parse(readFileSync(file, 'utf8'));
    for (const node of links(tree)) {
      const path = node.url.split(/[?#]/, 1)[0];
      if (!path || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(path)) continue;
      const folder = path.startsWith('/') ? root : dirname(file);
      const target = resolve(folder, decodeURIComponent(path.replace(/^\//, '')));
      const local = relative(root, target);
      if (
        isAbsolute(local) ||
        local === '..' ||
        local.startsWith('..' + sep) ||
        !existsSync(target)
      ) {
        broken.push(relative(root, file) + ':' + node.position.start.line + ' → ' + node.url);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('中英文 README 共用同一组实拍，近期编辑与文件管理功能均有演示', () => {
  /** 仅统计正文中直接展示的截屏及录屏，排除导航链接。 */
  function screenshots(name) {
    const tree = parser.parse(readFileSync(resolve(root, name), 'utf8'));
    return [...links(tree)]
      .filter((node) => node.type === 'image' && node.url.startsWith('screenshots/'))
      .map((node) => node.url)
      .sort();
  }
  const gallery = screenshots('README.md');
  assert.deepEqual(screenshots('README_EN.md'), gallery);
  for (const file of [
    'mermaid.gif',
    'language-hover.png',
    'code-diff.png',
    'thumbnails.png',
    'rename.png',
  ]) {
    assert.ok(gallery.includes('screenshots/' + file), file);
  }
});
