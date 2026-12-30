import { expect, it } from 'vitest';
import { parseMarkdownAnalysis } from '../components/editor/markdownSections';
import { textPreviewPlan, parseParagraphEdit } from '../workers/textPreviewPlan';
import { findParagraphEdit, patchParagraph } from './markdownParagraphEdit';

const original =
  '# 测试\r\n\r\n' + '保存 **正文** 和 `a`。\r\n\r\n'.repeat(143) + '## 结尾\r\n末行';
/** 把测试 Markdown 解析成段落编辑所需的语法树。 */
const parse = (source) => textPreviewPlan(source, parseMarkdownAnalysis(source).blocks);
const rows = parse(original);

it('保留原始行尾空格时仍可按段落更新，插入软换行则退回全文', () => {
  const before = '单行文本  \r\n\r\n'.repeat(128);
  const plan = parse(before);
  const after = before.replace('单行文本', '修改后的文字');
  const delta = findParagraphEdit(before, after, plan);
  expect(delta).toMatchObject({ line: 1, from: 0, to: 6 });
  expect(findParagraphEdit(before, before.replace('文本', '文\n本'), plan)).toBeNull();
});

it.each(['只剩文字', '新 🌙 *内容*', '多一个 **字符** 和 `中文`', '更多保存 **正文** 和 `a`。'])(
  '局部替换 %s 和重新解析的结果相同',
  (text) => {
    const row = rows[42];
    const source = original.slice(0, row.from) + text + original.slice(row.to);
    const delta = findParagraphEdit(original, source, rows);
    expect(delta.index).toBe(42);
    const updated = patchParagraph(rows, delta.index, parseParagraphEdit(text, delta));
    expect(updated).toEqual(parse(source));
    expect(updated[40]).toBe(rows[40]);
    expect(updated[44].parts).toBe(rows[44].parts);
  },
);

it.each([
  '- 列表',
  '# 标题',
  '   缩进',
  '\n换行',
  '[链接](url)',
  '![图](a.png)',
  '',
  '> 引用',
  '$x$',
  '~~~js',
])('结构变化 %s 交给全文分析', (text) => {
  const row = rows[9];
  const source = original.slice(0, row.from) + text + original.slice(row.to);
  const edit = findParagraphEdit(original, source, rows);
  expect(edit && parseParagraphEdit(text, edit)).toBeNull();
});

it('不合并多个段落、标题或紧挨上一个块的修改', () => {
  for (const source of [
    original.replaceAll('保存', '编辑'),
    original.replace('测试', '新标题'),
    original + 'a',
  ]) {
    expect(findParagraphEdit(original, source, rows)).toBeNull();
  }
});
