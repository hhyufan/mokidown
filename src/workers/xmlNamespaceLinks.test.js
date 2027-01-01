import { expect, it } from 'vitest';
import { computeLinks } from 'monaco-editor/esm/vs/editor/common/languages/linkComputer.js';
import { excludeXmlNamespaces } from './xmlNamespaceLinks';

/** 用 Monaco 原生识别器产生的行列范围检查 CRLF 和同址多次引用。 */
function linksIn(source) {
  const lines = source.split('\r\n');
  const model = {
    /** 返回原始文档供属性解析。 */
    getValue: () => source,
    /** 模拟 Monaco 的逻辑行计数。 */
    getLineCount: () => lines.length,
    /** 将一基行号换算为数组下标。 */
    getLineContent: (number) => lines[number - 1],
    /** 将行列转为包含双字符换行的绝对偏移。 */
    offsetAt: ({ lineNumber, column }) =>
      lines.slice(0, lineNumber - 1).reduce((offset, line) => offset + line.length + 2, column - 1),
  };
  return excludeXmlNamespaces(model, computeLinks(model)).map((item) => item.range.startLineNumber);
}

it('XAML 中只排除命名空间属性，保留相同 URL 在链接、注释、CDATA 和正文中的引用', () => {
  const url = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  expect(linksIn([
    '<Window xmlns="' + url + '"',
    "  xmlns:mc = '" + url + "'",
    '  xmlns:another =',
    '    "' + url + '"',
    '  xmlnsOther="' + url + '">',
    '<Hyperlink NavigateUri="' + url + '"/>',
    '<!-- xmlns="' + url + '" -->',
    '<![CDATA[xmlns="' + url + '"]]> ',
    '正文 ' + url,
    '</Window>',
  ].join('\r\n'))).toEqual([5, 6, 7, 8, 9]);
});

it('非 XML 网址仍按 Monaco 的原有规则识别', () => {
  expect(linksIn('https://example.org/one\r\nhttps://example.org/two')).toEqual([1, 2]);
});
