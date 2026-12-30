import * as React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import { markdownAnalysis } from '@/services/markdownAnalysis';
import { textPreviewPlan } from '@/workers/textPreviewPlan';
import { parseMarkdownAnalysis } from './markdownSections';
import MarkdownPreview from './MarkdownPreview';

vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({}),
}));
vi.mock('@/services/markdownAnalysis', () => ({ markdownAnalysis: { analyze: vi.fn() } }));
vi.mock('./MarkdownCodePre', () => ({
  /** 在用例中省略 MarkdownCodePre 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
vi.mock('./MermaidRenderer', () => ({
  /** 在用例中省略 MermaidRenderer 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));

const source = [
  '# 概览 🌿',
  '正文 < 8',
  '## 重复',
  '## 重复',
  '### 子节',
  ...Array(520).fill('段落'.repeat(36)),
  '# 结束',
].join('\r\n\r\n');
const original = useEditorStore.getState();

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {
  cleanup();
  clearBuffer('compare');
  useEditorStore.setState(original, true);
  vi.unstubAllGlobals();
});

/** 使用正式的预览组件、折叠插件和标题生成逻辑，仅替换后台线程的消息传输。 */
async function openPreview(text, preview) {
  const tab = { id: 'compare', path: '/compare.md', name: 'compare.md', content: text };
  setBuffer(tab.id, text);
  useEditorStore.setState({ tabs: [tab], tabRenderList: [tab], activeTabId: tab.id });
  markdownAnalysis.analyze.mockResolvedValueOnce({ footnotes: text, preview });
  const view = render(React.createElement(MarkdownPreview));
  await act(async () => {});
  const area = view.container.querySelector('.md-preview');
  /** 收集预览输出中需要跨渲染路径对照的特征。 */
  const snapshot = () => {
    const clone = area.cloneNode(true);
    for (const heading of clone.querySelectorAll('[aria-labelledby]')) {
      const label = heading.querySelector('.md-preview__fold-heading-label');
      expect(heading.getAttribute('aria-labelledby')).toBe(label.id);
      heading.removeAttribute('aria-labelledby');
      label.removeAttribute('id');
    }
    return clone.innerHTML;
  };
  const before = snapshot();
  const button = area.querySelector('button[data-md-fold-line="1"]');
  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  const folded = snapshot();
  view.unmount();
  return { before, folded };
}

it('长篇纯文字预览与标准 Markdown 的段落、锚点、行号及折叠行为一致', async () => {
  const plan = textPreviewPlan(source, parseMarkdownAnalysis(source).blocks);
  expect(plan).toHaveLength(526);
  const normal = await openPreview(source, null);
  const quick = await openPreview(source, plan);
  expect(quick.before === normal.before).toBe(true);
  expect(quick.folded === normal.folded).toBe(true);
});

it('常用行内格式与标准预览生成相同的结构、代码文本、标题及折叠结果', async () => {
  const mixed = [
    source,
    '# **附录**与 *示例*',
    '## 只有 `code`',
    '正文 🌿 **强调 *组合* 文字**， ~~删除~~ 和 ` a  b `。',
    '***重点*** `` `x` `` `<script>alert(1)</script>`',
    '## ~~原名~~',
    '## ***最后***',
  ].join('\r\n\r\n');
  const plan = textPreviewPlan(mixed, parseMarkdownAnalysis(mixed).blocks);
  expect(plan).not.toBeNull();
  const normal = await openPreview(mixed, null);
  const quick = await openPreview(mixed, plan);
  expect(quick.before).toContain('<strong>强调 <em>组合</em> 文字</strong>');
  expect(quick.before).toContain('&lt;script&gt;');
  expect(quick.before).toContain('id="最后"');
  expect(quick.before).toContain('id="原名"');
  expect(quick.before).not.toContain('[object Object]');
  for (const state of ['before', 'folded']) {
    expect(quick[state] === normal[state]).toBe(true);
  }
});

it('有行内格式或不安全的地址时继续走标准清理流程', async () => {
  const mixed = source + '\n\n**重点** [链接](javascript:alert)\n\n<script>danger()</script>';
  const plan = textPreviewPlan(mixed, parseMarkdownAnalysis(mixed).blocks);
  expect(plan).toBeNull();
  const { before } = await openPreview(mixed, plan);
  expect(before).toContain('<strong>重点</strong>');
  expect(before).not.toMatch(/<script|href="javascript:/i);
});
