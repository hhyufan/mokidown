import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import { useOutlineJumpWhenReady } from './useOutlineJumpWhenReady';

afterEach(() => {
  cleanup();
  clearBuffer('jump');
});

/** 挂载等待编辑器就绪的大纲跳转逻辑。 */
function mount() {
  const refresh = vi.fn();
  const navigate = vi.fn();
  const initialProps = { tabId: 'jump', content: 'old', pending: false, refresh };
  const hook = renderHook((props) => useOutlineJumpWhenReady(props, navigate), { initialProps });
  /** 更新目标文档或就绪条件以驱动跳转。 */
  const update = (props) => hook.rerender({ ...initialProps, ...props });
  return {
    refresh,
    navigate,
    update,
    /** 记录大纲定位最终使用的文档位置。 */
    jump: (line) => act(() => hook.result.current({ line })),
  };
}

it('当前正文直接跳转，连续点击旧条目只执行最后一次并等待后台分析和视图提交', () => {
  const { refresh, navigate, update, jump } = mount();
  jump(1);
  expect(navigate).toHaveBeenCalledWith({ line: 1 });
  expect(refresh).not.toHaveBeenCalled();
  setBuffer('jump', 'new');
  jump(2);
  expect(refresh).toHaveBeenCalledTimes(1);
  update({ content: 'new', pending: true });
  jump(3);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledTimes(1);
  update({ content: 'new' });
  expect(navigate).toHaveBeenLastCalledWith({ line: 3 });
  update({ content: 'new', pending: false });
  expect(navigate).toHaveBeenCalledTimes(2);
});

it('继续输入、切换文档或隐藏预览后，迟到的跳转不能再抢走当前焦点', () => {
  const { navigate, update, jump } = mount();
  setBuffer('jump', 'new');
  jump(2);
  setBuffer('jump', 'newer');
  update({ content: 'new' });
  update({ content: 'newer', pending: true });
  jump(3);
  update({ tabId: 'other', content: 'newer' });
  update({ content: 'newer', pending: true });
  jump(4);
  update({ tabId: null, content: 'newer' });
  update({ content: 'newer' });
  expect(navigate).not.toHaveBeenCalled();
});
