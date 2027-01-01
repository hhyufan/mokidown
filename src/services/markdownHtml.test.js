import { expect, it, vi } from 'vitest';
import { markdownHtml, mayContainMarkdownHtml } from './markdownHtml';

/** 按源码中的唯一标记取 Monaco 光标，保留代理对和换行宽度。 */
function at(source, token, delta = 0) {
  const index = source.indexOf(token);
  expect(index).toBeGreaterThanOrEqual(0);
  const lines = source.slice(0, index + delta).split(/\r?\n/);
  return { lineNumber: lines.length, column: lines.at(-1).length + 1 };
}

/** 同时校验虚拟文档的掩码和光标路由。 */
function project(source) {
  const model = {
    /** 为虚拟模型提供带原始换行的 Markdown。 */
    getValue: () => source,
    /** 按 Monaco 的行列规范还原 UTF-16 下标，CRLF 中的回车也计入上一行。 */
    getOffsetAt: ({ lineNumber, column }) =>
      source
        .split('\n')
        .slice(0, lineNumber - 1)
        .reduce((sum, line) => sum + line.length + 1, 0) +
      column -
      1,
  };
  const html = markdownHtml(model);
  expect(html.text.length).toBe(source.length);
  expect(html.text.match(/\r\n|\n/g)).toEqual(source.match(/\r\n|\n/g));
  return {
    ...html,
    /** 预筛选不得提前排除在 HTML 标签中的真实位置。 */
    hit(token, delta) {
      const position = at(source, token, delta);
      return mayContainMarkdownHtml(model, position) && html.contains(position);
    },
  };
}

it('在文末的属性内输入大于号后仍允许请求补全', () => {
  const source = '一段 <input title="x>y';
  expect(project(source).hit('y', 1)).toBe(true);
});

it('保留多行自定义元素、表格、HTML 块、注释与孤立换行，遮蔽标签内外正文', () => {
  const source = [
    '🌸 <moki-panel data-value="a > b" open>内容</moki-panel> 正文',
    '',
    '<details>',
    '  <summary id="s">说明</summary>',
    '</details>',
    '',
    '| 示例 |',
    '| --- |',
    '| <kbd title="键">F1</kbd> |',
    '',
    '<some-element',
    '  aria-label="多行" />',
    '',
    '<!-- 注释 -->',
    '',
    '<br>',
  ].join('\r\n');
  const html = project(source);
  expect(html.hasHtml).toBe(true);
  for (const token of [
    'open',
    'moki-panel',
    '</moki',
    'summary',
    'title',
    'aria-label',
    '注释',
    '<br>',
  ]) {
    expect(html.text.indexOf(token)).toBe(source.indexOf(token));
    expect(html.hit(token, 1)).toBe(true);
  }
  for (const token of ['内容', '正文', '说明', 'F1']) {
    expect(html.text).not.toContain(token);
    expect(html.hit(token)).toBe(false);
  }
});

it('排除 Markdown 代码、文件头、数学、链接地址、转义符和自动链接', () => {
  const source = [
    '---',
    'title: <yaml-tag>',
    '---',
    '',
    '    <indented>',
    '',
    '> ~~~html',
    '> <sample>',
    '> ~~~',
    '',
    '行内 `<kbd>` 和 \\<literal>、$a<b$、<https://example.org>、<user@example.org>',
    '以及 [链接](<folder/test.md>)、x < y。',
  ].join('\n');
  expect(project(source).text.trim()).toBe('');
  expect(project(source).hasHtml).toBe(false);
});

it.each(['<', '</', '<ci', '<x-widget ', '<a href="', '文字 <foo-bar data-', '<my-el\n aria-'])(
  '未闭合标签在输入末端可以请求补全 %s',
  (source) => {
    const html = project(source + '\n后续正文');
    expect(html.hit(source, source.length)).toBe(true);
    expect(html.hit('后续正文', 1)).toBe(false);
  },
);

it('仅接受单个标签内的编辑，完整尖括号后的普通文字还给 Markdown', () => {
  const html = project('A <b>字</b> B');
  expect(
    html.containsRange({ startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 6 }),
  ).toBe(true);
  expect(
    html.containsRange({ startLineNumber: 1, startColumn: 4, endLineNumber: 1, endColumn: 8 }),
  ).toBe(false);
  expect(
    html.containsRange({ startLineNumber: 1, startColumn: 4, endLineNumber: 2, endColumn: 1 }),
  ).toBe(false);
  expect(html.hit('字')).toBe(false);
});

it('同一模型版本复用结果，标签被改成代码后丢弃旧范围', () => {
  const model = {
    getVersionId: vi.fn().mockReturnValue(1),
    getValue: vi.fn().mockReturnValue('<i>'),
  };
  const first = markdownHtml(model);
  expect(markdownHtml(model)).toBe(first);
  expect(model.getValue).toHaveBeenCalledTimes(1);
  model.getVersionId.mockReturnValue(2);
  model.getValue.mockReturnValue('`<i>`');
  expect(markdownHtml(model).hasHtml).toBe(false);
});
