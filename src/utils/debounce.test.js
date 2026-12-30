import { afterEach, expect, it, vi } from 'vitest';
import { debounceByKey } from './debounce';
afterEach(() => vi.useRealTimers());

it('coalesces edits to each document without dropping another document save', () => {
  vi.useFakeTimers();
  const save = vi.fn();
  const schedule = debounceByKey(save, 1000);
  schedule('a', 'old'); schedule('b', 'other'); schedule('a', 'latest');
  vi.advanceTimersByTime(1000);
  expect(save.mock.calls).toEqual([['b', 'other'], ['a', 'latest']]);
  schedule('c', 'cancelled'); schedule.cancel();
  vi.advanceTimersByTime(1000);
  expect(save).toHaveBeenCalledTimes(2);
});

it('持续输入到达上限时采用最新参数，下一轮重新计时', () => {
  vi.useFakeTimers();
  const save = vi.fn();
  const schedule = debounceByKey(save, 1000, 2500);
  schedule('a', '0');
  vi.advanceTimersByTime(900);
  schedule('a', '1');
  schedule('b', '另一个文档');
  vi.advanceTimersByTime(900);
  schedule('a', '2');
  vi.advanceTimersByTime(699);
  expect(save.mock.calls).toEqual([['b', '另一个文档']]);
  vi.advanceTimersByTime(1);
  expect(save).toHaveBeenLastCalledWith('a', '2');
  schedule('a', '3');
  vi.advanceTimersByTime(999);
  expect(save).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(save).toHaveBeenLastCalledWith('a', '3');
});

it('单独取消一个键会清除其截止时间并保留其他任务', () => {
  vi.useFakeTimers();
  const save = vi.fn();
  const schedule = debounceByKey(save, 1000, 1500);
  schedule('a', '旧内容');
  schedule('b', '保留');
  vi.advanceTimersByTime(800);
  schedule.cancel('a');
  schedule('a', '新内容');
  vi.advanceTimersByTime(700);
  expect(save.mock.calls).toEqual([['b', '保留']]);
  vi.advanceTimersByTime(300);
  expect(save).toHaveBeenLastCalledWith('a', '新内容');
});
