import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import { useKnowledgeTrees } from './useKnowledgeTrees';
import { readFileContent } from '@utils/tauriApi';

vi.mock('@utils/tauriApi', () => ({ readFileContent: vi.fn() }));
beforeEach(() => {
  useEditorStore.setState({ tabs: [] });
  readFileContent.mockReset();
  readFileContent.mockResolvedValue({ success: false });
});
afterEach(() => {
  cleanup();
  clearBuffer('tree');
});

it('loads inline, external references and the first companion, using unsaved buffers', async () => {
  useEditorStore.setState({
    tabs: [{ id: 'tree', path: '/notes/trees/shared.mgtree', content: 'Old' }],
  });
  setBuffer('tree', 'Live >js[2]');
  readFileContent.mockImplementation(async (path) => ({
    success: path === '/notes/main.mgtree',
    content: 'Companion',
  }));
  const { result } = renderHook(() =>
    useKnowledgeTrees('/notes/main.md', '```tree\nInline\n```\n```tree\n@tree(trees/shared)\n```'),
  );
  await waitFor(() =>
    expect(result.current.map((tree) => tree.source)).toEqual([
      'Inline',
      'Live >js[2]',
      'Companion',
    ]),
  );
  await act(async () => {
    setBuffer('tree', 'Updated');
  });
  await waitFor(() => expect(result.current[1].source).toBe('Updated'));
});

it('discards late reads from another document and clears absent companions', async () => {
  let finish;
  readFileContent.mockImplementation((path) =>
    path === '/notes/old.mgtree'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve({ success: false }),
  );
  const { result, rerender } = renderHook(({ path }) => useKnowledgeTrees(path, ''), {
    initialProps: { path: '/notes/old.md' },
  });
  rerender({ path: '/notes/new.md' });
  await act(async () => finish({ success: true, content: 'Wrong document' }));
  await waitFor(() => expect(result.current).toEqual([]));
});

it('普通标签修改时不重复探测知识树，树标签打开和关闭时更新来源', async () => {
  const tab = { id: 'main', path: '/notes/main.md', content: '' };
  useEditorStore.setState({ tabs: [tab] });
  readFileContent.mockImplementation(async (path) => ({
    success: path === '/notes/main.mgtree',
    content: 'disk',
  }));
  const { result } = renderHook(() => useKnowledgeTrees(tab.path, ''));
  await waitFor(() => expect(result.current[0]?.source).toBe('disk'));
  expect(readFileContent).toHaveBeenCalledOnce();
  await act(async () => useEditorStore.setState({ tabs: [{ ...tab, modified: true }] }));
  expect(readFileContent).toHaveBeenCalledOnce();
  const tree = { id: 'tree', path: '/notes/main.mgtree', content: 'memory' };
  await act(async () => useEditorStore.setState({ tabs: [tab, tree] }));
  expect(result.current[0]?.source).toBe('memory');
  await act(async () => useEditorStore.setState({ tabs: [tab] }));
  expect(result.current[0]?.source).toBe('disk');
  expect(readFileContent).toHaveBeenCalledTimes(2);
});

it('无路径草稿不影响显式引用回退到 trees 子目录', async () => {
  useEditorStore.setState({ tabs: [{ id: 'draft', path: null }] });
  readFileContent.mockImplementation(async (path) => ({
    success: path === '/notes/trees/ref.mgtree',
    content: 'fallback',
  }));
  const { result } = renderHook(() =>
    useKnowledgeTrees('/notes/main.md', '~~~TREE\n@tree(ref)\n~~~', true, false),
  );
  await waitFor(() => expect(result.current[0]?.source).toBe('fallback'));
});

it('切换文档后停止旧文档剩余的候选路径探测', async () => {
  let finish;
  readFileContent.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { unmount } = renderHook(() =>
    useKnowledgeTrees('/notes/main.md', '~~~tree\n@tree(other)\n~~~'),
  );
  unmount();
  await act(async () => finish({ success: false }));
  expect(readFileContent).toHaveBeenCalledOnce();
});
