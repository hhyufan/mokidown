import { afterEach, expect, test, vi } from 'vitest';
import { act, fireEvent, within } from '@testing-library/react';
import { mountMarkdown, mountTree } from './main';

const opened = new Set();
const nodes = [
  {
    key: 'one',
    title: '入门',
    children: [
      {
        key: 'two',
        title: '语法',
        children: [
          {
            key: 'three',
            title: '构造函数',
            jump: { language: 'javascript', index: 2 },
            children: [{ key: 'four', title: '示例' }],
          },
        ],
      },
    ],
  },
];

// 宿主由外部网页提供同一个 DOM 容器，挂载 API 负责释放各自的 React 根。
/** 挂载笔记阅读器并提供可断言的树和正文区域。 */
function mount(el, create, ...args) {
  let view;
  act(() => {
    view = create(el, ...args);
  });
  opened.add(view);
  return () => {
    act(() => view.unmount());
    opened.delete(view);
  };
}

afterEach(() => {
  act(() => {
    for (const view of opened) view.unmount();
  });
  opened.clear();
  document.body.replaceChildren();
});

test('默认只展开前两层并向网页转发原始跳转信息和展开键', () => {
  const el = document.body.appendChild(document.createElement('section'));
  const onSelect = vi.fn();
  const onExpand = vi.fn();
  const unmount = mount(el, mountTree, nodes, [], { onSelect, onExpand });
  const tree = within(el);
  expect(tree.queryByText('示例')).toBeNull();
  fireEvent.click(tree.getByText('构造函数'));
  expect(onSelect).toHaveBeenCalledWith(
    expect.objectContaining({
      key: 'three',
      jumpLanguage: 'javascript',
      jumpIndex: 2,
    }),
  );
  fireEvent.click(el.querySelector('.moki-ui-tree-switcher'));
  expect(onExpand).toHaveBeenCalledWith(['two']);
  unmount();
  expect(el).toBeEmptyDOMElement();
});

test('显式展开状态优先，卸载后可在原容器中改为只读 Markdown', () => {
  const el = document.body.appendChild(document.createElement('section'));
  const close = mount(el, mountTree, nodes, ['one'], { onSelect: vi.fn(), onExpand: vi.fn() });
  expect(within(el).getByText('语法')).toBeVisible();
  expect(within(el).queryByText('构造函数')).toBeNull();
  close();
  const unmount = mount(el, mountMarkdown, '# 例子\n\n~~~javascript\nconst count = 2;\n~~~');
  expect(within(el).getByRole('heading')).toHaveTextContent('例子');
  expect(el.querySelector('code.language-javascript .token.keyword')).toHaveTextContent('const');
  expect(el.querySelector('.moki-ui-tree')).toBeNull();
  unmount();
  expect(el).toBeEmptyDOMElement();
});
