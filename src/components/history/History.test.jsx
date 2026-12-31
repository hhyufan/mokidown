import * as React from 'react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import { clearBuffer, getBuffer } from '@utils/editorBuffer';
import { historyCapture, historyList, historyRead } from '@utils/tauriApi';
import Timeline from './Timeline';
import HistoryDiffView from './HistoryDiffView';

globalThis.React = React;
const mock = vi.hoisted(() => ({
  saveTab: vi.fn(),
  init: vi.fn(),
  createDiff: vi.fn(),
  diff: null,
  models: [],
  changes: [],
  splitOffset: 400,
  selection: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
}));
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({ saveTab: mock.saveTab }),
}));
vi.mock('./MarkdownComparisonEditor', () => ({
  /** 在用例中省略 MarkdownComparisonEditor 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
vi.mock('@components/editor/monacoInlineAi', () => ({
  /** 单元测试使用精简的差异模型，补全生命周期交由浏览器用例验证。 */
  bindMonacoInlineAi: () => () => {},
}));
vi.mock('@components/editor/monacoBase64Folds', () => ({
  /** 模拟对比编辑器的图片折叠绑定。 */
  bindMonacoBase64Folds: () => () => {},
}));
vi.mock('./useMarkdownHistoryComparison', async () => {
  const { createMarkdownHistoryComparison } = await import('./markdownHistoryComparison');
  return {
    /** 为测试提供 Markdown 历史比较状态和操作。 */
    useMarkdownHistoryComparison: (original, modified, enabled) => {
      if (!enabled || original === modified) return null;
      return {
        modified,
        layout: createMarkdownHistoryComparison(original)(modified),
      };
    },
  };
});
vi.mock('@utils/tauriApi', () => ({
  historyCapture: vi.fn(async () => {}),
  historyList: vi.fn(),
  historyRead: vi.fn(),
  onHistoryChanged: vi.fn(async () => () => {}),
}));
vi.mock('react-i18next', () => ({
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key, params) =>
      ({
        'history.title': '本地历史',
        'history.restore': '恢复此版本',
        'history.closeDiff': '关闭对比',
        'history.rollback': '回滚记录',
        'history.rollbackFrom': `已回滚至 ${params?.time} 的版本`,
        'history.applySelectedChanges': '应用选中差异',
        'history.applyChanges': '应用修改',
        'history.current': '现在',
        'history.noChanges': '没有更改',
        'empty.historyDiff.title': '这个版本和现在一模一样呢～',
        'empty.historyDiff.hint': '没有更改。',
      })[key] || key,
  }),
  // @/i18n 初始化时要用它。缺了它，只要有依赖链把 @/i18n 拉进来
  // （测试 → useEditorStore → untitledFileName → @/i18n）就会整体报错。
  initReactI18next: {
    type: '3rdParty',
    /** 为测试中的国际化初始化保留兼容入口。 */
    init: () => {},
  },
}));
vi.mock('monaco-editor', () => ({
  editor: {
    /** 创建可驱动左右编辑器事件的对比实例。 */
    createDiffEditor: (...args) => mock.createDiff(...args),
    /** 构造用于差异计算的内存文本模型。 */
    createModel: (initial, language) => {
      let value = initial,
        version = 1;
      const listeners = new Set();
      const model = {
        language,
        /** 读取模拟文本模型当前持有的内容。 */
        getValue: () => value,
        /** 返回当前测试模型版本，供编辑缓存判断是否失效。 */
        getVersionId: () => version,
        /** 返回测试模型全部正文对应的范围。 */
        getFullModelRange: () => ({}),
        /** 用新正文替换测试模型的内容。 */
        setValue: (next) => {
          value = next;
          version++;
          listeners.forEach((fn) => fn());
          mock.diff?.updated();
        },
        /** 模拟模型正文变化的事件订阅。 */
        onDidChangeContent: (fn) => {
          listeners.add(fn);
          return {
            /** 模拟资源释放，允许被测对象执行卸载流程。 */
            dispose: () => listeners.delete(fn) };
        },
        dispose: vi.fn(),
      };
      mock.models.push(model);
      return model;
    },
    /** 记录对比编辑器使用的主题。 */
    setTheme() {},
    /** 模拟更新对比模型的语法语言。 */
    setModelLanguage() {},
  },
}));
vi.mock('@utils/monacoShiki', () => ({
  /** 跳过真实语法资源下载，模拟着色器初始化完成。 */
  initMonacoShiki: () => mock.init(),
  /** 为测试编辑器提供稳定的 Monaco 主题名。 */
  getMonacoThemeName: () => 'one-light',
}));

const path = 'C:/notes/rollback.txt';
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('crypto', webcrypto);
  mock.splitOffset = 400;
  mock.diff = null;
  mock.models = [];
  mock.changes = [
    {
      originalStartLineNumber: 1,
      originalEndLineNumber: 1,
      modifiedStartLineNumber: 1,
      modifiedEndLineNumber: 1,
    },
  ];
  mock.selection = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 };
  mock.init.mockResolvedValue();
  mock.createDiff.mockImplementation(() => {
    const updates = new Set();
    const layouts = new Set();
    const cursors = new Map();
    /** 生成可控制布局与选区的单侧编辑器。 */
    const editor = (side) => ({
      /** 允许测试驱动编辑器布局变化的订阅。 */
      onDidLayoutChange: (fn) => {
        layouts.add(fn);
        return {
          /** 模拟资源释放，允许被测对象执行卸载流程。 */
          dispose: () => layouts.delete(fn),
        };
      },
      /** 返回对比区域的模拟容器。 */
      getContainerDomNode: () => ({
        /** 为布局计算提供不依赖浏览器排版的元素边界。 */
        getBoundingClientRect: () => ({ left: mock.splitOffset }),
      }),
      /** 订阅对比侧获得输入焦点的事件。 */
      onDidFocusEditorText: () => ({
        /** 模拟资源释放，允许被测对象执行卸载流程。 */
        dispose() {},
      }),
      /** 取出模拟编辑器当前选区供操作或断言使用。 */
      getSelection: () => mock.selection,
      /** 注册光标选区变化的监听器。 */
      onDidChangeCursorSelection: (fn) => {
        cursors.set(side, fn);
        return {
          /** 模拟资源释放，允许被测对象执行卸载流程。 */
          dispose: () => cursors.delete(side),
        };
      },
      pushUndoStop: vi.fn(),
      /** 模拟将差异回退操作应用于正文。 */
      executeEdits: (_source, edits) => mock.models[side].setValue(edits[0].text),
    });
    const diff = {
      /** 等待对比模型报告差异计算完成。 */
      waitForDiff: () => Promise.resolve(),
      /** 访问代表旧版本的编辑器。 */
      getOriginalEditor: () => editor(0),
      /** 访问代表新版本的编辑器。 */
      getModifiedEditor: () => editor(1),
      /** 注册差异刷新后的界面更新回调。 */
      onDidUpdateDiff: (fn) => {
        updates.add(fn);
        return {
          /** 模拟资源释放，允许被测对象执行卸载流程。 */
          dispose: () => updates.delete(fn) };
      },
      /** 提供用例预设的行级变更范围。 */
      getLineChanges: () => mock.changes,
      /** 手动通知差异计算完成。 */
      updated: () => queueMicrotask(() => updates.forEach((fn) => fn())),
      /** 触发编辑器尺寸改变后的回调。 */
      layoutUpdated: () => layouts.forEach((fn) => fn()),
      /** 通知视图当前选区已发生变化。 */
      selectionUpdated: () => cursors.get(1)?.(),
      /** 替换对比中使用的两侧模型。 */
      setModel: () => diff.updated(),
      /** 记录对比编辑器接收的布局选项。 */
      updateOptions() {},
      dispose: vi.fn(),
    };
    mock.diff = diff;
    return diff;
  });
  clearBuffer(path);
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null });
  useEditorStore.getState().openFile({ path, name: 'rollback.txt', content: 'before' });
  useHistoryStore.setState({ diff: null, historyWrite: null });
  historyList.mockResolvedValue([
    { timestamp: 20, bytes: 5, restoredFrom: 10 },
    { timestamp: 10, bytes: 5 },
  ]);
  historyRead.mockResolvedValue('older');
  mock.saveTab.mockImplementation(async (id, { replacement } = {}) => {
    if (replacement !== undefined)
      useEditorStore.getState().replaceTabContent(id, { content: replacement });
    return { ok: true };
  });
});
afterEach(() => {
  cleanup();
  clearBuffer(path);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the current history rows visible while refreshing', async () => {
  const view = render(<Timeline />);
  fireEvent.click(screen.getByRole('button', { name: '本地历史' }));
  await waitFor(() => expect(view.container.querySelectorAll('.timeline__item')).toHaveLength(2));
  let resolve;
  historyList.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'history.refresh' }));
  expect(view.container.querySelectorAll('.timeline__item')).toHaveLength(2);
  expect(view.container.querySelector('.moki-status-empty')).toBeNull();
  expect(view.container.querySelector('.timeline__body')).toHaveAttribute('aria-busy', 'true');
  await act(async () => resolve([{ timestamp: 30, bytes: 9 }]));
  expect(view.container.querySelectorAll('.timeline__item')).toHaveLength(1);
  expect(view.container.querySelector('.timeline__size')).toHaveTextContent('9 B');
});

it('ignores an old file refresh when the active file changes', async () => {
  const view = render(<Timeline />);
  await waitFor(() => expect(view.container.querySelectorAll('.timeline__item')).toHaveLength(2));
  let resolve;
  historyList.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'history.refresh' }));
  historyList.mockResolvedValueOnce([{ timestamp: 40, bytes: 12 }]);
  act(() =>
    useEditorStore
      .getState()
      .openFile({ path: 'C:/notes/other.md', name: 'other.md', content: '' }),
  );
  await waitFor(() =>
    expect(view.container.querySelector('.timeline__size')).toHaveTextContent('12 B'),
  );
  await act(async () => resolve([{ timestamp: 30, bytes: 9 }]));
  expect(view.container.querySelector('.timeline__size')).toHaveTextContent('12 B');
});

it('keeps an already confirmed empty history state visible while refreshing', async () => {
  historyList.mockResolvedValueOnce([]);
  const view = render(<Timeline />);
  await waitFor(() => expect(view.container.querySelector('.moki-status-empty')).not.toBeNull());
  let resolve;
  historyList.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'history.refresh' }));
  expect(view.container.querySelector('.moki-status-empty')).not.toBeNull();
  await act(async () => resolve([]));
});

it('starts collapsed so the file tree keeps the vertical space', async () => {
  render(<Timeline />);
  expect(screen.getByRole('button', { name: '本地历史' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(screen.queryByRole('img', { name: '回滚记录' })).toBeNull();
});

it('shows a rollback icon and its source on the marked entry, while old plain entries remain selectable', async () => {
  render(<Timeline />);
  // 时间线默认收起，先展开再断言列表内容。
  fireEvent.click(screen.getByRole('button', { name: '本地历史' }));
  const icon = await screen.findByRole('img', { name: '回滚记录' });
  expect(screen.getAllByRole('img', { name: '回滚记录' })).toHaveLength(1);
  expect(icon).not.toHaveAttribute('title');
  fireEvent.mouseEnter(icon);
  expect(await screen.findByRole('tooltip')).toHaveTextContent(new Date(10).toLocaleString());
  fireEvent.click(icon.closest('button'));
  await waitFor(() =>
    expect(useHistoryStore.getState().diff).toEqual({
      tabId: path,
      originalPath: path,
      timestamp: 20,
      content: 'older',
    }),
  );
  expect(historyRead).toHaveBeenCalledWith(path, 20);
});

it.each(['before', 'older', 'older\n\n'])(
  'records every successful rollback even from content %j',
  async (current) => {
    useEditorStore.getState().replaceTabContent(path, { content: current });
    useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
    render(<HistoryDiffView />);
    fireEvent.click(screen.getByRole('button', { name: '恢复此版本' }));
    await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
    await waitFor(() => expect(useHistoryStore.getState().historyWrite).toEqual({ path }));
    expect(historyCapture.mock.calls).toEqual([
      [path, current],
      [path, 'older', { force: true, restoredFrom: 10 }],
    ]);
    expect(mock.saveTab).toHaveBeenCalledWith(path, { replacement: 'older' });
    expect(getBuffer(path)).toBe('older');
    expect(historyCapture.mock.invocationCallOrder[1]).toBeGreaterThan(
      mock.saveTab.mock.invocationCallOrder[0],
    );
  },
);

it('waits for a successful save before labeling a rollback, and keeps the diff open if saving fails', async () => {
  let finish;
  mock.saveTab.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
  render(<HistoryDiffView />);
  fireEvent.click(screen.getByRole('button', { name: '恢复此版本' }));
  await waitFor(() => expect(mock.saveTab).toHaveBeenCalled());
  expect(historyCapture).not.toHaveBeenCalled();
  await act(async () => finish({ ok: false }));
  expect(historyCapture).not.toHaveBeenCalled();
  expect(useHistoryStore.getState().diff).not.toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('history.applyFailed');
  expect(screen.getByRole('button', { name: '恢复此版本' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '关闭对比' }));
  expect(getBuffer(path)).toBe('before');
});

it('keeps a newer comparison open when an earlier save finishes', async () => {
  let finish;
  mock.saveTab.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
  render(<HistoryDiffView />);
  fireEvent.click(screen.getByRole('button', { name: '恢复此版本' }));
  const next = { tabId: path, timestamp: 20, content: 'another revision' };
  act(() => useHistoryStore.getState().setDiff(next));
  await act(async () => finish({ ok: true }));
  expect(useHistoryStore.getState().diff).toBe(next);
});

it('enables Apply for selected changed lines and saves only those lines', async () => {
  useEditorStore.getState().replaceTabContent(path, { content: 'a\nB\nC' });
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'a\nb\nc' } });
  mock.changes = [
    {
      originalStartLineNumber: 2,
      originalEndLineNumber: 3,
      modifiedStartLineNumber: 2,
      modifiedEndLineNumber: 3,
    },
  ];
  mock.selection = { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 1 };
  render(<HistoryDiffView />);
  await waitFor(() => expect(mock.models).toHaveLength(2));
  expect(mock.createDiff.mock.calls[0][1]).toMatchObject({
    readOnly: false,
    originalEditable: false,
    renderMarginRevertIcon: false,
  });
  expect(screen.getByRole('button', { name: '应用修改' })).toBeDisabled();
  act(() => {
    mock.selection = { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 1 };
    mock.diff.selectionUpdated();
  });
  expect(screen.getByRole('button', { name: '应用修改' })).toBeDisabled();
  act(() => {
    mock.selection = { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 2 };
    mock.diff.selectionUpdated();
  });
  expect(getBuffer(path)).toBe('a\nB\nC');
  expect(historyCapture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '应用选中差异' }));
  await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
  expect(getBuffer(path)).toBe('a\nb\nC');
  await waitFor(() =>
    expect(historyCapture).toHaveBeenLastCalledWith(path, 'a\nb\nC', { force: true }),
  );
});

it('saves the edited draft when a changed line is also selected', async () => {
  useEditorStore.getState().replaceTabContent(path, { content: 'a\nB\nC' });
  useHistoryStore.getState().setDiff({ tabId: path, timestamp: 10, content: 'a\nb\nc' });
  mock.changes = [
    {
      originalStartLineNumber: 2,
      originalEndLineNumber: 3,
      modifiedStartLineNumber: 2,
      modifiedEndLineNumber: 3,
    },
  ];
  mock.selection = { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 2 };
  render(<HistoryDiffView />);
  await waitFor(() => expect(screen.getByRole('button', { name: '应用选中差异' })).toBeEnabled());
  act(() => mock.models[1].setValue('a\nB\nEdited'));
  fireEvent.click(screen.getByRole('button', { name: '应用修改' }));
  await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
  expect(getBuffer(path)).toBe('a\nB\nEdited');
});

it('uses icon-only actions and the shared tooltip even while Apply is disabled', async () => {
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
  mock.selection = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  const { container } = render(<HistoryDiffView />);
  for (const name of ['关闭对比', '应用修改', '恢复此版本']) {
    const button = screen.getByRole('button', { name });
    expect(button.textContent).toBe('');
    expect(button.querySelector('svg')).not.toBeNull();
  }
  expect(container.querySelector('[title]')).toBeNull();
  const apply = screen.getByRole('button', { name: '应用修改' });
  expect(apply).toBeDisabled();
  fireEvent.mouseEnter(apply.parentElement);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('应用修改');
});

it('renders Markdown blocks with folded context and applies only the reverted change', async () => {
  const doc = 'C:/notes/rendered-diff.md';
  const context = Array.from({ length: 15 }, (_, index) => `## Context ${index + 1}`);
  const original = ['# Earlier heading', ...context, '- [ ] Original task'].join('\n');
  const current = ['# Current heading', ...context, '- [x] Current task'].join('\n');
  useEditorStore.getState().openFile({ path: doc, name: 'rendered-diff.md', content: current });
  useHistoryStore.getState().setDiff({ tabId: doc, content: original, timestamp: 10 });
  mock.changes = [1, 17].map((line) => ({
    originalStartLineNumber: line,
    originalEndLineNumber: line,
    modifiedStartLineNumber: line,
    modifiedEndLineNumber: line,
  }));
  const { container } = render(
    <>
      <Timeline />
      <HistoryDiffView />
    </>,
  );
  const removed = container.querySelector('[data-history-background][data-kind="removed"]');
  expect(
    removed.closest('.history-markdown-diff__row').querySelector('[data-history-background][data-side="modified"]'),
  ).toHaveAttribute('data-kind', 'added');
  const fold = container.querySelector('.history-markdown-diff__fold');
  expect(fold).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(fold);
  expect(container.querySelector('.history-markdown-diff__fold')).toBeNull();
  const collapse = container.querySelectorAll('.history-markdown-diff__fold-action');
  expect([...collapse].map((button) => button.dataset.side)).toEqual(['original', 'modified']);
  fireEvent.click(collapse[0]);
  expect(container.querySelectorAll('.history-markdown-diff__fold')).toHaveLength(2);
  const revert = container.querySelector('.history-markdown-diff__revert');
  expect(revert).toBeEnabled();
  fireEvent.click(revert);
  expect(container.querySelector('.history-diff__editor')).toBeNull();
  const expected = ['# Earlier heading', ...context, '- [x] Current task'].join('\n');
  await waitFor(() => expect(mock.saveTab).toHaveBeenCalledWith(doc, { replacement: expected }));
  expect(useHistoryStore.getState().diff).not.toBeNull();
  expect(getBuffer(doc)).toBe(expected);
  await waitFor(() =>
    expect(historyList.mock.calls.filter(([path]) => path === doc)).toHaveLength(2),
  );
  clearBuffer(doc);
});

it('shows the historical content hash and time on the left, Now on the right, and follows the split', async () => {
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'abc' } });
  const { container } = render(<HistoryDiffView />);
  const left = screen.getByRole('group', { name: '本地历史' });
  const right = screen.getByRole('group', { name: '现在' });
  await waitFor(() => expect(left.querySelector('code')).toHaveTextContent('ba7816bf'));
  expect(left).toHaveTextContent('rollback.txt');
  expect(left.querySelector('time')).toHaveAttribute('datetime', new Date(10).toISOString());
  expect(left.querySelector('time')).toHaveTextContent(new Date(10).toLocaleString());
  expect(right).toHaveTextContent('rollback.txt现在');
  expect(right.querySelector('time, code')).toBeNull();
  expect(container.querySelector('.history-diff__hint')).toBeNull();
  const headers = container.querySelector('.history-diff__files');
  expect(headers.style.getPropertyValue('--history-split')).toBe('400px');
  act(() => {
    mock.splitOffset = 260;
    mock.diff.layoutUpdated();
  });
  expect(headers.style.getPropertyValue('--history-split')).toBe('260px');
  act(() =>
    useHistoryStore.setState({ diff: { tabId: path, timestamp: 20, content: 'new content' } }),
  );
  expect(left.querySelector('code')).toBeNull();
  await waitFor(() => expect(left.querySelector('code')).not.toBeNull());
  expect(left.querySelector('code')).not.toHaveTextContent('ba7816bf');
});

it('does not create a diff before theme initialization finishes or after the view was closed', async () => {
  let ready;
  mock.init.mockReturnValue(
    new Promise((resolve) => {
      ready = resolve;
    }),
  );
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
  const view = render(<HistoryDiffView />);
  await waitFor(() => expect(mock.init).toHaveBeenCalled());
  expect(mock.createDiff).not.toHaveBeenCalled();
  view.unmount();
  await act(async () => ready());
  expect(mock.createDiff).not.toHaveBeenCalled();
});

it('undoes draft edits and closes without applying the remaining draft', async () => {
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
  render(<HistoryDiffView />);
  await waitFor(() => expect(mock.models).toHaveLength(2));
  act(() => mock.models[1].setValue('draft'));
  act(() => mock.models[1].setValue('another draft'));
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true });
  expect(mock.models[1].getValue()).toBe('draft');
  expect(screen.getByRole('button', { name: '应用修改' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '关闭对比' }));
  expect(getBuffer(path)).toBe('before');
  expect(mock.saveTab).not.toHaveBeenCalled();
  expect(historyCapture).not.toHaveBeenCalled();
  expect(useHistoryStore.getState().diff).toBeNull();
});

it.each(['before', 'a\nb\n', ''])(
  'shows No changes for identical content %j, including normalized line endings',
  async (content) => {
    useEditorStore.getState().replaceTabContent(path, { content });
    useHistoryStore.setState({
      diff: { tabId: path, timestamp: 10, content: content.replace(/\n/g, '\r\n') },
    });
    const { container } = render(<HistoryDiffView />);
    expect(screen.getByRole('status')).toHaveTextContent('没有更改');
    expect(container.querySelector('.history-diff__editor')).toBeNull();
    expect(screen.getByRole('group', { name: '现在' })).toBeVisible();
    expect(screen.getByRole('button', { name: '应用修改' })).toBeDisabled();
    await waitFor(() => expect(mock.models).toHaveLength(0));
  },
);

it('keeps a fully restored draft applicable and keeps the editor alive to reveal new differences', async () => {
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
  const { container } = render(<HistoryDiffView />);
  await waitFor(() => expect(mock.models).toHaveLength(2));
  expect(screen.queryByRole('status')).toBeNull();
  expect(container.querySelector('.history-diff__editor')).toBeVisible();
  act(() => mock.models[1].setValue('older'));
  // 正在校订的草稿短暂与左栏一致时也不能销毁焦点或隐藏编辑器。
  expect(screen.queryByRole('status')).toBeNull();
  expect(container.querySelector('.history-diff__editor')).toBeVisible();
  expect(mock.diff.dispose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '应用修改' })).toBeEnabled();
  act(() => mock.models[1].setValue('another change'));
  expect(screen.queryByRole('status')).toBeNull();
  expect(container.querySelector('.history-diff__editor')).toBeVisible();
  act(() => mock.models[1].setValue('older'));
  fireEvent.click(screen.getByRole('button', { name: '应用修改' }));
  await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
  expect(getBuffer(path)).toBe('older');
  await waitFor(() =>
    expect(historyCapture).toHaveBeenLastCalledWith(path, 'older', { force: true }),
  );
});

it('does not render loading placeholders or reveal the comparison view before the editor is ready', async () => {
  let resolveInit;
  mock.init.mockReturnValue(
    new Promise((resolve) => {
      resolveInit = resolve;
    }),
  );
  useHistoryStore.setState({ diff: { tabId: path, timestamp: 10, content: 'older' } });
  const { container } = render(<HistoryDiffView />);
  expect(container.querySelector('.history-diff')).toHaveAttribute('data-ready', 'false');
  expect(screen.queryByText('editor.loading')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();

  await act(async () => resolveInit());
  await waitFor(() =>
    expect(container.querySelector('.history-diff')).toHaveAttribute('data-ready', 'true'),
  );

  const mdPath = 'C:/notes/no-loading-state.md';
  useEditorStore.getState().openFile({ path: mdPath, name: 'no-loading-state.md', content: '# Current' });
  act(() => {
    useHistoryStore.getState().setDiff({ tabId: mdPath, timestamp: 20, content: '# Older' });
  });
  expect(container.querySelector('.history-diff')).toHaveAttribute('data-ready', 'false');
  expect(screen.queryByText('editor.loading')).toBeNull();
  clearBuffer(mdPath);
});

it('改后缀的本地版本分别使用当时和当前的文件图标及源码语言，正文相同也能打开', async () => {
  const current = 'C:/notes/component.ts';
  useEditorStore.getState().openFile({ path: current, name: 'component.ts', content: 'same' });
  historyList.mockResolvedValueOnce([{ timestamp: 88, bytes: 4, originalPath: 'C:/notes/component.html' }]);
  historyRead.mockResolvedValueOnce('same');
  const { container } = render(<><Timeline /><HistoryDiffView /></>);
  fireEvent.click(screen.getByRole('button', { name: '本地历史' }));
  await waitFor(() => expect(container.querySelector('.timeline__item')).not.toBeNull());
  fireEvent.click(container.querySelector('.timeline__item'));
  await waitFor(() => expect(mock.models).toHaveLength(2));
  expect(historyRead).toHaveBeenCalledWith(current, 88);
  expect(mock.models.map((model) => model.language)).toEqual(['html', 'typescript']);
  const [left, right] = container.querySelectorAll('.history-diff__file');
  expect(left).toHaveTextContent('component.html');
  expect(right).toHaveTextContent('component.ts');
  expect(right).toHaveTextContent('workspaceDiff.status.renamed');
  expect(left.querySelector('.comparison-file__icon').src).toBeTruthy();
  expect(left.querySelector('.comparison-file__icon').src).not.toBe(right.querySelector('.comparison-file__icon').src);
  expect(container.querySelector('.history-diff__unchanged')).toHaveTextContent('history.sameText');
  expect(container.querySelector('.history-diff__empty')).toBeNull();
});
