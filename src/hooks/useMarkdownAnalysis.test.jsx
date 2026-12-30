import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { markdownAnalysis } from '@/services/markdownAnalysis';
import { useMarkdownAnalysis } from './useMarkdownAnalysis';

vi.mock('@/services/markdownAnalysis', () => ({ markdownAnalysis: { analyze: vi.fn() } }));
afterEach(cleanup);

it('长文 A → B → C 快速切换时跳过无人查看的 B，继续复用 A 的线程和结果', async () => {
  const { createMarkdownAnalysisClient } = await vi.importActual('@/services/markdownAnalysis');
  const worker = { postMessage: vi.fn(), terminate: vi.fn() };
  const client = createMarkdownAnalysisClient(() => worker);
  markdownAnalysis.analyze.mockImplementation(client.analyze);
  const source = 'x'.repeat(200001);
  const { result, rerender, unmount } = renderHook(
    (id) => useMarkdownAnalysis(id, id + source, 'footnotes'),
    { initialProps: 'A' },
  );
  /** 将带请求标识的分析结果送回钩子。 */
  const reply = async (id, footnotes) => {
    await act(async () => worker.onmessage({ data: { id, result: { footnotes } } }));
  };
  try {
    rerender('B');
    rerender('C');
    const first = worker.postMessage.mock.calls[0][0];
    await reply(first.id, 'A');
    expect(worker.postMessage.mock.calls.map(([message]) => message.content[0])).toEqual([
      'A',
      'C',
    ]);
    await reply(first.id, '迟到的 A');
    expect(result.current).toEqual({ value: '', pending: true });
    await reply(worker.postMessage.mock.calls[1][0].id, 'C');
    expect(result.current).toEqual({ value: 'C', pending: false });
    rerender('A');
    await act(async () => {});
    expect(result.current).toEqual({ value: 'A', pending: false });
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    expect(worker.terminate).not.toHaveBeenCalled();
  } finally {
    unmount();
    client.dispose();
    markdownAnalysis.analyze.mockReset();
  }
});

it('finishes the visible outline even if a concurrent analysis evicted its result', async () => {
  markdownAnalysis.analyze.mockResolvedValueOnce(null);
  const content = '# Still open\n\n' + 'x'.repeat(200001);
  const { result } = renderHook(() => useMarkdownAnalysis('current', content, 'outline'));
  await act(async () => {});
  expect(result.current.pending).toBe(false);
  expect(result.current.value[0].text).toBe('Still open');
});

it('keeps the current preview while analyzing and rejects late results after switching documents', async () => {
  const requests = [];
  markdownAnalysis.analyze.mockImplementation(
    () =>
      new Promise((resolve) => {
        requests.push(resolve);
      }),
  );
  const source = 'x'.repeat(200001);
  const { result, rerender } = renderHook(
    ({ id, content }) => useMarkdownAnalysis(id, content, 'footnotes'),
    {
      initialProps: { id: 'a', content: source },
    },
  );
  expect(result.current).toEqual({ value: '', pending: true });
  await act(async () => requests[0]({ footnotes: 'A' }));
  expect(result.current.value).toBe('A');
  rerender({ id: 'a', content: source + 'changed' });
  expect(result.current).toEqual({ value: 'A', pending: true });
  rerender({ id: 'b', content: source + 'other' });
  expect(result.current).toEqual({ value: '', pending: true });
  await act(async () => requests[1]({ footnotes: 'late A' }));
  expect(result.current.value).toBe('');
  await act(async () => requests[2]({ footnotes: 'B' }));
  expect(result.current).toEqual({ value: 'B', pending: false });
});
