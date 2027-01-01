import { afterEach, expect, it, vi } from 'vitest';
import { bareAny, createHoverStartup, hasHover, lastWordPosition } from './lspHover';

afterEach(() => {
  vi.useRealTimers();
});

it('区分空结果、孤立 any、标记代码和附带说明的真实类型', () => {
  expect(hasHover({ contents: [{ value: '  ' }, ''] })).toBe(false);
  expect(hasHover({ contents: [{ language: 'py', value: 'int' }] })).toBe(true);
  expect(bareAny({ contents: { kind: 'markdown', value: '```typescript\r\nany\r\n```' } })).toBe(
    true,
  );
  expect(bareAny({ contents: [{ language: 'ts', value: 'any' }, '保留说明'] })).toBe(false);
  expect(bareAny({ contents: 'const value: any' })).toBe(false);
});

it('词尾校正不会跨行、跳过分隔符或落入 UTF-16 代理对中间', () => {
  const word = { word: 'ab𐐀', startColumn: 1, endColumn: 5 };
  expect(lastWordPosition({ lineNumber: 3, column: 5 }, word)).toEqual({
    lineNumber: 3,
    column: 3,
  });
  expect(lastWordPosition({ lineNumber: 3, column: 1 }, word)).toBeNull();
  expect(lastWordPosition({ lineNumber: 3, column: 6 }, word)).toBeNull();
});

it('索引进度结束后唤醒仍在原位的悬停，等待有时限且可取消', async () => {
  vi.useFakeTimers();
  const startup = createHoverStartup();
  startup.opened();
  startup.progress({ token: 0, value: { kind: 'begin' } });
  startup.progress({ token: 'scan', value: { kind: 'begin' } });
  const complete = startup.workspace();
  startup.ready();
  startup.progress({ token: 0, value: { kind: 'end' } });
  expect(vi.getTimerCount()).toBe(1);
  startup.progress({ token: 'scan', value: { kind: 'end' } });
  await vi.advanceTimersByTimeAsync(201);
  expect(await complete).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  startup.progress({ token: 'unfinished', value: { kind: 'begin' } });
  const pending = startup.workspace();
  startup.cancel();
  await pending;
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(45001);
  expect(await startup.workspace()).toBe(false);
});

it('光标移出和正文变更都会立即释放悬停等待，超时后不再延迟普通请求', async () => {
  vi.useFakeTimers();
  const startup = createHoverStartup();
  startup.opened();
  let cancel;
  const dispose = vi.fn();
  const capability = startup.capability({
    /** 模拟 Monaco 取消令牌，观察等待是否撤销订阅。 */
    onCancellationRequested(callback) {
      cancel = callback;
      return { dispose };
    },
  });
  expect(vi.getTimerCount()).toBe(1);
  cancel();
  await capability;
  expect(dispose).toHaveBeenCalledTimes(1);
  const index = startup.index();
  startup.cancel();
  await index;
  expect(vi.getTimerCount()).toBe(0);
  const pending = startup.capability();
  await vi.advanceTimersByTimeAsync(10001);
  await pending;
  await startup.capability();
  expect(startup.cold()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
