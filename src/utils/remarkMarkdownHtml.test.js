import { describe, expect, it, vi } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import remarkMarkdownHtml from './remarkMarkdownHtml';

/** 解析混合 HTML 的 Markdown 文档。 */
const parse = (text) => {
  const processor = unified().use(remarkParse).use(remarkMath).use(remarkMarkdownHtml);
  return processor.runSync(processor.parse(text), text);
};

describe('HTML and Markdown boundaries', () => {
  it('连续 HTML 块只重解析一次末尾的 Markdown', () => {
    const processor = unified().use(remarkParse).use(remarkMarkdownHtml);
    const rows = Array.from({ length: 800 }, (_, index) => `<div>段落 ${index}</div>`);
    const text = [...rows, '# 结尾'].join('\n');
    const tree = processor.parse(text);
    // 记录实际解析的文本，避免用绝对耗时作断言。
    const parseSuffix = vi.spyOn(processor, 'parse');
    const { children } = processor.runSync(tree, text);
    expect(parseSuffix.mock.calls).toEqual([['# 结尾']]);
    expect(children.slice(0, -1).map((node) => node.value)).toEqual(rows);
    expect(children.at(-1)).toMatchObject({
      type: 'heading',
      position: { start: { line: 801, column: 1, offset: text.indexOf('#') } },
    });
  });

  it('保留引用和列表中跨行 HTML、换行及强调标记的原文坐标', () => {
    const lines = ['<div>😀</div>', '<p>二</p>  ', '<section>', '# 内部', '</section>', '<br>', '**外部** _正文_'];
    for (const quote of [true, false]) {
      const text = lines.map((line, index) => (quote ? '> ' : index ? '  ' : '- ') + line).join('\r\n');
      const outer = parse(text).children[0];
      const blocks = quote ? outer.children : outer.children[0].children;
      expect(blocks.map((node) => node.type)).toEqual(['html', 'html', 'html', 'paragraph', 'paragraph']);
      expect(blocks[2].value).toBe('<section>\r\n# 内部\r\n</section>');
      expect(blocks[2].position).toEqual({
        start: { line: 3, column: 3, offset: text.indexOf('<section>') },
        end: { line: 5, column: 13, offset: text.indexOf('</section>') + 10 },
      });
      expect(blocks[3].children).toEqual([]);
      const markers = blocks[4].children.filter((node) => node.type !== 'text');
      expect(markers.map(({ position }) => text.slice(position.start.offset, position.end.offset)))
        .toEqual(['**外部**', '_正文_']);
    }
  });

  it('不吞掉行内标记、缩进代码或未闭合容器内的文本', () => {
    /** 取得 HTML 区域之后的节点以核对源位置。 */
    const afterHtml = (suffix) => parse(`<div>一</div>\n<p>二</p>\n${suffix}`).children.slice(2);
    const [inline, heading] = afterHtml('<span>**加粗**</span>\n# 后文');
    expect(inline.type).toBe('paragraph');
    expect(inline.children.map((node) => node.type)).toEqual(['html', 'strong', 'html']);
    expect(heading.type).toBe('heading');
    expect(afterHtml('    <div>示例</div>\n# 后文')[0]).toMatchObject({ type: 'code', value: '<div>示例</div>' });
    expect(afterHtml('<div>\n# 内部')).toMatchObject([{ type: 'html', value: '<div>\n# 内部' }]);
  });

  it('separates complete HTML fragments, comments and void tags from following Markdown', () => {
    for (const html of ['<br><br />', '<div title="a > b">标签</div>', '<!-- 注释 -->', '<img src="x">', '<span>标签</span>']) {
      const tree = parse(`${html}\n# 标题\n\n<br>\n$$\nx^2\n$$`);
      expect(tree.children.slice(1).map((node) => node.type)).toEqual(['heading', 'paragraph', 'math']);
      if (tree.children[0].type === 'html') expect(tree.children[0].value).toBe(html);
    }
  });
  it('preserves Markdown-like text in raw HTML and code, including raw-text tags', () => {
    for (const html of ['<div>\n# 内部\n</div>', '<pre>\n<br>\n# 内部\n</pre>', '<script>"<div>";</script>']) {
      const tree = parse(`${html}\n# 外部`);
      expect(tree.children.map((node) => node.type)).toEqual(['html', 'heading']);
      expect(tree.children[0].value).toBe(html);
    }
    expect(parse('<div>\n# 未闭合').children[0].type).toBe('html');
    expect(parse('```html\n<br>\n# 源码\n```').children[0].type).toBe('code');
  });
  it('handles block quotes and inline line breaks without consuming content', () => {
    const tree = parse('> <br>\n> # 标题\n\n前<br>后');
    expect(tree.children[0].children.map((node) => node.type)).toEqual(['paragraph', 'heading']);
    expect(tree.children[1].children.map((node) => node.type)).toEqual(['text', 'break', 'text']);
  });
  it('retains source offsets for emphasis markers after reparsing, including quotes and CRLF', () => {
    for (const text of ['<br>\n**加粗** _斜体_', '> <br>\r\n> **加粗** _斜体_']) {
      const tree = parse(text);
      const parent = tree.children.at(-1).type === 'blockquote' ? tree.children[0].children.at(-1) : tree.children.at(-1);
      for (const node of parent.children.filter((node) => ['strong', 'emphasis'].includes(node.type))) {
        expect(text[node.position.start.offset]).toBe(node.type === 'strong' ? '*' : '_');
      }
    }
  });
});

describe('editing paragraphs and block boundaries', () => {
  /** 模拟对嵌套 HTML 内容的编辑。 */
  const edit = (text) => {
    const processor = unified().use(remarkParse).use(remarkMath).use(remarkMarkdownHtml, { editing: true });
    return processor.runSync(processor.parse(text), text);
  };
  it('仅配对同一层完整的折叠标签，保留空行、头尾标记和嵌套正文的原始坐标', () => {
    const text = '<DETAILS open>\n<summary>外层</summary>\n\n<details>\n\n<summary>内层</summary>\n\n正文\n\n</details>\n\n</DETAILS>\n\n后文';
    const [outer, end] = edit(text).children;
    expect(outer).toMatchObject({
      type: 'mokiDetails', value: '<DETAILS open>\n<summary>外层</summary>', closing: '</DETAILS>',
      children: [{ type: 'mokiDetails', value: '<details>\n\n<summary>内层</summary>', children: [{ type: 'paragraph' }] }],
    });
    expect(outer.children[0].children[0].position.start.offset).toBe(text.indexOf('正文'));
    expect(end.type).toBe('paragraph');
  });
  it('代码围栏、引用内部的结束标签与不完整的 HTML 不会吞掉后文', () => {
    const text = '<details>\n<summary>例子</summary>\n\n```html\n</details>\n```\n\n> </details>\n\n后文';
    expect(edit(text).children.map((node) => node.type)).toEqual(['mokiHtmlBlock', 'code', 'blockquote', 'paragraph']);
    expect(edit('<details><summary>短例</summary>正文</details>').children[0].type).toBe('mokiHtmlBlock');
  });
  it('保留注释和原始文本结束行的空格及相邻块的编辑边界', () => {
    const text = '<div>开头</div>\n<!-- 注释 -->  \n<script>"<b>"</script>  \n<br>\n# 标题';
    const nodes = edit(text).children;
    expect(nodes.map((node) => node.type)).toEqual(['mokiHtmlBlock', 'mokiHtmlBlock', 'mokiHtmlBlock', 'paragraph', 'heading']);
    expect(nodes[1].value).toBe('<!-- 注释 -->  ');
    expect(nodes[2].value).toBe('<script>"<b>"</script>  ');
    expect(nodes[3].children).toEqual([]);
    expect(nodes[4].position.start.offset).toBe(text.indexOf('#'));
  });
  it('does not turn required separators into empty paragraphs, but preserves additional blank lines', () => {
    expect(edit('A\n\nB\n').children.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
    const extra = edit('A\n\n\nB\n');
    expect(extra.children).toHaveLength(3);
    expect(extra.children[1].children).toEqual([]);
    const html = '<p align="center">\n<img src="image.png" />\n</p>';
    expect(edit(`${html}\n\n## 功能\n`).children.map((node) => node.type)).toEqual(['mokiHtmlBlock', 'heading']);
    expect(edit(`${html}\n\n\n## 功能\n`).children.map((node) => node.type)).toEqual(['mokiHtmlBlock', 'paragraph', 'heading']);
  });
  it('keeps HTML and fenced code contents intact, including their internal blank lines', () => {
    const source = '<pre>\n\n# raw\n</pre>\n\n```text\n\n# code\n\n```\n';
    const nodes = edit(source).children;
    expect(nodes.map((node) => node.type)).toEqual(['mokiHtmlBlock', 'code']);
    expect(nodes[0].value).toBe('<pre>\n\n# raw\n</pre>');
    expect(nodes[1].value).toBe('\n# code\n');
  });
  it('preserves leading, trailing and quoted empty paragraphs, including CRLF source', () => {
    const root = edit('\r\nA\r\n\r\n\r\n');
    expect(root.children).toHaveLength(4);
    expect(root.children[0].children).toEqual([]);
    expect(root.children[2].children).toEqual([]);
    const quote = edit('> A\n>\n>\n> B').children[0];
    expect(quote.children).toHaveLength(3);
    expect(quote.children[1].children).toEqual([]);
  });
});
