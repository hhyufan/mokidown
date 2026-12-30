import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions from '@store/usePluginContributions';
import { clearBuffer, getBuffer } from '@utils/editorBuffer';
import { registerPluginEditor } from '../pluginEditor';
import { createEditorApi } from './createEditorApi';
import { createViewApi } from './createViewApi';

const pkg = { id: 'test.editor' };
const view = { id: 'demo.view', kind: 'ui', extensions: ['demo'] };
const tab = { id: 'doc:1', name: 'first.demo', content: 'hello' };
let detach;

afterEach(() => {
  detach?.();
  detach = undefined;
  clearBuffer(tab.id);
  useEditorStore.setState({ tabs: [] });
  usePluginContributions.getState().clearPlugin(pkg.id);
  usePluginContributions.getState().clearPlugin('test.other');
  vi.unstubAllGlobals();
});

it.each([
  { method: 'editor.setSelection', target: '源码选区' },
  { method: 'editor.applyEdits', target: '源码正文' },
  { method: 'editor.applyEdits', target: '自定义编辑器缓冲区', custom: true },
])('校验期间停用插件，$method 不再修改$target', async ({ method, custom }) => {
  vi.stubGlobal('crypto', webcrypto);
  useEditorStore.setState({ tabs: [tab] });
  const write = vi.fn();
  if (custom) {
    usePluginContributions.getState().registerCustomEditor(pkg.id, view);
  } else {
    detach = registerPluginEditor(() => tab.id, write, { setSelection: write });
  }
  let active = true;
  /** 在插件停止后拒绝继续使用文档接口。 */
  const check = () => {
    if (!active) throw new Error('Plugin stopped');
  };
  const request = createEditorApi({ pkg, check, permit: check });
  const { checksum } = await request('editor.getDocument', { documentId: tab.id });
  const pending = request(method, {
    documentId: tab.id,
    expectedChecksum: checksum,
    from: 1,
    to: 3,
    edits: [{ from: 0, to: 1, text: 'H' }],
  });
  // 请求已通过入口检查，但正文的异步校验仍在进行。
  active = false;
  await expect(pending).rejects.toThrow('Plugin stopped');
  expect(write).not.toHaveBeenCalled();
  expect(getBuffer(tab.id, tab.content)).toBe(tab.content);
  expect(useEditorStore.getState().tabs[0]).toBe(tab);
});

it('同名 UI 更新保留模型，改为 HTML 时只回收该插件该视图的全部文档模型', async () => {
  useEditorStore.setState({ tabs: [tab, { id: 'background', name: 'second.demo' }] });
  const request = createViewApi({ pkg, permit: vi.fn() });
  /** 向测试宿主登记编辑器能力以便核对释放。 */
  const register = (patch) => request('customEditor.register', { ...view, ...patch });
  const state = usePluginContributions.getState;
  const model = { blocks: [{ type: 'header', title: 'original' }] };
  await register({});
  for (const documentId of [tab.id, 'background']) {
    await request('customEditor.setViewModel', { viewId: view.id, documentId, viewModel: model });
  }
  state().setCustomEditorModel(pkg.id, 'demo.view2', tab.id, model);
  state().setCustomEditorModel('test.other', view.id, tab.id, model);
  const before = state().customEditorModels;
  expect(Object.keys(before)).toHaveLength(4);
  await register({ title: '更新标题' });
  await expect(register({ kind: 'html', html: '' })).rejects.toThrow('Invalid custom editor HTML');
  expect(state().customEditorModels).toBe(before);
  await register({ kind: 'html', html: '<p>Hi</p>' });
  const kept = {
    'test.editor:demo.view2:doc:1': model,
    'test.other:demo.view:doc:1': model,
  };
  expect(state().customEditorModels).toEqual(kept);
  await register({});
  expect(state().customEditorModels).toEqual(kept);
  await request('customEditor.setViewModel', {
    viewId: view.id,
    documentId: tab.id,
    viewModel: model,
  });
  state().removeContribution(pkg.id, 'customEditors', view.id);
  expect(state().customEditorModels).toEqual(kept);
});
