import { webcrypto } from 'node:crypto';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useConfigStore from '@store/useConfigStore';
import useExtensionStore from '@store/useExtensionStore';
import useThemeStore from '@store/useThemeStore';
import { sendToCustomEditorViews } from '@utils/pluginCustomEditorBus';
import PluginCustomEditorView from './PluginCustomEditorView';

vi.mock('./PluginUiBlocks', () => ({
  /** 在用例中省略 PluginUiBlocks 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
// jsdom 把沙箱当作同源页面，避免执行只应注入普通网页预览的脚本。
vi.mock('@utils/previewFrameBridge.js?raw', () => ({ default: '' }));

const tab = { id: 'doc:1', name: 'first.demo', content: '原始正文' };
const editor = { pluginId: 'test.plugin', id: 'test.html', kind: 'html', html: '<main></main>' };
const originalTheme = useThemeStore.getState().theme;
const originalConfig = useConfigStore.getState();
const originalExtensions = useExtensionStore.getState().installed;

afterEach(() => {
  cleanup();
  useThemeStore.setState({ theme: originalTheme });
  useConfigStore.setState(originalConfig, true);
  useExtensionStore.setState({ installed: originalExtensions });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 等待插件视图完成初始化。 */
function ready(frame) {
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: { type: 'mokidown:view-ready' },
    }),
  );
}

it('HTML 视图切换主题、链接偏好和壁纸后仍接收正文、配置与插件消息', async () => {
  vi.stubGlobal('crypto', webcrypto);
  useThemeStore.setState({ theme: 'light' });
  useConfigStore.setState({ openLinksInEditor: false, backgroundEnabled: false });
  const onReady = vi.fn();
  /** 渲染用例所需的自定义文档视图。 */
  const view = (content) => (
    <PluginCustomEditorView tab={{ ...tab, content }} customEditor={editor} onReady={onReady} />
  );
  const { rerender, unmount } = render(view(tab.content));
  const frame = screen.getByTitle(tab.name);
  const send = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {});
  /** 向视图投递模拟宿主消息。 */
  const post = () => sendToCustomEditorViews(editor.pluginId, editor.id, tab.id, '消息');
  ready(frame);
  await waitFor(() => expect(onReady).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'mokidown:view-init' }), '*');
  send.mockClear();

  act(() => useThemeStore.setState({ theme: 'dark' }));
  expect(send).toHaveBeenCalledWith({ type: 'mokidown:view-theme', theme: 'dark', tokens: expect.any(Object) }, '*');
  act(() => useConfigStore.setState({ openLinksInEditor: true }));
  act(() => useConfigStore.setState({ backgroundEnabled: true, defaultBackgroundEnabled: true }));
  expect(screen.getByTitle(tab.name)).toBe(frame);
  expect(post()).toBe(true);
  expect(send).toHaveBeenCalledWith({ type: 'mokidown:view-message', payload: '消息' }, '*');
  const pkg = { id: editor.pluginId, configuration: { fields: [{ key: 'label', type: 'text' }] } };
  act(() =>
    useExtensionStore.setState({ installed: [{ package: pkg, settings: { label: '示例' } }] }),
  );
  expect(send).toHaveBeenCalledWith(
    { type: 'mokidown:view-config', config: { label: '示例' } },
    '*',
  );
  rerender(view('更新正文'));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      {
        type: 'mokidown:view-document',
        document: expect.objectContaining({ content: '更新正文' }),
      },
      '*',
    ),
  );
  expect(onReady).toHaveBeenCalledOnce();
  unmount();
  expect(post()).toBe(false);
});

it.each([
  ['替换模板', { ...editor, html: '<article></article>' }],
  ['同名同模板的另一插件接管', { ...editor, pluginId: 'test.other' }],
])('%s后，旧页面的就绪状态不传给新页面', async (_, next) => {
  vi.stubGlobal('crypto', webcrypto);
  const onReady = vi.fn();
  /** 创建带更新行为的插件视图。 */
  const view = (customEditor) => (
    <PluginCustomEditorView tab={tab} customEditor={customEditor} onReady={onReady} />
  );
  const { rerender } = render(view(editor));
  const previous = screen.getByTitle(tab.name);
  ready(previous);
  await waitFor(() => expect(onReady).toHaveBeenCalledOnce());
  rerender(view(next));
  const frame = screen.getByTitle(tab.name);
  expect(frame).not.toBe(previous);
  const send = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {});
  /** 模拟插件视图收到后续消息。 */
  const post = () => sendToCustomEditorViews(next.pluginId, next.id, tab.id, '消息');
  expect(post()).toBe(true);
  expect(send).not.toHaveBeenCalled();
  ready(frame);
  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(2));
  expect(post()).toBe(true);
  expect(send).toHaveBeenCalledWith({ type: 'mokidown:view-message', payload: '消息' }, '*');
});
