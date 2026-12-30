import { describe, expect, it } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeInlineCodeTextColor from './rehypeInlineCodeTextColor';

/** 将 Markdown 转成 HTML 语法树以核对代码与文字颜色边界。 */
function renderHast(markdown) {
  const processor = unified()
    .use(remarkParse)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeInlineCodeTextColor);
  return processor.runSync(processor.parse(markdown));
}

describe('rehypeInlineCodeTextColor', () => {
  it('inverts dyed runs wrapping inline code and adds matching bridges on both edges', () => {
    const tree = renderHast(
      '<span class="moki-text-color" data-moki-color="#ef4444" style="--moki-color:#ef4444">前文 `inline_code` 后文</span>',
    );
    const paragraph = tree.children[0];
    expect(paragraph.children.map((node) => node.tagName)).toEqual(['span', 'code', 'span']);
    const code = paragraph.children[1];
    expect(code.children.map((node) => node.properties?.className)).toEqual([
      ['moki-code-dye-bridge', 'moki-code-dye-bridge--start'],
      ['moki-text-color'],
      ['moki-code-dye-bridge', 'moki-code-dye-bridge--end'],
    ]);
    expect(code.children[1].children[0].value).toBe('inline_code');
  });

  it('merges adjacent inline code segments when only the right half is dyed', () => {
    const tree = renderHast(
      '`inline`<span class="moki-text-color" data-moki-color="#ef4444">`_code`</span>',
    );
    const paragraph = tree.children[0];
    expect(paragraph.children).toHaveLength(1);
    const code = paragraph.children[0];
    expect(code.tagName).toBe('code');
    expect(code.children).toHaveLength(2);
    expect(code.children[0]).toMatchObject({ type: 'text', value: 'inline' });
    expect(code.children[1].tagName).toBe('span');
    expect(code.children[1].children[0]).toMatchObject({ type: 'text', value: '_code' });
  });

  it('bridges only the matching edge when the right half of inline code and trailing text are dyed', () => {
    const tree = renderHast(
      '`inline`<span class="moki-text-color" data-moki-color="#ef4444">`_code` 后文</span>',
    );
    const paragraph = tree.children[0];
    expect(paragraph.children.map((node) => node.tagName)).toEqual(['code', 'span']);
    const code = paragraph.children[0];
    expect(code.children).toHaveLength(3);
    expect(code.children[0]).toMatchObject({ type: 'text', value: 'inline' });
    expect(code.children[1].properties?.className).toEqual(['moki-text-color']);
    expect(code.children[2].properties?.className).toEqual([
      'moki-code-dye-bridge',
      'moki-code-dye-bridge--end',
    ]);
  });

  it('does not bridge edges when adjacent dye colors differ', () => {
    const tree = renderHast(
      '<span class="moki-text-color" data-moki-color="#ef4444">前文 </span><span class="moki-text-color" data-moki-color="#22c55e">`code`</span>',
    );
    const paragraph = tree.children[0];
    expect(paragraph.children.map((node) => node.tagName)).toEqual(['span', 'code']);
    expect(paragraph.children[1].children).toHaveLength(1);
  });
});
