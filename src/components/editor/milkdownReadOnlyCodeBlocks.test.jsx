import { afterEach, expect, it, vi } from 'vitest';
import { enhanceCodeBlocks } from './milkdownReadOnlyCodeBlocks';
import { getLangDisplay } from '@utils/codeLanguageLabel';

vi.mock('./MermaidRenderer', () => ({
  /** 在用例中省略 MermaidRenderer 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
vi.mock('@/i18n', () => ({
  default: {
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  },
}));
afterEach(() => vi.restoreAllMocks());

it('代码标签在两种预览共用相同显示名称，不将对象属性当作语言', () => {
  expect(getLangDisplay('JS')).toBe('JavaScript');
  expect(getLangDisplay('c#')).toBe('C#');
  expect(getLangDisplay('constructor')).toBe('Constructor');
  expect(getLangDisplay('__proto__')).toBe('__proto__');
  expect(getLangDisplay('')).toBe('');
});

it('独立只读入口加载 Prism 及其语言依赖，重复增强不会重绘语法节点或复制标签', () => {
  const root = document.createElement('article');
  root.innerHTML = '<pre data-language="typescript"><code>const count: number = 3;</code></pre>';
  const options = { mermaidRoots: new Map() };
  enhanceCodeBlocks(root, options);
  const keyword = root.querySelector('code .token.keyword');
  expect(keyword?.textContent).toBe('const');
  expect(root.querySelector('button.lang-tag')?.textContent).toBe('TypeScript');
  enhanceCodeBlocks(root, options);
  expect(root.querySelector('code .token.keyword')).toBe(keyword);
  expect(root.querySelectorAll('button.lang-tag')).toHaveLength(1);
  expect(root.querySelector('code').textContent).toBe('const count: number = 3;');
});

it('旧的 Mermaid 预览不再存在时从根表释放，并移除占位节点', () => {
  const root = document.createElement('article');
  const stale = root.appendChild(document.createElement('div'));
  const handle = { unmount: vi.fn() };
  const mermaidRoots = new Map([[stale, handle]]);
  enhanceCodeBlocks(root, { mermaidRoots });
  expect(handle.unmount).toHaveBeenCalledOnce();
  expect(mermaidRoots.size).toBe(0);
  expect(stale.parentElement).toBeNull();
});
