import { afterEach, expect, it } from 'vitest';
import useEditorStore from './useEditorStore';

const state = useEditorStore.getState;
const original = state();
afterEach(() => useEditorStore.setState(original, true));

it('图片工具栏独立于 Markdown 显隐，旧布局快照不重置图片偏好', () => {
  state().applyLayoutSnapshot({ toolbarVisible: true, imageToolbarVisible: true });
  state().toggleImageToolbar();
  expect(state().toolbarVisible).toBe(true);
  expect(state().imageToolbarVisible).toBe(false);
  expect(JSON.parse(localStorage.getItem('mokidown-editor')).state.imageToolbarVisible).toBe(false);
  state().applyLayoutSnapshot({ toolbarVisible: false });
  expect(state().imageToolbarVisible).toBe(false);
  state().toggleImageToolbar();
  expect(state().imageToolbarVisible).toBe(true);
  expect(state().toolbarVisible).toBe(false);
});

it('导航自动宽度随文字增减，只有用户手动加宽才记住偏好', () => {
  state().setSidebarMinWidth(336.2);
  expect(state().sidebarWidth).toBe(337);
  state().setSidebarMinWidth(280);
  expect(state().sidebarWidth).toBe(280);
  state().setSidebarWidth(385);
  state().setSidebarMinWidth(421);
  expect(state().sidebarWidth).toBe(421);
  expect(JSON.parse(localStorage.getItem('mokidown-editor')).state.sidebarPreferredWidth).toBe(385);
  state().setSidebarMinWidth(280);
  expect(state().sidebarWidth).toBe(385);
  state().setSidebarWidth(280);
  state().setSidebarMinWidth(323);
  state().setSidebarMinWidth(285);
  expect(state().sidebarWidth).toBe(285);
});

it('布局快照没有指定宽度时保留现值，显式设置的宽度在重新测量后仍然有效', () => {
  const width = state().sidebarWidth;
  state().applyLayoutSnapshot({ toolbarVisible: false });
  expect(state().sidebarWidth).toBe(width);
  state().applyLayoutSnapshot({ sidebarWidth: 420 });
  state().setSidebarMinWidth(285);
  expect(state().sidebarWidth).toBe(420);
  state().setSidebarMinWidth(460);
  state().applyLayoutSnapshot({ sidebarWidth: 460, toolbarVisible: true });
  state().setSidebarMinWidth(300);
  expect(state().sidebarWidth).toBe(420);
});
