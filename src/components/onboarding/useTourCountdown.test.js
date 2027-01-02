import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTourCountdown } from './useTourCountdown';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** 推进虚拟时钟并提交本轮倒计时的界面更新。 */
const tick = (ms) => act(() => {
  vi.advanceTimersByTime(ms);
});

it('从气泡出现起倒数，操作提前完成不重新计时', () => {
  const props = { round: 'split:0', enabled: false, playing: true, advance: vi.fn() };
  const { result, rerender } = renderHook(useTourCountdown, { initialProps: props });
  tick(7000);
  expect(props.advance).not.toHaveBeenCalled();
  rerender({ ...props, enabled: true });
  tick(2000);
  expect(result.current).toBe(3);
  rerender({ ...props, enabled: true, playing: false });
  tick(2999);
  expect(props.advance).not.toHaveBeenCalled();
  tick(1);
  expect(props.advance).toHaveBeenCalledOnce();
});

it('倒计时先结束时等动作播完，再留半秒；停留期间暂停会取消翻页', () => {
  const props = { round: 'mode:0', enabled: true, playing: true, advance: vi.fn() };
  const { result, rerender } = renderHook(useTourCountdown, { initialProps: props });
  tick(8400);
  expect(result.current).toBe(0);
  expect(props.advance).not.toHaveBeenCalled();
  rerender({ ...props, playing: false });
  tick(499);
  expect(props.advance).not.toHaveBeenCalled();
  rerender({ ...props, playing: false, enabled: false });
  tick(5000);
  expect(props.advance).not.toHaveBeenCalled();
  rerender({ ...props, round: 'mode:1' });
  expect(result.current).toBe(5);
  tick(6000);
  rerender({ ...props, round: 'mode:1', playing: false });
  tick(500);
  expect(props.advance).toHaveBeenCalledOnce();
});
