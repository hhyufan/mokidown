import { expect, it } from 'vitest';
import {
  markdownFoldAnchors,
  markdownFoldingRanges,
  parseMarkdownAnalysis,
  parseMarkdownBlocks,
} from './markdownSections';

it.each(['\n', '\r\n'])('文档属性不产生虚假标题、任务或引用，保留原始行号和偏移 (%j)', eol => {
  const source = [
    '---', '# 注释', 'title: 周记', 'items:', '  - [ ] 计划', '[doc]: hidden.md', '---',
    '# 正文', '[doc]', '',
  ].join(eol);
  const { blocks, folds } = parseMarkdownAnalysis(source);
  expect(blocks.map((item) => item.type)).toEqual(['code', 'heading', 'paragraph']);
  expect(blocks[1].position.start).toMatchObject({ line: 8, column: 1, offset: source.indexOf('# 正文') });
  expect(blocks[2].children[0].type).toBe('text');
  expect(folds).toContainEqual({ kind: 'code_block', start: 1, end: 7 });
});

it.each([
  '---\n标题\n---',
  '---\n正文\n\n---',
  '---\ntitle: 未结束',
  '前言\n\n---\ntitle: 普通正文\n---',
  '+++\n普通文本\n+++',
])('只有文首闭合且带键值的分隔区才作为文档属性 %j', (markdown) => {
  expect(parseMarkdownBlocks(markdown).some((item) => item.data?.mokiFrontmatter)).toBe(false);
});

it.each(['\n', '\r\n'])('后台共用语法树时保留源码折叠位置和预览的 HTML 拆分规则 (%j)', eol => {
  const source = [
    '# 章节', '', '<div>标题</div>', '## 段落', '', '- 项目', '  - 子项', '',
    '~~~js', 'const value = 1', '~~~', '', '# 最后', '正文', '',
  ].join(eol);
  const { blocks, folds } = parseMarkdownAnalysis(source);
  expect(blocks).toEqual(parseMarkdownBlocks(source));
  expect(folds).toEqual(markdownFoldingRanges(source));
  expect(folds).toContainEqual({ kind: 'heading', start: 4, end: 12 });
  expect(folds).toContainEqual({ kind: 'heading', start: 13, end: 15 });
  expect(folds).toContainEqual({ kind: 'code_block', start: 9, end: 11 });
  expect(folds).toContainEqual({ kind: 'list_item', start: 6, end: 7 });
});

it.each(['\n', '\r\n', '\r'])('完整 HTML 后紧跟的同级标题独立折叠，保留 HTML 内部的原文 (%j)', (eol) => {
  const source = [
    '# A', '', '<div>说明</div>', '# B', '', 'B 的正文', '',
    '# C', '', '<pre>', '# 示例', '</pre>', '',
  ].join(eol);
  const expected = [
    { kind: 'heading', start: 1, end: 3 },
    { kind: 'heading', start: 4, end: 7 },
    { kind: 'heading', start: 8, end: 13 },
  ];
  expect(parseMarkdownAnalysis(source).folds).toEqual(expected);
  expect(markdownFoldingRanges(source)).toEqual(expected);
  expect(markdownFoldAnchors(source)).toEqual(expected);
});
