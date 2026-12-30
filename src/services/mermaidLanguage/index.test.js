import { describe, expect, it } from 'vitest';
import { diagrams } from '../../../tests/fixtures/mermaid-diagrams.mjs';
import { getFileLanguage } from '@utils/fileLanguage';
import { completeMermaid, highlightMermaid, prepareMermaid } from './index';

const config = '---\r\ntitle: 中文😀\r\nconfig:\r\n  theme: dark\r\n---\r\n';
/** 提取 Mermaid 补全项的显示名称以断言候选集合。 */
const labels = (source, offset) => completeMermaid(source, offset).items.map(item => item.label);

// 和编辑器一样按源码加载语法。单独运行某个图表时，也不依赖前一个用例预先注册语言。
describe('Mermaid language registry', () => {
  it('identifies independent Mermaid documents', () => {
    expect(getFileLanguage('one.MMD')).toBe('mermaid');
    expect(getFileLanguage('two.mermaid')).toBe('mermaid');
    expect(getFileLanguage('three.md')).toBe('markdown');
  });

  it('highlights the recognizable parts of a mistyped diagram header', async () => {
    await prepareMermaid(['info']);
    expect(highlightMermaid('info3')).toEqual([
      { from: 0, to: 4, kind: 'keyword' },
      { from: 4, to: 5, kind: 'number' },
    ]);
  });

  it.each(Object.entries(diagrams))('exposes %s with valid non-overlapping highlight and completion ranges', async (_, source) => {
    await prepareMermaid([source]);
    const header = source.split(/\s/)[0];
    expect(labels('')).toContain(header);
    expect(labels(header.slice(0, -1))).toContain(header);
    const spans = highlightMermaid(source);
    expect(spans[0]).toMatchObject({ from: 0, kind: 'keyword' });
    let end = 0;
    for (const { from, to } of spans) {
      expect(from).toBeGreaterThanOrEqual(end);
      expect(to).toBeGreaterThan(from);
      expect(to).toBeLessThanOrEqual(source.length);
      end = to;
    }
    for (const line of new Set([source + '\n', header + ' ', header + '\n'])) {
      const { items } = completeMermaid(line);
      expect(new Set(items.map(item => item.label)).size).toBe(items.length);
      for (const item of items) {
        expect(item.insertText).toBeTypeOf('string');
        expect(item.from).toBeGreaterThanOrEqual(0);
        expect(item.to).toBe(line.length);
      }
    }
  });

  it('honors YAML, directives and comments before the diagram, preserving UTF-16 offsets', async () => {
    const source = config + '%%{init: {"theme":"base"}}%%\r\n%% note\r\ngitGraph\r\nbranch ui\r\ncheckout u';
    await prepareMermaid([config + 'flowchart TD', source]);
    const spans = highlightMermaid(source);
    const words = spans.map(({ from, to }) => source.slice(from, to));
    expect(words).toContain('theme');
    expect(words).toContain('gitGraph');
    expect(labels(source, source.indexOf('theme') + 2)).toContain('theme');
    expect(labels('---\nconfig:\n  th')).toContain('theme');
    expect(completeMermaid(source).items).toContainEqual(expect.objectContaining({
      label: 'ui', from: source.length - 1, to: source.length,
    }));
    expect(labels('%% private')).toEqual([]);
    expect(labels('%% private\nfl')).toEqual(['flowchart', 'flowchart-elk']);
    expect(labels(source + '\r\n%% branch ')).toEqual([]);
  });

  it('completes the current word in context without destroying adjacent text', async () => {
    await prepareMermaid(['info', 'json', 'yaml', 'flowchart TD', 'gitGraph']);
    const source = '%% 🎨\nflowcha LR\n A --> B';
    const { items } = completeMermaid(source, source.indexOf('cha'));
    const { from, to, insertText } = items.find(item => item.label === 'flowchart');
    expect(source.slice(0, from) + insertText + source.slice(to)).toBe('%% 🎨\nflowchart LR\n A --> B');
    expect(labels('info\n')).toContain('showInfo');
    expect(labels('json\n{"enabled": ')).toEqual(expect.arrayContaining(['true', 'null', '{}']));
    expect(labels('yaml\npinned: f')).toContain('false');
    expect(labels('json\n{"literal": "tr')).not.toContain('true');
    expect(labels('yaml\nname: "tr')).not.toContain('true');
    expect(labels('flowchart LR\nA --> B\nA --> ')).not.toContain('checkout');
    expect(labels('gitGraph\nbranch draft\ncheckout ')).not.toContain('B');
  });
});
