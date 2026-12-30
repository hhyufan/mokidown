import { expect, it, vi } from 'vitest';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState } from '@milkdown/kit/prose/state';
import { createSourceNodeVisitor } from './milkdownSourceNodes';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    quote: { group: 'block', content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    math: { group: 'block', content: 'text*' },
    table: { group: 'block', content: 'text*' },
    image: { group: 'inline', inline: true, content: 'text*' },
    text: { group: 'inline' },
  },
});
/** 判断给定节点是否是源文展示节点。 */
const isSource = (node) => ['math', 'image', 'table'].includes(node.type.name);
/** 构造包含源码标记的段落。 */
const paragraph = (text) => schema.node('paragraph', null, schema.text(text));
/** 收集文档中符合源文条件的节点。 */
function matches(visit, doc) {
  const result = [];
  visit(doc, (node, pos) => {
    expect(doc.nodeAt(pos)).toBe(node);
    result.push([node.type.name, pos, node.textContent]);
  });
  return result;
}

it('嵌套、空源码、同一段落重复使用和前缀变化均与全树位置相同', () => {
  const visit = createSourceNodeVisitor(isSource);
  const image = schema.node('image', null, schema.text('![a](b)'));
  const block = schema.node('quote', null, [
    schema.node('paragraph', null, [schema.text('🌲'), image]),
    schema.node('math'),
  ]);
  const table = schema.node('table', null, schema.text('|a|'));
  for (const items of [[block, block], [paragraph('新增'), block, table], [table], [block]]) {
    const doc = schema.node('doc', null, items);
    const expected = [];
    doc.descendants((node, pos) => {
      if (isSource(node)) expected.push([node.type.name, pos, node.textContent]);
    });
    expect(matches(visit, doc)).toEqual(expected);
  }
});

it('复用未变子树，选择移动不扫描正文，源码增删和恢复旧版本即时生效', () => {
  const inspect = vi.fn(isSource);
  const visit = createSourceNodeVisitor(inspect);
  const quote = schema.node(
    'quote',
    null,
    Array.from({ length: 3000 }, () => paragraph('文字')),
  );
  const doc = schema.node('doc', null, [paragraph('a'), quote]);
  const state = EditorState.create({ doc });
  expect(matches(visit, doc)).toEqual([]);
  inspect.mockClear();
  expect(matches(visit, doc)).toEqual([]);
  expect(inspect).not.toHaveBeenCalled();
  const tr = state.tr.insertText('bc', 2);
  expect(matches(visit, tr.doc)).toEqual([]);
  expect(inspect.mock.calls.length).toBeLessThan(5);
  tr.insert(2, schema.node('image', null, schema.text('abc')));
  expect(matches(visit, tr.doc)).toEqual([['image', 2, 'abc']]);
  const inserted = tr.doc;
  tr.delete(2, 7);
  expect(matches(visit, tr.doc)).toEqual([]);
  expect(matches(visit, inserted)).toEqual([['image', 2, 'abc']]);
});
