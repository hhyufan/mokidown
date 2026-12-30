import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Modal } from './Popups';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('merges wrapper classes without emitting warnings when the dialog updates', () => {
  // 日志弹窗订阅了控制台警告，每次渲染都发出弃用警告会触发无限更新。
  const errors = vi.spyOn(console, 'error');
  const props = {
    open: true,
    centered: true,
    wrapClassName: 'outer',
    classNames: { wrapper: 'wrapper', body: 'body' },
  };
  const { rerender } = render(<Modal {...props}>第一条</Modal>);
  rerender(<Modal {...props}>第二条</Modal>);
  expect(screen.getByRole('dialog').parentElement).toHaveClass(
    'moki-ui-modal-centered',
    'outer',
    'wrapper',
  );
  expect(screen.getByText('第二条')).toHaveClass('body');
  expect(errors).not.toHaveBeenCalledWith(expect.stringContaining('wrapClassName'));
});

it('unmounts the dialog content after close when destroyOnHidden is set', async () => {
  /** 查找当前可交互的弹窗容器。 */
  const dialog = (open) => (
    <Modal open={open} destroyOnHidden>
      <input defaultValue="新文件" />
    </Modal>
  );
  const { rerender } = render(dialog(true));
  const field = screen.getByRole('textbox');
  rerender(dialog(false));
  await waitFor(() => expect(field).not.toBeInTheDocument());
  rerender(dialog(true));
  expect(screen.getByRole('textbox')).not.toBe(field);
});
