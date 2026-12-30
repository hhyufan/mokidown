import * as React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import useProblemsStore from '@store/useProblemsStore';
import MarkdownPreview from './MarkdownPreview';

const actions = vi.hoisted(() => ({ openFileFromPath: vi.fn() }));
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => actions,
}));
vi.mock('./MarkdownCodePre', () => ({
  /** 在用例中省略 MarkdownCodePre 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
vi.mock('./MermaidRenderer', () => ({
  /** 在用例中省略 MermaidRenderer 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));

const original = useEditorStore.getState();
const source = {
  id: 'source',
  path: '/notes/main.md',
  name: 'main.md',
  content: '[打开 L3](./file.txt#L12-15) [普通链接](./other.md)',
};
const target = { id: 'target', path: '/notes/file.txt', name: 'file.txt', content: 'text' };
const other = { id: 'other', path: '/notes/other.md', name: 'other.md', content: 'other' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('React', React);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  actions.openFileFromPath.mockReset();
  useEditorStore.setState({
    tabs: [source, target, other],
    tabRenderList: [source, target, other],
    activeTabId: source.id,
    viewMode: 'split',
  });
});
afterEach(() => {
  cleanup();
  useEditorStore.setState(original, true);
  useProblemsStore.setState({ pendingJump: null });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('目标模型延迟挂载时只保留该标签的起始行，切走即撤销', async () => {
  actions.openFileFromPath.mockImplementation(async () => {
    useEditorStore.setState({ activeTabId: target.id });
    return true;
  });
  const view = render(<MarkdownPreview />);
  await act(async () => fireEvent.click(view.getByText('打开 L3')));
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  const start = { line: 11, character: 0 };
  expect(useProblemsStore.getState().pendingJump).toMatchObject({
    tabId: target.id,
    range: { start, end: start },
  });
  act(() => useEditorStore.setState({ activeTabId: source.id }));
  expect(useProblemsStore.getState().pendingJump).toBeNull();
});

it('打开失败不广播延时行号，也不覆盖已有的诊断定位', async () => {
  actions.openFileFromPath.mockResolvedValue(false);
  useProblemsStore.getState().requestJump({ tabId: source.id, range: {} });
  const pending = useProblemsStore.getState().pendingJump;
  const stale = vi.fn();
  window.addEventListener('editor:jump-to-line', stale);
  try {
    const view = render(<MarkdownPreview />);
    await act(async () => fireEvent.click(view.getByText('打开 L3')));
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(stale).not.toHaveBeenCalled();
    expect(useProblemsStore.getState().pendingJump).toBe(pending);
  } finally {
    window.removeEventListener('editor:jump-to-line', stale);
  }
});

it.each(['点击普通链接', '手动切换标签再切回'])('%s使上一次慢读盘失效', async (action) => {
  let current;
  let finish;
  actions.openFileFromPath.mockImplementationOnce((_path, _name, options) => {
    current = options?.isCurrent;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const view = render(<MarkdownPreview />);
  fireEvent.click(view.getByText('打开 L3'));
  expect(current?.()).toBe(true);
  if (action === '点击普通链接') {
    fireEvent.click(view.getByText('普通链接'));
  } else {
    act(() => {
      useEditorStore.setState({ activeTabId: other.id });
      useEditorStore.setState({ activeTabId: source.id });
    });
  }
  expect(current()).toBe(false);
  await act(async () => finish(false));
  expect(useProblemsStore.getState().pendingJump).toBeNull();
});
