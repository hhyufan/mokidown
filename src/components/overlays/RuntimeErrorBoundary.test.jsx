import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useRuntimeLogStore } from '@/services/runtimeLogs';
import RuntimeErrorBoundary from './RuntimeErrorBoundary';

globalThis.React = React;

it('子树渲染失败时保留外围界面，允许打开日志查看出错组件', () => {
  const failure = new Error('render fixture failed');
  /** 渲染时主动抛错以触发运行时边界。 */
  const Broken = () => { throw failure; };
  // jsdom 也会收到 React 在开发模式中刻意重放的异常。仅拦截这一份测试错误。
  /** 判定日志是否属于用例主动制造的异常。 */
  const expectedError = (event) => {
    if (event.error === failure) event.preventDefault();
  };
  window.addEventListener('error', expectedError);
  const originalError = console.error;
  const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
    if (!String(args[0]).includes('The above error occurred in the <Broken> component')) originalError(...args);
  });
  try {
    render(<>
      <span>Outside the boundary</span>
      <RuntimeErrorBoundary><Broken /></RuntimeErrorBoundary>
    </>);
    expect(screen.getByText('Outside the boundary')).toBeInTheDocument();
    expect(useRuntimeLogStore.getState().entries[0]).toMatchObject({
      source: 'React', level: 'error', message: 'render fixture failed',
    });
    expect(useRuntimeLogStore.getState().entries[0].detail).toContain('Broken');
    fireEvent.click(screen.getByRole('button', { name: /View error log|查看错误日志/ }));
    expect(useRuntimeLogStore.getState().open).toBe(true);
  } finally {
    window.removeEventListener('error', expectedError);
    consoleError.mockRestore();
    useRuntimeLogStore.setState({ entries: [], open: false });
  }
});
