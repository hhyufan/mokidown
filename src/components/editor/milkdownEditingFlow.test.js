import { expect, it, vi } from 'vitest';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState, NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { GapCursor } from '@milkdown/kit/prose/gapcursor';
import { history, undo, redo, undoDepth } from '@milkdown/kit/prose/history';
import { createLandingHistory, createMilkdownEditingFlowPlugin, persistentMilkdownDocument, handleMilkdownBlankPointerDown, handleMilkdownBlockKeyDown, moveOutsideBlock } from './milkdownEditingFlow';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*', createGapCursor: true },
    heading: { group: 'block', content: 'inline*', createGapCursor: true },
    hr: { group: 'block' },
    code_block: { group: 'block', content: 'text*', code: true },
    blockquote: { group: 'block', content: 'block+' },
    bullet_list: { group: 'block', content: 'list_item+' },
    ordered_list: { group: 'block', content: 'list_item+', attrs: { order: { default: 1 } } },
    list_item: { content: 'paragraph block*', attrs: { checked: { default: null } } },
    table: { group: 'block', content: 'table_row+', isolating: true },
    table_row: { content: 'table_cell+' },
    table_cell: { content: 'paragraph+', isolating: true },
    html: { group: 'inline', inline: true, atom: true, attrs: { value: { default: '' } } },
    html_block: { group: 'block', atom: true, isolating: true, attrs: { value: { default: '' } } },
    text: { group: 'inline' },
  },
});
/** 创建带文字的测试段落。 */
const paragraph = (text = '') => schema.nodes.paragraph.create(null, text ? schema.text(text) : null);
const code = schema.nodes.code_block.create(null, schema.text('code'));
/** 按文档和选区构建可派发事务的编辑视图。 */
function viewFor(doc, selection) {
  const view = { editable: true, focus: vi.fn() };
  view.state = EditorState.create({ doc, selection, plugins: [createMilkdownEditingFlowPlugin()] });
  view.dispatch = vi.fn((transaction) => { view.state = view.state.apply(transaction); });
  return view;
}

it('inserts into the correct parent for a code block inside a blockquote', () => {
  const quote = schema.nodes.blockquote.create(null, code);
  const view = viewFor(schema.nodes.doc.create(null, quote));
  expect(moveOutsideBlock(view, { node: code, pos: 1 }, 1)).toBe(true);
  expect(view.state.doc.firstChild.childCount).toBe(2);
  expect(view.state.doc.firstChild.lastChild.type.name).toBe('paragraph');
  expect(view.state.selection.$from.parent.type.name).toBe('paragraph');
  expect(view.state.doc.firstChild.firstChild.eq(code)).toBe(true);
});

it('excludes untouched landing paragraphs from persistent content and removes them after moving away', () => {
  const original = schema.nodes.doc.create(null, code);
  const view = viewFor(original);
  moveOutsideBlock(view, { node: code, pos: 0 }, 1);
  expect(view.state.doc.childCount).toBe(2);
  expect(persistentMilkdownDocument(view.state).eq(original)).toBe(true);
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
  expect(view.state.doc.eq(original)).toBe(true);
});

it('commits a landing paragraph on real input and preserves authored empty paragraphs', () => {
  const view = viewFor(schema.nodes.doc.create(null, code));
  moveOutsideBlock(view, { node: code, pos: 0 }, 1);
  view.dispatch(view.state.tr.insertText('written'));
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
  expect(persistentMilkdownDocument(view.state).lastChild.textContent).toBe('written');
  const original = schema.nodes.doc.create(null, [code, paragraph()]);
  const existing = viewFor(original);
  moveOutsideBlock(existing, { node: code, pos: 0 }, 1);
  existing.dispatch(existing.state.tr.setSelection(NodeSelection.create(existing.state.doc, 0)));
  expect(existing.state.doc.eq(original)).toBe(true);
});

it.each([-1, 1])('临时段落停留超过分组间隔后，输入与段落仍由一次撤销、重做恢复（方向 %s）', (direction) => {
  const doc = schema.nodes.doc.create(null, code);
  const view = viewFor(doc);
  view.state = EditorState.create({ doc, plugins: [createLandingHistory(), createMilkdownEditingFlowPlugin()] });
  moveOutsideBlock(view, { node: code, pos: 0 }, direction);
  expect(undoDepth(view.state)).toBe(0);
  view.dispatch(view.state.tr.insertText('补充说明').setTime(Date.now() + 5000));
  const written = view.state.doc;
  expect(undoDepth(view.state)).toBe(1);
  expect(undo(view.state, view.dispatch)).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(true);
  expect(redo(view.state, view.dispatch)).toBe(true);
  expect(view.state.doc.eq(written)).toBe(true);
  const start = view.state.selection.$from.start();
  view.dispatch(view.state.tr.delete(start, start + 4));
  expect(persistentMilkdownDocument(view.state).childCount).toBe(2);
});

it.each([-1, 1])('在临时段按回车保留一个主动换行，撤销时回到原始文档（方向 %s）', (direction) => {
  const html = schema.nodes.html_block.create({ value: '<div>保留</div>' });
  const heading = schema.nodes.heading.create(null, schema.text('标题'));
  const doc = schema.nodes.doc.create(null, [html, heading]);
  const view = viewFor(doc);
  view.state = EditorState.create({ doc, plugins: [createLandingHistory(), createMilkdownEditingFlowPlugin()] });
  moveOutsideBlock(view, { node: html, pos: 0 }, direction, { proseOnly: true });
  view.dispatch(view.state.tr.split(view.state.selection.head));
  const written = view.state.doc;
  expect(persistentMilkdownDocument(view.state).childCount).toBe(3);
  expect(undo(view.state, view.dispatch)).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(true);
  expect(redo(view.state, view.dispatch)).toBe(true);
  expect(view.state.doc.eq(written)).toBe(true);
});

it('上方落点不改变原块的历史坐标，连续两次撤销再重做不会误写相邻标题', () => {
  const html = schema.nodes.html_block.create({ value: '<div>甲</div>' });
  const heading = schema.nodes.heading.create(null, schema.text('核对图片'));
  const doc = schema.nodes.doc.create(null, [html, heading]);
  const view = viewFor(doc);
  view.state = EditorState.create({ doc, plugins: [createLandingHistory(), createMilkdownEditingFlowPlugin()] });
  view.dispatch(view.state.tr.setNodeMarkup(0, null, { value: '<div>乙</div>' }));
  const revised = view.state.doc;
  moveOutsideBlock(view, { node: revised.firstChild, pos: 0 }, -1, { proseOnly: true });
  view.dispatch(view.state.tr.insertText('说明'));
  const written = view.state.doc;
  for (const [command, expected] of [[undo, revised], [undo, doc], [redo, revised], [redo, written]]) {
    expect(command(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.eq(expected)).toBe(true);
  }
});

it('reuses adjacent text rather than inserting another empty paragraph', () => {
  const doc = schema.nodes.doc.create(null, [paragraph('before'), code, paragraph('after')]);
  const view = viewFor(doc);
  const block = { node: code, pos: doc.firstChild.nodeSize };
  moveOutsideBlock(view, block, 1);
  expect(view.state.doc.eq(doc)).toBe(true);
  expect(view.state.selection.$from.parent.textContent).toBe('after');
  expect(view.state.selection.$from.parentOffset).toBe(0);
  moveOutsideBlock(view, block, -1);
  expect(view.state.doc.eq(doc)).toBe(true);
  expect(view.state.selection.$from.parent.textContent).toBe('before');
  expect(view.state.selection.$from.parentOffset).toBe(6);
});

it('does not intercept composing keys, selection shortcuts or readonly views', () => {
  const doc = schema.nodes.doc.create(null, code);
  const view = viewFor(doc, NodeSelection.create(doc, 0));
  const target = document.createElement('div');
  const event = { key: 'Enter', ctrlKey: true, target, preventDefault: vi.fn(), stopPropagation: vi.fn(), isComposing: true };
  expect(handleMilkdownBlockKeyDown(view, event)).toBe(false);
  expect(handleMilkdownBlockKeyDown(view, { ...event, isComposing: false, keyCode: 229 })).toBe(false);
  view.composing = true;
  expect(handleMilkdownBlockKeyDown(view, { ...event, isComposing: false })).toBe(false);
  view.composing = false;
  view.editable = false;
  expect(handleMilkdownBlockKeyDown(view, { ...event, isComposing: false })).toBe(false);
  expect(view.dispatch).not.toHaveBeenCalled();
});

it('Ctrl+Enter leaves a selected block and creates prose in one transaction', () => {
  const doc = schema.nodes.doc.create(null, code);
  const view = viewFor(doc, NodeSelection.create(doc, 0));
  const event = { key: 'Enter', ctrlKey: true, target: document.createElement('div'), preventDefault: vi.fn(), stopPropagation: vi.fn() };
  expect(handleMilkdownBlockKeyDown(view, event)).toBe(true);
  expect(view.state.selection).toBeInstanceOf(TextSelection);
  expect(view.state.selection.$from.parent.type.name).toBe('paragraph');
  expect(view.state.doc.firstChild.eq(code)).toBe(true);
  expect(view.dispatch).toHaveBeenCalledOnce();
  expect(event.preventDefault).toHaveBeenCalledOnce();
});

/** 模拟正文外可供点击的空白区域。 */
function blankViewport(view) {
  const wrapper = document.createElement('div');
  wrapper.className = 'md-preview--milkdown';
  view.dom = document.createElement('div');
  wrapper.appendChild(view.dom);
  return { button: 0, target: wrapper, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}

it('focuses an empty document without inserting another paragraph', () => {
  const doc = schema.nodes.doc.create(null, paragraph());
  const view = viewFor(doc);
  const event = blankViewport(view);
  expect(handleMilkdownBlankPointerDown(view, event)).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(true);
  expect(view.state.selection.from).toBe(1);
  expect(view.focus).toHaveBeenCalledOnce();
});

it.each([[197, 40], [40, 157]])('leaves a native scrollbar press at %i, %i to the browser', (clientX, clientY) => {
  const view = viewFor(schema.nodes.doc.create(null, paragraph()));
  const event = { ...blankViewport(view), clientX, clientY };
  /** 为鼠标命中检测提供事件目标边界。 */
  event.target.getBoundingClientRect = () => ({ left: 0, top: 0 });
  Object.defineProperties(event.target, {
    clientWidth: { value: 194 },
    clientHeight: { value: 154 },
    scrollWidth: { value: 260 },
    scrollHeight: { value: 220 },
  });

  expect(handleMilkdownBlankPointerDown(view, event)).toBe(false);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(event.stopPropagation).not.toHaveBeenCalled();
  expect(view.dispatch).not.toHaveBeenCalled();
});

it('creates an initial paragraph on click if the parser provided no blocks', () => {
  const view = viewFor(schema.nodes.doc.create());
  expect(handleMilkdownBlankPointerDown(view, blankViewport(view))).toBe(true);
  expect(view.state.doc.childCount).toBe(1);
  expect(view.state.selection.$from.parent.type.name).toBe('paragraph');
});

it('does not activate blank documents during readonly, composition or multi-touch interactions', () => {
  const view = viewFor(schema.nodes.doc.create(null, paragraph()));
  const event = blankViewport(view);
  view.editable = false;
  expect(handleMilkdownBlankPointerDown(view, event)).toBe(false);
  view.editable = true; view.composing = true;
  expect(handleMilkdownBlankPointerDown(view, event)).toBe(false);
  view.composing = false;
  expect(handleMilkdownBlankPointerDown(view, { ...event, isPrimary: false })).toBe(false);
  expect(handleMilkdownBlankPointerDown(view, { ...event, button: 2 })).toBe(false);
  expect(view.dispatch).not.toHaveBeenCalled();
});

/** 创建带内联 HTML 的段落。 */
const htmlParagraph = (value = '<!-- keep -->') => schema.nodes.html_block.create({ value });
/** 模拟键盘删除并记录是否阻止默认操作。 */
const deleteKey = (key = 'Backspace') => ({ key, target: document.createElement('div'), preventDefault: vi.fn(), stopPropagation: vi.fn() });

it('opens a temporary input paragraph when clicking below a trailing divider', () => {
  const rule = schema.nodes.hr.create();
  const doc = schema.nodes.doc.create(null, rule);
  const view = viewFor(doc);
  const event = { ...blankViewport(view), clientY: 50 };
  const dom = document.createElement('hr');
  /** 为正文位置换算提供编辑区边界。 */
  dom.getBoundingClientRect = () => ({ top: 20, bottom: 22 });
  view.dom.append(dom);
  /** 按文档位置取得用于测试的 DOM 节点。 */
  view.nodeDOM = () => dom;

  expect(handleMilkdownBlankPointerDown(view, event)).toBe(true);
  expect(view.state.selection).toBeInstanceOf(TextSelection);
  expect(view.state.selection.$from.parent.type.name).toBe('paragraph');
  expect(persistentMilkdownDocument(view.state).eq(doc)).toBe(true);
  view.dispatch(view.state.tr.insertText('After the divider'));
  expect(persistentMilkdownDocument(view.state).lastChild.textContent).toBe('After the divider');
});

it.each(['selected', 'after', 'before', 'gap'])('deletes a divider from the %s position and supports undo', (position) => {
  const rule = schema.nodes.hr.create();
  const before = paragraph('before');
  const after = paragraph('after');
  const doc = schema.nodes.doc.create(null, [before, rule, after]);
  const start = before.nodeSize;
  const end = start + rule.nodeSize;
  const selections = {
    selected: NodeSelection.create(doc, start),
    after: TextSelection.create(doc, end + 1),
    before: TextSelection.create(doc, start - 1),
    gap: new GapCursor(doc.resolve(end)),
  };
  const view = viewFor(doc, selections[position]);
  view.state = EditorState.create({
    doc,
    selection: selections[position],
    plugins: [history(), createMilkdownEditingFlowPlugin()],
  });
  expect(handleMilkdownBlockKeyDown(view, deleteKey(position === 'before' ? 'Delete' : 'Backspace'))).toBe(true);
  expect(view.state.doc.childCount).toBe(2);
  expect(view.state.doc.firstChild.eq(before)).toBe(true);
  expect(view.state.doc.lastChild.eq(after)).toBe(true);
  expect(undo(view.state, view.dispatch)).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(true);
});

/** 包装测试段落为列表项。 */
const listItem = (...blocks) => schema.nodes.list_item.create(null, blocks);
/** 将测试项组合为无序列表。 */
const bulletList = (...items) => schema.nodes.bullet_list.create(null, items);

it.each(['Backspace', 'Delete'])('exits an empty list marker with continuation blocks using %s', (key) => {
  const doc = schema.nodes.doc.create(null, bulletList(listItem(paragraph(), paragraph('keep'))));
  const view = viewFor(doc, TextSelection.create(doc, 3));
  view.state = EditorState.create({ doc, selection: TextSelection.create(doc, 3), plugins: [history(), createMilkdownEditingFlowPlugin()] });
  expect(handleMilkdownBlockKeyDown(view, deleteKey(key))).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(false);
  view.state.doc.check();
  expect(view.state.doc.firstChild.type.name).toBe('paragraph');
  expect(view.state.doc.textContent).toBe('keep');
  expect(view.state.selection.from).toBe(1);
  expect(undo(view.state, view.dispatch)).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(true);
  expect(view.state.selection.from).toBe(3);
});

it('preserves nested list content when removing an empty outer marker', () => {
  const childList = bulletList(listItem(paragraph('child')));
  const doc = schema.nodes.doc.create(null, bulletList(listItem(paragraph(), childList)));
  const view = viewFor(doc, TextSelection.create(doc, 3));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(true);
  view.state.doc.check();
  expect(view.state.doc.firstChild.type.name).toBe('paragraph');
  expect(view.state.doc.lastChild.eq(childList)).toBe(true);
});

it('lifts an empty nested item without losing its continuation text or sibling items', () => {
  const nested = bulletList(listItem(paragraph(), paragraph('keep')), listItem(paragraph('next')));
  const doc = schema.nodes.doc.create(null, bulletList(listItem(paragraph('parent'), nested)));
  let cursor;
  doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph' && !node.content.size) cursor = pos + 1;
  });
  const view = viewFor(doc, TextSelection.create(doc, cursor));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(true);
  view.state.doc.check();
  expect(view.state.doc.textContent).toBe('parentkeepnext');
  expect(view.state.selection.$from.depth).toBe(3);
});

it('leaves nonempty list text and ordinary list boundaries to the default keymap', () => {
  const doc = schema.nodes.doc.create(null, bulletList(listItem(paragraph('keep'))));
  const view = viewFor(doc, TextSelection.create(doc, 3));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(false);
  expect(view.dispatch).not.toHaveBeenCalled();
});

it('deleting a real empty paragraph below HTML leaves a block boundary caret', () => {
  const html = htmlParagraph();
  const heading = schema.nodes.heading.create(null, schema.text('Heading'));
  const doc = schema.nodes.doc.create(null, [html, paragraph(), heading]);
  const view = viewFor(doc, TextSelection.create(doc, html.nodeSize + 1));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(true);
  expect(view.state.doc.firstChild.eq(html)).toBe(true);
  expect(view.state.doc.childCount).toBe(2);
  expect(view.state.selection).toBeInstanceOf(GapCursor);
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(true);
  expect(view.state.doc.firstChild.eq(html)).toBe(true);
});

it('deleting the last empty paragraph beside HTML removes it and keeps a gap caret', () => {
  const html = htmlParagraph();
  const doc = schema.nodes.doc.create(null, [html, paragraph()]);
  const view = viewFor(doc, TextSelection.create(doc, html.nodeSize + 1));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(true);
  expect(view.state.selection).toBeInstanceOf(GapCursor);
  expect(view.state.doc.childCount).toBe(1);
  expect(persistentMilkdownDocument(view.state).childCount).toBe(1);
  expect(persistentMilkdownDocument(view.state).firstChild.eq(html)).toBe(true);
});

it('skips inline HTML on incidental deletion but allows explicitly selected HTML to be deleted', () => {
  const tag = schema.nodes.html.create({ value: '<span>' });
  const prose = schema.nodes.paragraph.create(null, [schema.text('Before'), tag, schema.text('After')]);
  const doc = schema.nodes.doc.create(null, prose);
  const view = viewFor(doc, TextSelection.create(doc, 8));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(true);
  expect(view.state.selection.from).toBe(7);
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, 7)));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(false);
  view.dispatch(view.state.tr.deleteSelection());
  expect(view.state.doc.textContent).toBe('BeforeAfter');
});

it('preserves HTML and places the caret outside it inside a blockquote too', () => {
  const html = htmlParagraph();
  const quote = schema.nodes.blockquote.create(null, [html, paragraph(), paragraph('Body')]);
  const doc = schema.nodes.doc.create(null, quote);
  const view = viewFor(doc, TextSelection.create(doc, html.nodeSize + 2));
  expect(handleMilkdownBlockKeyDown(view, deleteKey())).toBe(true);
  expect(view.state.doc.firstChild.firstChild.eq(html)).toBe(true);
  expect(view.state.doc.firstChild.childCount).toBe(2);
  expect(view.state.selection).toBeInstanceOf(GapCursor);
});
