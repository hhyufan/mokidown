import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { history, redo, undo, undoDepth } from '@milkdown/kit/prose/history';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState, NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { EditorView } from '@milkdown/kit/prose/view';
import {
  createMilkdownHeadingFoldsPlugin, handleMilkdownFoldKeyDown, restoreMilkdownFolds, revealMilkdownOutlineTarget,
} from './milkdownHeadingFolds';
import { createMilkdownFoldBridge } from './milkdownFoldBridge';
import {
  captureDocumentViewState, getDocumentViewState, renameDocumentViewState,
  restoreDocumentViewStates, setDocumentViewState, snapshotDocumentViewStates,
} from '@utils/documentViewState';
import { bindMonacoFoldControls, restoreMonacoViewState } from './markdownSplitSync';

const config = vi.hoisted(() => ({ state: { markdownFolding: true }, listeners: new Set() }));
vi.mock('@store/useConfigStore', () => ({ default: {
  /** 提供被测模块需要的当前状态快照。 */
  getState: () => config.state,
  /** 模拟标题折叠设置的订阅与解除。 */
  subscribe: (listener) => {
    config.listeners.add(listener);
    return () => config.listeners.delete(listener);
  },
} }));
vi.mock('@/i18n', () => ({
  default: {
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  },
}));

const schema = new Schema({ nodes: {
  doc: { content: 'block+' },
  paragraph: { content: 'inline*', group: 'block',
    /** 按测试节点的语义构造编辑器序列化所需的 DOM 描述。 */
    toDOM: () => ['p', 0] },
  heading: { content: 'inline*', group: 'block', attrs: { level: { default: 1 } },
    /** 按测试节点的语义构造编辑器序列化所需的 DOM 描述。 */
    toDOM: () => ['h1', 0] },
  code_block: { content: 'text*', group: 'block', code: true, attrs: { language: { default: 'js' } },
    /** 按测试节点的语义构造编辑器序列化所需的 DOM 描述。 */
    toDOM: () => ['pre', { class: 'milkdown-code-block' }, 0] },
  bullet_list: { content: 'list_item+', group: 'block',
    /** 按测试节点的语义构造编辑器序列化所需的 DOM 描述。 */
    toDOM: () => ['ul', 0] },
  list_item: { content: 'paragraph block*',
    /** 按测试节点的语义构造编辑器序列化所需的 DOM 描述。 */
    toDOM: () => ['li', 0] },
  text: { group: 'inline' },
} });
/** 生成用来填充折叠区域的段落。 */
const p = (text = 'body') => schema.nodes.paragraph.create(null, schema.text(text));
const views = [];
/** 构建含标题与正文的折叠测试文档。 */
function fixture(kind = 'heading', options, plugins = []) {
  const block = kind === 'heading' ? schema.nodes.heading.create(null, schema.text('Heading'))
    : kind === 'code' ? schema.nodes.code_block.create(null, schema.text('code'))
      : kind === 'leaf' ? schema.nodes.bullet_list.create(null, schema.nodes.list_item.create(null, p('leaf')))
        : schema.nodes.bullet_list.create(null, schema.nodes.list_item.create(null, [
        p('parent'), schema.nodes.bullet_list.create(null, schema.nodes.list_item.create(null, p('child'))),
      ]));
  return mountBlocks([block, p()], options, plugins);
}
/** 让结构回归用例覆盖真实 ProseMirror 选区、节点映射和控件复用。 */
function mountBlocks(blocks, options, plugins = []) {
  const doc = schema.nodes.doc.create(null, blocks);
  const mount = document.createElement('div');
  document.body.append(mount);
  const view = new EditorView(mount, {
    state: EditorState.create({ doc, plugins: [...plugins, createMilkdownHeadingFoldsPlugin(options)] }),
  });
  views.push(view);
  return { view, button: view.dom.querySelector('.md-preview__fold') };
}
/** 切换用例中的标题折叠开关。 */
function setEnabled(enabled) {
  const previous = config.state;
  config.state = { markdownFolding: enabled };
  for (const listener of config.listeners) listener(config.state, previous);
}
beforeEach(() => {
  vi.useFakeTimers();
  config.state = { markdownFolding: true };
  restoreDocumentViewStates();
});
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('synchronizes a parent with child items from a live Monaco collapse while the setting is enabled', async () => {
  let onFold;
  /** 读取折叠插件生成的文本装饰。 */
  const decorations = () => ({ set: vi.fn(), clear: vi.fn() });
  /** 模拟资源释放，允许被测对象执行卸载流程。 */
  const dispose = () => ({ dispose: vi.fn() });
  const model = {};
  const monaco = {
    createDecorationsCollection: decorations,
    /** 返回当前绑定的测试文档模型。 */
    getModel: () => model,
    /** 按名称提供用例需要的编辑器扩展。 */
    getContribution: () => ({
      /** 提供受控的 Monaco 折叠模型。 */
      getFoldingModel: () =>
        Promise.resolve({
          /** 登记折叠区域变化时的回调。 */
          onDidChange: (listener) => {
            onFold = listener;
            return dispose();
          },
        }),
    }),
    onDidChangeModel: dispose,
    onMouseMove: dispose,
    onMouseLeave: dispose,
    /** 保存测试模型的折叠视图状态。 */
    saveViewState: () => ({
      contributionsState: {
        'editor.contrib.folding': {
          collapsedRegions: [{ startLineNumber: 1, endLineNumber: 2, isCollapsed: true }],
        },
      },
    }),
  };
  const stop = bindMonacoFoldControls(monaco, () => 'nested');
  await Promise.resolve();
  onFold({ collapseStateChanged: [{ startLineNumber: 1 }] });
  const source = '- parent\n  - child\n\nbody';
  const { view, button } = fixture('item', createMilkdownFoldBridge('nested', source, () => source));
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(view.dom.querySelector('.md-preview__foldable-item')).toHaveAttribute('data-md-collapsed', 'true');
  stop();
  button.click();
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(getDocumentViewState('nested', 'monaco').contributionsState['editor.contrib.folding'].collapsedRegions).toEqual([]);
  button.click();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(getDocumentViewState('nested', 'monaco').contributionsState['editor.contrib.folding'].collapsedRegions)
    .toEqual([{ startLineNumber: 1, endLineNumber: 2, isCollapsed: true }]);
});

it('does not offer a fold control on a list item without child structure', () => {
  const { view, button } = fixture('leaf', createMilkdownFoldBridge('leaf', '- leaf\n\nbody', () => 'unused'));
  expect(button).toBeNull();
  expect(view.dom.querySelector('.md-preview__foldable-item')).toBeNull();
});

it('修改标题级别时保留原章节折叠，替换整个标题时不把旧折叠嫁接给新节点', () => {
  const { view, button } = fixture('heading');
  button.click();
  view.dispatch(view.state.tr.setNodeMarkup(0, undefined, { level: 2 }));
  expect(view.dom.querySelector('.md-preview__fold')).toHaveAttribute('aria-expanded', 'false');
  view.dispatch(view.state.tr.replaceWith(0, view.state.doc.firstChild.nodeSize,
    schema.nodes.heading.create({ level: 2 }, schema.text('Other'))));
  expect(view.dom.querySelector('.md-preview__fold')).toHaveAttribute('aria-expanded', 'true');
  expect(view.dom.querySelector('p')).not.toHaveClass('moki-folded-under-heading');
});

it('连续代码块恢复折叠时跳到首个可见段落，修改语言后摘要和按钮仍对应原代码块', () => {
  const code = schema.nodes.code_block.create(null, schema.text('x'));
  const { view } = mountBlocks([code, code, p('After')], {
    /** 模拟两个紧挨着的源码折叠范围。 */
    initialFolds: () => new Set([0, code.nodeSize]),
  });
  restoreMilkdownFolds(view, new Set([0, code.nodeSize]));
  expect(view.state.selection.$head.parent.textContent).toBe('After');
  view.dispatch(view.state.tr.setNodeMarkup(code.nodeSize, undefined, { language: 'ts' }));
  const widgets = view.dom.querySelectorAll('.moki-code-fold');
  expect(widgets[0]).toHaveTextContent('js');
  expect(widgets[1]).toHaveTextContent('ts');
  expect(widgets[1].querySelector('button')).toHaveAttribute('aria-expanded', 'false');
  widgets[1].querySelector('button').click();
  expect(widgets[0].querySelector('button')).toHaveAttribute('aria-expanded', 'false');
  expect(widgets[1].querySelector('button')).toHaveAttribute('aria-expanded', 'true');
});

it('大纲跳转只展开路径上的祖先，节点选区触及隐藏块时再单独展开', () => {
  const heading = schema.nodes.heading.create(null, schema.text('A'));
  const subheading = schema.nodes.heading.create({ level: 2 }, schema.text('B'));
  const code = schema.nodes.code_block.create(null, schema.text('x'));
  const { view } = mountBlocks([heading, subheading, code, heading, p()]);
  const codePos = heading.nodeSize + subheading.nodeSize;
  restoreMilkdownFolds(view, new Set([0, heading.nodeSize, codePos, codePos + code.nodeSize]));
  revealMilkdownOutlineTarget(view, heading.nodeSize);
  /** 按文档顺序检查每个开关对应的隐藏状态。 */
  const expanded = () => [...view.dom.querySelectorAll('.md-preview__fold')].map((b) => b.getAttribute('aria-expanded'));
  expect(expanded()).toEqual(['true', 'false', 'false', 'false']);
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, codePos)));
  expect(expanded()).toEqual(['true', 'true', 'true', 'false']);
  expect(view.state.selection.node).toBe(code);
});

it('跨越隐藏区域的部分选区会展开，再收起时将选区缩回可见的标题末尾', () => {
  const { view, button } = fixture('heading');
  const doc = view.state.doc;
  button.click();
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, 3, doc.firstChild.nodeSize + 2)));
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(view.state.selection.empty).toBe(false);
  button.click();
  expect(view.state.selection.empty).toBe(true);
  expect(view.state.selection.head).toBe(doc.firstChild.nodeSize - 1);
  expect(view.state.doc).toBe(doc);
});

it('输入法、快捷键和其他控件的按键不触发边界保护，删除先展开且不写入历史', () => {
  const { view, button } = fixture('heading', undefined, [history()]);
  const doc = view.state.doc;
  button.click();
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, doc.firstChild.nodeSize - 1)));
  const event = { target: view.dom, key: 'Delete', preventDefault: vi.fn(), stopPropagation: vi.fn() };
  for (const override of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true, key: 'ArrowRight' }, { target: button }]) {
    expect(handleMilkdownFoldKeyDown(view, { ...event, ...override })).toBe(false);
  }
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(handleMilkdownFoldKeyDown(view, event)).toBe(true);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(event.preventDefault).toHaveBeenCalledTimes(1);
  expect(undoDepth(view.state)).toBe(0);
  expect(view.state.doc).toBe(doc);
});

it.each([
  ['heading', '# Heading\n\nbody', 3],
  ['item', '- parent\n  - child\n\nbody', 2],
  ['code', '```js\ncode\n```\n\nbody', 3],
])('imports a Monaco %s fold while disabled and writes expansion back across remounts', (kind, source, end) => {
  setDocumentViewState('doc', 'monaco', {
    scrollTop: 120,
    contributionsState: {
      other: { keep: true },
      'editor.contrib.folding': { collapsedRegions: [{ startLineNumber: 1, endLineNumber: end, isCollapsed: true }] },
    },
  });
  setEnabled(false);
  const serialize = vi.fn(() => source);
  const { view, button } = fixture(kind, createMilkdownFoldBridge('doc', source, serialize));
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(button.hidden).toBe(false);
  expect(view.state.doc.textContent).toContain(kind === 'code' ? 'code' : kind === 'item' ? 'child' : 'body');
  button.click();
  expect(button).toHaveAttribute('data-fold-motion', 'expand');
  vi.advanceTimersByTime(160);
  expect(button.hidden).toBe(true);
  expect(getDocumentViewState('doc', 'monaco').contributionsState['editor.contrib.folding'].collapsedRegions).toEqual([]);
  expect(getDocumentViewState('doc', 'monaco').scrollTop).toBe(120);
  expect(getDocumentViewState('doc', 'monaco').contributionsState.other).toEqual({ keep: true });
  expect(serialize).not.toHaveBeenCalled();
  const remounted = fixture(kind, createMilkdownFoldBridge('doc', source, serialize));
  expect(remounted.button.hidden).toBe(true);
  remounted.button.click();
  expect(remounted.button).toHaveAttribute('aria-expanded', 'true');
  // 设置依旧关闭，Monaco 主动重新折叠后，Milkdown 才重新出现可展开的箭头。
  setDocumentViewState('doc', 'monaco', {
    contributionsState: { 'editor.contrib.folding': {
      collapsedRegions: [{ startLineNumber: 1, endLineNumber: end, isCollapsed: true }],
    } },
  });
  const refolded = fixture(kind, createMilkdownFoldBridge('doc', source, serialize));
  expect(refolded.button.hidden).toBe(false);
  expect(refolded.button).toHaveAttribute('aria-expanded', 'false');
});

it('exports a Milkdown-created fold for Monaco to restore without affecting other documents', () => {
  const { button } = fixture('heading', createMilkdownFoldBridge('doc', '# Heading\n\nbody', () => 'unused'));
  button.click();
  expect(getDocumentViewState('doc', 'monaco').contributionsState['editor.contrib.folding'].collapsedRegions)
    .toEqual([{ startLineNumber: 1, endLineNumber: 3, isCollapsed: true }]);
  expect(getDocumentViewState('other', 'monaco')).toBeUndefined();
});

const foldingId = 'editor.contrib.folding';
/** 提取当前处于收起状态的区域。 */
const collapsed = (start) => ({ startLineNumber: start, endLineNumber: start + 2, isCollapsed: true });

/** 在折叠范围之前插入修改以核对位置映射。 */
function editBeforeFold() {
  const code = '~~~js\ncode\n~~~';
  const serialize = vi.fn(({ doc }) => doc.children.map((node) =>
    node.type.name === 'code_block' ? code : node.textContent,
  ).join('\n\n'));
  const { view, button } = fixture('code', createMilkdownFoldBridge('doc', code + '\n\nbody', serialize), [history()]);
  button.click();
  view.dispatch(view.state.tr.insert(0, p('prefix')));
  for (const char of 'abc') view.dispatch(view.state.tr.insertText(char, 1));
  return { view, serialize };
}

it('连续编辑不逐键重算折叠行号，模式切换和会话快照采集最新结果', () => {
  const { view, serialize } = editBeforeFold();
  expect(serialize).not.toHaveBeenCalled();
  const saved = captureDocumentViewState('doc', 'monaco');
  expect(saved.contributionsState[foldingId].collapsedRegions).toEqual([collapsed(3)]);
  expect(serialize).toHaveBeenCalledTimes(1);
  snapshotDocumentViewStates(['doc']);
  expect(serialize).toHaveBeenCalledTimes(1);
  view.dispatch(view.state.tr.insert(0, p('more')));
  const snapshot = snapshotDocumentViewStates(['doc']);
  expect(snapshot.doc.monaco.contributionsState[foldingId].collapsedRegions).toEqual([collapsed(5)]);
  expect(serialize).toHaveBeenCalledTimes(2);
});

it('编辑后立即展开会清掉平移前的旧折叠，不再解析正文', () => {
  const { view, serialize } = editBeforeFold();
  view.dom.querySelector('.md-preview__fold').click();
  expect(getDocumentViewState('doc', 'monaco').contributionsState[foldingId].collapsedRegions).toEqual([]);
  expect(serialize).not.toHaveBeenCalled();
});

it('尚未导入折叠的桥接也可以直接写回当前文档', () => {
  const { view } = fixture();
  const bridge = createMilkdownFoldBridge('doc', '', () => '# Heading\n\nbody');
  bridge.onFoldsChanged(view.state, new Set([0]), new Set());
  expect(getDocumentViewState('doc', 'monaco').contributionsState[foldingId].collapsedRegions)
    .toEqual([collapsed(1)]);
});

it('采集前撤销到初始文档会复用原文，重做只写回最后一次位置', () => {
  const { view, serialize } = editBeforeFold();
  const depth = undoDepth(view.state);
  expect(depth).toBeGreaterThan(0);
  for (let i = 0; i < depth; i++) expect(undo(view.state, view.dispatch)).toBe(true);
  const original = captureDocumentViewState('doc', 'monaco');
  expect(original.contributionsState[foldingId].collapsedRegions).toEqual([collapsed(1)]);
  expect(serialize).not.toHaveBeenCalled();
  for (let i = 0; i < depth; i++) expect(redo(view.state, view.dispatch)).toBe(true);
  const edited = captureDocumentViewState('doc', 'monaco');
  expect(edited.contributionsState[foldingId].collapsedRegions).toEqual([collapsed(3)]);
  expect(serialize).toHaveBeenCalledTimes(1);
});

it.each(['删除折叠块', '整篇替换', '恢复展开'])('编辑后%s不会在稍后采集时写回过期折叠', (action) => {
  const { view, serialize } = editBeforeFold();
  const { tr, doc } = view.state;
  const start = doc.firstChild.nodeSize;
  if (action === '删除折叠块') view.dispatch(tr.delete(start, start + doc.child(1).nodeSize));
  else if (action === '整篇替换') view.dispatch(tr.replaceWith(0, doc.content.size, p('other')));
  else restoreMilkdownFolds(view, new Set());
  const saved = captureDocumentViewState('doc', 'monaco');
  expect(saved.contributionsState[foldingId].collapsedRegions).toEqual([]);
  expect(serialize).not.toHaveBeenCalled();
});

it('会话恢复带入的新折叠不会被旧视图的待采集状态覆盖', () => {
  const { view, serialize } = editBeforeFold();
  const restored = { contributionsState: { [foldingId]: { collapsedRegions: [collapsed(9)] } } };
  restoreDocumentViewStates({ doc: { monaco: restored } });
  view.destroy();
  expect(getDocumentViewState('doc', 'monaco')).toEqual(restored);
  expect(serialize).not.toHaveBeenCalled();
});

it.each([false, true])('销毁视图前同步最后的折叠，改名后不写回旧文档（改名 %s）', (rename) => {
  const { view, serialize } = editBeforeFold();
  if (rename) renameDocumentViewState('doc', 'renamed');
  view.destroy();
  const saved = getDocumentViewState(rename ? 'renamed' : 'doc', 'monaco');
  expect(saved.contributionsState[foldingId].collapsedRegions).toEqual([collapsed(3)]);
  if (rename) expect(getDocumentViewState('doc', 'monaco')).toBeUndefined();
  expect(serialize).toHaveBeenCalledTimes(1);
});

it('切回已有 Monaco 模型只合并新的折叠区间，保留光标、滚动和其他贡献状态', () => {
  editBeforeFold();
  const editor = { restoreViewState: vi.fn() };
  const cached = {
    cursorState: [{ position: { lineNumber: 1, column: 2 } }],
    viewState: { scrollTop: 42 },
    contributionsState: { other: { keep: true }, [foldingId]: { provider: 'syntax', collapsedRegions: [collapsed(1)] } },
  };
  captureDocumentViewState('doc', 'monaco');
  restoreMonacoViewState(editor, cached, 'doc');
  expect(editor.restoreViewState).toHaveBeenCalledWith({
    ...cached,
    contributionsState: { other: { keep: true }, [foldingId]: { provider: 'syntax', collapsedRegions: [collapsed(3)] } },
  });
  expect(cached.contributionsState[foldingId].collapsedRegions).toEqual([collapsed(1)]);
});

it.each(['heading', 'item', 'code'])('retains collapsed %s on disabling, then rotates before hiding', (kind) => {
  const { view, button } = fixture(kind);
  button.click();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  setEnabled(false);
  expect(button.hidden).toBe(false);
  expect(button).toHaveAttribute('aria-expanded', 'false');
  button.click();
  expect(view.dom.querySelector('.md-preview__fold')).toBe(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(button).toHaveClass('md-preview__fold--rotating');
  expect(button.hidden).toBe(false);
  vi.advanceTimersByTime(159);
  expect(button.hidden).toBe(false);
  vi.advanceTimersByTime(1);
  expect(button.hidden).toBe(true);
  button.click();
  expect(button).toHaveAttribute('aria-expanded', 'true');
  setEnabled(true);
  expect(button.hidden).toBe(false);
  button.click();
  expect(button).toHaveAttribute('aria-expanded', 'false');
});

it('hides expanded controls immediately when disabling without changing the document', () => {
  const { view, button } = fixture();
  const doc = view.state.doc;
  setEnabled(false);
  expect(button.hidden).toBe(true);
  expect(view.state.doc.eq(doc)).toBe(true);
});

it('does not interrupt a pending rotation on unrelated document edits', () => {
  const { view, button } = fixture();
  button.click();
  setEnabled(false);
  button.click();
  vi.advanceTimersByTime(80);
  view.dispatch(view.state.tr.insertText('edited', 1));
  expect(button.hidden).toBe(false);
  vi.advanceTimersByTime(80);
  expect(button.hidden).toBe(true);
});

it('cancels delayed hiding if the switch is enabled again during expansion', () => {
  const { button } = fixture();
  button.click();
  setEnabled(false);
  button.click();
  setEnabled(true);
  vi.advanceTimersByTime(160);
  expect(button.hidden).toBe(false);
  expect(button).not.toHaveClass('md-preview__fold--rotating');
});

it('hides immediately for reduced motion and clears timers and subscriptions on destroy', () => {
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const clear = vi.spyOn(globalThis, 'clearTimeout');
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { button } = fixture();
  button.click();
  setEnabled(false);
  button.click();
  expect(button.hidden).toBe(true);
  expect(timers.mock.calls.filter(([, delay]) => delay === 160)).toHaveLength(0);
  vi.unstubAllGlobals();
  setEnabled(true);
  button.click();
  setEnabled(false);
  button.click();
  const rotationIndex = timers.mock.calls.findIndex(([, delay]) => delay === 160);
  expect(rotationIndex).toBeGreaterThanOrEqual(0);
  const rotationTimer = timers.mock.results[rotationIndex].value;
  views.pop().destroy();
  expect(clear).toHaveBeenCalledWith(rotationTimer);
  expect(config.listeners.size).toBe(0);
});
