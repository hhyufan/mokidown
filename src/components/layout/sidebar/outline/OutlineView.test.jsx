import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import OutlineView from './OutlineView';

afterEach(cleanup);

it.each([0, 300])('在原文前插入标题后折叠跟随原章节，换文档时清空（额外 %i 行）', (count) => {
  const source = '# 原章节\n## 原子节\n# 尾章\n' + '- 条目\n'.repeat(count);
  const updated = '# 新章节\n## 新子节\n' + source;
  const view = render(<OutlineView activeTabId="a" content={source} />);
  /** 切换大纲节点的展开状态。 */
  const toggle = (title) =>
    view.getByText(title).closest('.outline__item').querySelector('.outline__toggle');
  fireEvent.click(toggle('原章节'));
  expect(toggle('原章节')).toHaveAttribute('aria-expanded', 'false');
  view.rerender(<OutlineView activeTabId="a" content={updated} />);
  expect(toggle('新章节')).toHaveAttribute('aria-expanded', 'true');
  expect(toggle('原章节')).toHaveAttribute('aria-expanded', 'false');
  view.rerender(<OutlineView activeTabId="a" content={source} />);
  expect(toggle('原章节')).toHaveAttribute('aria-expanded', 'false');
  view.rerender(<OutlineView activeTabId="b" content={source} />);
  expect(toggle('原章节')).toHaveAttribute('aria-expanded', 'true');
});

it('重名导致折叠归属不明时清除旧状态，后续删除重名项也不重新折叠', () => {
  const source = '# 同名\n## 甲';
  const view = render(<OutlineView activeTabId="a" content={source} />);
  /** 判断大纲节点是否已经收起。 */
  const closed = () => view.container.querySelectorAll('.outline__toggle[aria-expanded="false"]');
  fireEvent.click(view.container.querySelector('.outline__toggle'));
  expect(closed()).toHaveLength(1);
  view.rerender(<OutlineView activeTabId="a" content={source + '\n# 同名\n## 乙'} />);
  expect(closed()).toHaveLength(0);
  view.rerender(<OutlineView activeTabId="a" content={source} />);
  expect(closed()).toHaveLength(0);
});
