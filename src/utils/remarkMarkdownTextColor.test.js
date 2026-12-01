import { describe, expect, it } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMarkdownTextColor, {
  parseTextColorMark,
  parseTextColorOpenTag,
} from './remarkMarkdownTextColor';

describe('remarkMarkdownTextColor', () => {
  it('recognizes canonical moki-text-color spans and simple color-only spans', () => {
    expect(
      parseTextColorOpenTag(
        '<span class="moki-text-color" data-moki-color="#ef4444" style="--moki-color:#ef4444">',
      ),
    ).toBe('#ef4444');
    expect(parseTextColorOpenTag('<span style="color: red">')).toBe('#ef4444');
    expect(parseTextColorOpenTag('<span style="color: #4091ff80;">')).toBe('#4091ff80');
    expect(parseTextColorOpenTag('<span style="color: red; padding: 8px">')).toBeNull();
    expect(parseTextColorOpenTag('<div style="color: red">')).toBeNull();
    expect(
      parseTextColorMark(
        '<span class="moki-text-color" data-moki-color="#ef4444" data-moki-mark-index="1">',
      ),
    ).toEqual({ color: '#ef4444', noteMarkIndex: '1' });
  });

  it('parses paired inline color spans with nested markdown formatting into mokiTextColor nodes', () => {
    const processor = unified().use(remarkParse).use(remarkMarkdownTextColor);
    const tree = processor.runSync(
      processor.parse(
        'Before <span class="moki-text-color" data-moki-color="#4091ff" style="--moki-color:#4091ff">hello **bold**</span> after',
      ),
    );
    const paragraph = tree.children[0];
    expect(paragraph.children).toHaveLength(3);
    expect(paragraph.children[0]).toMatchObject({ type: 'text', value: 'Before ' });
    expect(paragraph.children[1]).toMatchObject({
      type: 'mokiTextColor',
      color: '#4091ff',
    });
    expect(paragraph.children[1].children).toHaveLength(2);
    expect(paragraph.children[1].children[0]).toMatchObject({ type: 'text', value: 'hello ' });
    expect(paragraph.children[1].children[1]).toMatchObject({ type: 'strong' });
    expect(paragraph.children[2]).toMatchObject({ type: 'text', value: ' after' });
  });

  it('matches balanced nested spans without closing prematurely', () => {
    const processor = unified().use(remarkParse).use(remarkMarkdownTextColor);
    const tree = processor.runSync(
      processor.parse(
        '<span data-moki-color="#22c55e">outer <span>inner</span> tail</span>',
      ),
    );
    const colorNode = tree.children[0].children[0];
    expect(colorNode.type).toBe('mokiTextColor');
    expect(colorNode.color).toBe('#22c55e');
    expect(colorNode.children.map((node) => node.value || node.type)).toEqual([
      'outer ',
      '<span>',
      'inner',
      '</span>',
      ' tail',
    ]);
  });
});
