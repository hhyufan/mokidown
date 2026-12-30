import { expect, it } from 'vitest';
import { parseMarkdownAnalysis } from '../components/editor/markdownSections';
import { shouldAnalyzeInWorker } from '../utils/markdownSize';
import { extractItems } from '../utils/markdownOutline';
import { plainTextAnalysis, textPreviewPlan } from './textPreviewPlan';

const paragraph = '这是纯文本。\n\n';

it.each(['\n', '\r\n'])('长文扫描与完整分析的正文位置、折叠和标题一致 %j', (newline) => {
  const source = (
    '# text-1.md  长文  \n## 章节\n第一段   \n\n' +
    paragraph.repeat(128) +
    '## 第 2 章\n\n### 小节\n\nHello world.\n\n# 末节\n'
  ).replaceAll('\n', newline);
  const { blocks, folds } = parseMarkdownAnalysis(source);
  expect(plainTextAnalysis(source)).toEqual({
    preview: textPreviewPlan(source, blocks),
    outline: extractItems(source, blocks),
    folds,
  });
});

it.each([
  '1. 编号',
  '1.',
  'WWW.moki.test',
  '首行\n续行',
  'a\r尾行',
  '## 空 #',
  ' 缩进',
  '---',
  'a &amp; b',
  'x@y.org',
  '~~删除~~',
  '标题\n===',
  '<aside>',
  'A  \nB',
])('保守回退到完整 Markdown 解析 %s', (text) => {
  expect(plainTextAnalysis(paragraph.repeat(128) + text)).toBeNull();
});

/** 根据 Markdown 测试文本生成行级预览计划。 */
function plan(source) {
  return textPreviewPlan(source, parseMarkdownAnalysis(source).blocks);
}

it('只为确实需要的长文或密集文档启动后台分析', () => {
  expect(shouldAnalyzeInWorker('文'.repeat(200_000))).toBe(false);
  expect(shouldAnalyzeInWorker('文'.repeat(200_001))).toBe(true);
  expect(shouldAnalyzeInWorker('文'.repeat(32_000) + '\n'.repeat(999))).toBe(false);
  expect(shouldAnalyzeInWorker('文'.repeat(32_000) + '\n'.repeat(1_000))).toBe(true);
  expect(plan(paragraph.repeat(127))).toBeNull();
});

it('使用原文偏移，保留 CRLF、代理对、标题深度和跨段折叠边界', () => {
  const source = (
    '# 第一节 🌿\n\n内容\n\n## 子节\n\n' +
    paragraph.repeat(128) +
    '# 第二节'
  ).replaceAll('\n', '\r\n');
  const rows = plan(source);
  expect(rows).toHaveLength(132);
  expect(rows[0]).toMatchObject({ line: 1, level: 1, fold: 131 });
  expect(rows[2]).toMatchObject({ line: 5, level: 2, fold: 131 });
  expect(rows.at(-1).fold).toBeUndefined();
  expect(rows.slice(0, 4).map(({ from, to }) => source.slice(from, to))).toEqual([
    '第一节 🌿',
    '内容',
    '子节',
    '这是纯文本。',
  ]);
});

it.each([
  '[链接](https://example.com)',
  '<b>内容</b>',
  '一行\n续行',
  '- [ ] 任务',
  '**[链接](https://example.com)**',
  '**<span>标签</span>**',
  '~~一行\n两行~~',
  '*$a+b$*',
  '一行 `断\n行`',
  'AT&amp;T',
  '\\*转义',
  '$x+y$',
  '![图片](a.png)',
  '标题\n====',
])('混合内容交回标准解析流程，保留 Markdown 语义与清理规则 %s', (fragment) => {
  expect(plan(paragraph.repeat(128) + fragment)).toBeNull();
});
