import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore, { getEditorViewMode, SETTINGS_TAB_ID } from '@store/useEditorStore';
import useScriptStore from '@store/useScriptStore';
import { hasBuffer, registerEditorBufferFlusher, setBuffer } from '@utils/editorBuffer';
import { mergeEdits, registerPluginEditor } from '@/services/pluginEditor';
import { startDemo } from './demoSession';

const editor = useEditorStore.getState;
const cleanup = [];

beforeEach(() => {
  vi.useFakeTimers();
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null, viewMode: 'edit' });
  useScriptStore.setState({ open: false, toolTab: 'terminal', runId: null });
});

afterEach(() => {
  for (const stop of cleanup.splice(0)) stop();
  editor().closeTabs(editor().tabs.map((tab) => tab.id));
  vi.useRealTimers();
});

/** 和真实编辑器一样先写回正文、打脏标记，再返回实际应用的原文。 */
function mountEditor(id) {
  const apply = vi.fn((edits) => {
    const next = mergeEdits(editor().getTabContent(id), edits);
    setBuffer(id, next);
    editor().markTabDirty(id);
    return next;
  });
  cleanup.push(registerPluginEditor(() => id, apply));
  return apply;
}

it('跳过并回收示例，不触碰原草稿、原焦点和全局模式', () => {
  const original = editor().createUntitledTab({ name: '草稿.md', content: '未保存' });
  editor().createUntitledTab(null, { activate: false });
  const demo = startDemo('zh-CN');
  expect(getEditorViewMode(editor())).toBe('preview');
  demo.show('split');
  expect(getEditorViewMode(editor())).toBe('split');
  expect(editor().viewMode).toBe('edit');
  const apply = mountEditor(demo.id);
  demo.play('split');
  demo.dispose();
  vi.runAllTimers();
  expect(apply).not.toHaveBeenCalled();
  expect(hasBuffer(demo.id)).toBe(false);
  expect(editor().getActiveTab()).toMatchObject({
    id: original,
    content: '未保存',
    modified: true,
  });
  expect(getEditorViewMode(editor())).toBe('edit');
});

it('等待实例就绪后演示一次薄涂和勾选，自动编辑不留下草稿', () => {
  const demo = startDemo('en');
  let mounted = false;
  demo.play('writing', {
    /** 模拟首屏编辑器在较慢设备上延迟就绪。 */
    point: () => mounted,
  });
  vi.advanceTimersByTime(9500);
  const apply = mountEditor(demo.id);
  mounted = true;
  vi.runAllTimers();
  const count = apply.mock.calls.length;
  expect(count).toBeGreaterThan(5);
  demo.play('writing');
  vi.runAllTimers();
  expect(apply).toHaveBeenCalledTimes(count);
  expect(editor().getTabContent(demo.id)).not.toContain('moki-text-color');
  demo.play('wash', { fast: true });
  vi.runAllTimers();
  expect(editor().getTabContent(demo.id)).toContain('>a single idea</span>');
  demo.play('tasks');
  vi.runAllTimers();
  expect(editor().getTabContent(demo.id)).toContain('data-moki-color="#f97316"');
  expect(editor().getTabContent(demo.id)).toContain('- [x] Take notes');
  expect(editor().getActiveTab().modified).toBe(false);
  demo.dispose();
  expect(editor().tabs).toHaveLength(0);
});

it('离开步骤会取消尚在等待编辑器挂载的操作', () => {
  const demo = startDemo('zh');
  const cancel = demo.play('writing');
  vi.advanceTimersByTime(1200);
  cancel();
  const apply = mountEditor(demo.id);
  vi.runAllTimers();
  expect(apply).not.toHaveBeenCalled();
  demo.dispose();
});

it('在源码和分栏动画中提前翻页，后续仍有完整的任务和大纲', () => {
  const demo = startDemo('zh');
  // 新视图尚未注册编辑器时直接跳到分栏。
  demo.prepare('split');
  expect(editor().getTabContent(demo.id)).toContain('### 从灵感开始');
  mountEditor(demo.id);
  const stop = demo.play('split');
  vi.advanceTimersByTime(1100);
  stop();
  demo.prepare('console');
  expect(editor().getTabContent(demo.id)).toContain('- [x] 写下新的故事');
  demo.prepare('files');
  expect(editor().getTabContent(demo.id)).not.toContain('## 雨天的书店');
  demo.prepare('project');
  expect(editor().getTabContent(demo.id)).toContain('## 雨天的书店');
  expect(editor().getActiveTab().modified).toBe(false);
  demo.dispose();
  expect(editor().tabs).toHaveLength(0);
});

it('文件切换使用独立示例，重播复用标签，退出保留接手的阅读清单', () => {
  useEditorStore.setState({ sidebarVisible: true });
  const original = editor().createUntitledTab({ name: '阅读清单.md', content: '我的清单' });
  const demo = startDemo('zh');
  const draft = demo.id;
  /** 模拟正常前进与重播，侧栏动作完成后清除临时目录。 */
  function switchFile() {
    demo.prepare('files');
    expect(editor().activeTabId).toBe(draft);
    const stop = demo.play('files', { fast: true, done: vi.fn() });
    vi.runAllTimers();
    stop();
    expect(editor().getActiveTab()).toMatchObject({
      id: demo.id,
      name: '阅读清单.md',
      path: '',
      modified: false,
    });
    expect(editor().getTabContent(demo.id)).toMatch(/^# 阅读清单/);
    expect(editor().getTabContent(draft)).toMatch(/^# 写下新的想法/);
    return demo.id;
  }
  const list = switchFile();
  expect(list).not.toBe(original);
  expect(switchFile()).toBe(list);
  demo.prepare('outline');
  expect(editor().activeTabId).toBe(list);
  setBuffer(list, '我想读的书');
  editor().markTabDirty(list);
  demo.dispose();
  expect(editor().tabs.map((tab) => tab.id)).toEqual([original, list]);
  expect(editor().getTabContent(original)).toBe('我的清单');
  expect(editor().getTabContent(list)).toBe('我想读的书');
  expect(editor().getActiveTab()).not.toHaveProperty('tour');
});

it('接手后停止代演，后续说明和退出都保留用户输入与当前视图', () => {
  const demo = startDemo('zh');
  const apply = mountEditor(demo.id);
  demo.play('writing');
  vi.advanceTimersByTime(1200);
  const count = apply.mock.calls.length;
  expect(count).toBeGreaterThan(0);
  demo.takeOver();
  setBuffer(demo.id, '我来写');
  editor().markTabDirty(demo.id);
  demo.show('split');
  vi.runAllTimers();
  demo.dispose();
  expect(apply).toHaveBeenCalledTimes(count);
  expect(editor().getActiveTab()).toMatchObject({ id: demo.id, content: '我来写', modified: true });
  expect(editor().getActiveTab()).not.toHaveProperty('tour');
  expect(editor().tabRenderList.find((tab) => tab.id === demo.id)).not.toHaveProperty('tour');
  expect(getEditorViewMode(editor())).toBe('preview');
});

it('写入和清理前先收回尚未发布的编辑，不依赖脏标记', () => {
  const demo = startDemo('zh');
  const apply = mountEditor(demo.id);
  demo.play('writing');
  cleanup.push(
    registerEditorBufferFlusher(
      () => demo.id,
      () => setBuffer(demo.id, '尚未发布'),
    ),
  );
  vi.runAllTimers();
  demo.dispose();
  expect(apply).not.toHaveBeenCalled();
  expect(editor().getActiveTab()).toMatchObject({
    id: demo.id,
    content: '尚未发布',
    modified: true,
  });
});

it('切到其他标签后不写入、不切换模式，退出只移除干净示例', () => {
  const demo = startDemo('zh');
  const apply = mountEditor(demo.id);
  demo.play('writing');
  const other = editor().createUntitledTab({ name: '其他.md', content: '保留我' });
  demo.show('split');
  vi.runAllTimers();
  demo.dispose();
  expect(apply).not.toHaveBeenCalled();
  expect(editor().tabs).toHaveLength(1);
  expect(editor().getActiveTab()).toMatchObject({ id: other, content: '保留我' });
  expect(getEditorViewMode(editor())).toBe('edit');
});

it('退出时只收回导览打开的工具页，原有设置标签仍在', () => {
  editor().openSettingsTab();
  const demo = startDemo('zh');
  demo.show('console');
  expect(getEditorViewMode(editor())).toBe('split');
  demo.show('preferences');
  expect(useScriptStore.getState()).toMatchObject({ open: false, toolTab: 'terminal' });
  demo.dispose();
  expect(editor().tabs.map((tab) => tab.id)).toEqual([SETTINGS_TAB_ID]);
  expect(editor().activeTabId).toBe(SETTINGS_TAB_ID);
});
