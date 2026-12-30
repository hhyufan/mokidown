import * as ReactRuntime from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import useEditorStore from '@store/useEditorStore';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import TreeEditor from './TreeEditor';

globalThis.React = ReactRuntime;
vi.mock('react-i18next', () => ({
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
  // @/i18n 初始化时要用它。缺了它，只要有依赖链把 @/i18n 拉进来
  // （测试 → useEditorStore → untitledFileName → @/i18n）就会整体报错。
  initReactI18next: {
    type: '3rdParty',
    /** 为测试中的国际化初始化保留兼容入口。 */
    init: () => {},
  },
}));

const tabId = 'tree-shape-dump';
/** 初始化树形编辑测试用的文档内容与挂载节点。 */
function setup(source = 'Root\n  Child >js++\nOther\n') {
  setBuffer(tabId, source);
  const tab = { id: tabId, name: 'test.mgtree', content: source, modified: false };
  useEditorStore.setState({ activeTabId: tabId, tabs: [tab], tabRenderList: [tab] });
  return render(<TreeEditor />);
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }));
});
afterEach(() => { cleanup(); clearBuffer(tabId); });

describe('shape dump', () => {
  it('prints the row structure', () => {
    const { container } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'tree.expandAll' }));
    // rc-tree also renders a hidden measurement row without a node title.
    const rows = [...container.querySelectorAll('.moki-ui-tree-treenode')]
      .filter((row) => row.querySelector('.moki-ui-tree-title'));
    const dump = rows.map((row) => ({
      label: row.querySelector('.moki-ui-tree-title')?.textContent,
      indentUnits: row.querySelectorAll('.moki-ui-tree-indent-unit').length,
      hasIndentSpan: row.querySelector('.moki-ui-tree-indent') !== null,
      directSwitcher: row.querySelector(':scope > .moki-ui-tree-switcher') !== null,
      switcherClass: row.querySelector(':scope > .moki-ui-tree-switcher')?.className,
      children: [...row.children].map((c) => c.className),
    }));
    console.log('SHAPE_DUMP=' + JSON.stringify(dump, null, 1));
    expect(rows.length).toBe(3);
  });
});
