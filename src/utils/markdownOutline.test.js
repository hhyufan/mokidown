import { expect, it } from 'vitest';
import {
  extractItems,
  outlineRows,
  remapOutlineCollapse,
  resolveOutlineItem,
} from './markdownOutline';

it('编辑前文后按章节和列表的身份迁移折叠，展开父级后保留原列表的折叠', () => {
  const original = '# 章节\n- 分支\n  - 子项\n# 末尾';
  const before = extractItems(original);
  const after = extractItems('# 前言\n## 说明\n' + original);
  const collapsed = remapOutlineCollapse(before, after, { 0: true, 1: true });
  expect(collapsed).toEqual({ 2: true, 3: true });
  /** 提取大纲中应对用户可见的标题。 */
  const visible = (state) =>
    outlineRows(after, state)
      .filter((row) => !row.hidden)
      .map((row) => row.item.text);
  expect(visible(collapsed)).toEqual(['前言', '说明', '章节', '末尾']);
  expect(visible({ 3: true })).toEqual(['前言', '说明', '章节', '分支', '末尾']);
  expect(remapOutlineCollapse(after, before, collapsed)).toEqual({ 0: true, 1: true });
});

it('新旧大纲任一版本中有歧义的分支不迁移，失去子项的标题也不保留折叠', () => {
  const single = extractItems('# 同名\n## 甲\n# 唯一\n## 丙');
  const repeated = extractItems('# 同名\n## 甲\n# 同名\n## 乙\n# 唯一\n## 丙');
  expect(remapOutlineCollapse(single, repeated, { 0: true, 2: true })).toEqual({ 4: true });
  expect(remapOutlineCollapse(repeated, single, { 0: true, 4: true })).toEqual({ 2: true });
  const shifted = extractItems('# 新增\n# 同名\n## 甲\n# 同名\n## 乙\n# 唯一');
  expect(remapOutlineCollapse(repeated, shifted, { 2: true, 4: true })).toEqual({});
});

it('同名的不同级标题、列表和不同缩进互不串用，任务状态变化不影响所属分支', () => {
  const source = '# 相同\n## 相同\n- [ ] 相同\n  - 相同\n    - 叶子';
  const before = extractItems(source);
  const after = extractItems('# 开始\n' + source.replace('[ ]', '[x]'));
  expect(remapOutlineCollapse(before, after, { 1: true, 2: true, 3: true })).toEqual({
    2: true,
    3: true,
    4: true,
  });
});

it('只修改正文且大纲位置完全不变时，保留原先折叠的同名章节', () => {
  const source = '# 同名\n## 甲\n正文\n# 同名\n## 乙';
  const original = extractItems(source);
  const updated = extractItems(source.replace('正文', '修改正文'));
  const state = { 2: true };
  expect(remapOutlineCollapse(original, updated, state)).toBe(state);
  expect(remapOutlineCollapse(original, extractItems('\n' + source), state)).toEqual({});
});

it('大纲刷新后按类型、级别和同名顺序定位，不跳到已经消失或有歧义的目标', () => {
  const before = extractItems('# 标题\n- 标题\n## 标题\n# 标题');
  const after = extractItems('# 新章节\n# 标题\n- 标题\n## 标题\n# 标题');
  expect(resolveOutlineItem(before[3], before, before)).toBe(before[3]);
  expect(resolveOutlineItem(before[3], before, after)).toBe(after[4]);
  expect(resolveOutlineItem(before[1], before, after)).toBe(after[2]);
  expect(resolveOutlineItem(before[2], before, after)).toBe(after[3]);
  expect(resolveOutlineItem(before[3], before, after.slice(0, -1))).toBeNull();
  expect(resolveOutlineItem(before[1], before, [])).toBeNull();
});

it('extracts headings and lists with the same line numbers while skipping fenced code', () => {
  expect(extractItems('# One\n- item\n```js\n# code\n```\n## Two\n1) ordered')).toEqual([
    { type: 'heading', level: 1, text: 'One', line: 1 },
    { type: 'list-unordered', indent: 0, text: 'item', line: 2, parentLevel: 1 },
    { type: 'heading', level: 2, text: 'Two', line: 6 },
    { type: 'list-ordered', indent: 0, order: 1, text: 'ordered', line: 7, parentLevel: 2 },
  ]);
});

it('hides descendants across long lists without affecting a sibling branch', () => {
  const items = extractItems('# One\n## Child\n' + '- item\n'.repeat(10000) + '# Two\n- visible');
  const rows = outlineRows(items, { 0: true });
  expect(rows[0].hidden).toBe(false);
  expect(rows.slice(1, -2).every((row) => row.hidden)).toBe(true);
  expect(rows.slice(-2).every((row) => !row.hidden)).toBe(true);
  expect(rows[0].canCollapse).toBe(true);
  expect(rows.at(-1).canCollapse).toBe(false);
}, 30000);

it('preserves nested collapse state when a higher heading is expanded', () => {
  const rows = outlineRows(extractItems('# A\n## B\n- nested\n## C\n- sibling'), { 1: true });
  expect(rows.map((row) => row.hidden)).toEqual([false, false, true, false, false]);
});

it('recognises HTML headings alongside Markdown ones', () => {
  expect(extractItems('<h1>One</h1>\n## Two\n<h3 align="center">Three</h3>')).toEqual([
    { type: 'heading', level: 1, text: 'One', line: 1 },
    { type: 'heading', level: 2, text: 'Two', line: 2 },
    { type: 'heading', level: 3, text: 'Three', line: 3 },
  ]);
});

it('reads HTML heading text through inline tags and line breaks, reporting the start line', () => {
  expect(extractItems('<h2><em>Fancy</em> title</h2>')).toEqual([
    { type: 'heading', level: 2, text: 'Fancy title', line: 1 },
  ]);
  expect(extractItems('<h1>\n  Split title\n</h1>\n- item')).toEqual([
    { type: 'heading', level: 1, text: 'Split title', line: 1 },
    { type: 'list-unordered', indent: 0, text: 'item', line: 4, parentLevel: 1 },
  ]);
});

it('never lets an unclosed HTML heading swallow the content below it', () => {
  expect(extractItems('<h2>Loose heading\n\n- item')).toEqual([
    { type: 'heading', level: 2, text: 'Loose heading', line: 1 },
    { type: 'list-unordered', indent: 0, text: 'item', line: 3, parentLevel: 2 },
  ]);
});

it('ignores HTML headings inside fenced code', () => {
  expect(extractItems('```html\n<h1>Not a heading</h1>\n```\n<h2>Real</h2>')).toEqual([
    { type: 'heading', level: 2, text: 'Real', line: 4 },
  ]);
});

it('keeps link text but drops the URL so outline labels match what is rendered', () => {
  expect(
    extractItems('* [功能文档](docs/Function/README.md) · [语言服务](docs/语言服务.md)'),
  ).toEqual([
    {
      type: 'list-unordered',
      indent: 0,
      text: '功能文档 · 语言服务',
      line: 1,
      parentLevel: 0,
    },
  ]);
  expect(extractItems('# [标题](docs/a.md)')).toEqual([
    { type: 'heading', level: 1, text: '标题', line: 1 },
  ]);
  expect(extractItems('- ![图](a.png) 说明')).toEqual([
    { type: 'list-unordered', indent: 0, text: '图 说明', line: 1, parentLevel: 0 },
  ]);
  expect(extractItems('1. [指南][ref] 与 `代码`')).toEqual([
    { type: 'list-ordered', indent: 0, order: 1, text: '指南 与 代码', line: 1, parentLevel: 0 },
  ]);
});
