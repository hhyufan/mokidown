import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import { useEditorBufferContent, useEditorBufferSnapshot } from './useEditorBufferContent';
afterEach(() => {
  cleanup();
  clearBuffer('a');
  clearBuffer('b');
  vi.useRealTimers();
});

it('切换时立即读取新标签的正文并取消旧标签的延迟更新', () => {
  vi.useFakeTimers();
  setBuffer('a', 'one');
  setBuffer('b', 'two');
  const { result, rerender } = renderHook(({ id }) => useEditorBufferContent(id), {
    initialProps: { id: 'a' },
  });
  act(() => {
    setBuffer('a', 'edited');
    vi.advanceTimersByTime(1);
  });
  rerender({ id: 'b' });
  expect(result.current).toBe('two');
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current).toBe('two');
  rerender({ id: 'a' });
  expect(result.current).toBe('edited');
});

it('树操作主动刷新时立即生效，先前排队的通知不会把内容改回旧版本', () => {
  vi.useFakeTimers();
  setBuffer('a', '旧标题');
  const { result } = renderHook(() => useEditorBufferSnapshot('a', '', 100));
  act(() => {
    setBuffer('a', '外部编辑');
    vi.advanceTimersByTime(1);
  });
  expect(result.current.content).toBe('旧标题');
  act(() => {
    setBuffer('a', '新增节点');
    result.current.refresh();
  });
  expect(result.current.content).toBe('新增节点');
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current.content).toBe('新增节点');
});

it('切到不需要正文的视图时取消延迟读取，返回时立即恢复最新草稿', () => {
  vi.useFakeTimers();
  setBuffer('a', 'first');
  const { result, rerender } = renderHook(({ id }) => useEditorBufferContent(id), {
    initialProps: { id: 'a' },
  });
  act(() => {
    setBuffer('a', 'pending');
    vi.advanceTimersByTime(1);
  });
  rerender({ id: null });
  act(() => {
    setBuffer('a', 'last');
    vi.advanceTimersByTime(1000);
  });
  expect(result.current).toBe('');
  rerender({ id: 'a' });
  expect(result.current).toBe('last');
});
