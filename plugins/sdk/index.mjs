import { connect, errorMessage } from './runtime.mjs';

export { PluginError } from './runtime.mjs';

export const SDK_VERSION = '1.5.0';

/** 只生成可通过消息端口传递的视图描述。具体控件和交互由宿主负责。 */
export const ui = Object.freeze({
  components: Object.freeze([
    'Alert',
    'AppMark',
    'AutoComplete',
    'Button',
    'Checkbox',
    'ColorPicker',
    'ColorPickerPanel',
    'ColoredOptionDropdown',
    'Compact',
    'Dropdown',
    'Empty',
    'FloatingSurface',
    'Image',
    'Input',
    'InputNumber',
    'JsonCodeEditor',
    'Modal',
    'NoteMarkColor',
    'Paragraph',
    'Password',
    'PluginBadge',
    'Popover',
    'PreviewGroup',
    'SearchHighlight',
    'Segmented',
    'SegmentedSwitch',
    'Select',
    'Slider',
    'Space',
    'StepSlider',
    'Switch',
    'Tag',
    'TaskRing',
    'TaskStatusIndicator',
    'Text',
    'TextArea',
    'Tooltip',
    'Tree',
  ]),
  component(component, props = {}, children) {
    if (!ui.components.includes(component))
      throw new TypeError('Unknown UI component: ' + component);
    const { id, ...values } = props;
    return { type: 'component', component, id, props: values, children };
  },
});

/** 保留分词规则中嵌套的正则表达式，供宿主按来源和标志还原。 */
function serializeLanguagePayload(value) {
  if (value instanceof RegExp) return { __regex: value.source, flags: value.flags };
  if (Array.isArray(value)) return value.map(serializeLanguagePayload);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = serializeLanguagePayload(v);
    return out;
  }
  return value;
}

/** 使用已连接的 MessagePort 创建独立客户端。普通插件入口使用 definePlugin。 */
export function createPluginClient(port, { timeoutMs = 35000 } = {}) {
  const { rpc, registrations, signal, on, onDispose, dispose } = connect(port, timeoutMs);
  const capabilities = async () => (await rpc('context')).capabilities || [];
  return {
    apiVersion: 1,
    sdkVersion: SDK_VERSION,
    ui,
    rpc,
    signal,
    on,
    onDispose,
    dispose,
    context: () => rpc('context'),
    capabilities: {
      get: capabilities,
      has: async (name) => (await capabilities()).includes(name),
    },
    configuration: {
      get: () => rpc('configuration.get'),
      update: (patch) => rpc('configuration.update', { patch }),
      onDidChange: (callback) => on('configurationChanged', callback),
    },
    theme: { get: () => rpc('theme.get'), onDidChange: (callback) => on('themeChanged', callback) },
    notifications: {
      show: (message, options = {}) => rpc('notifications.show', { ...options, message }),
    },
    storage: {
      get: (key) => rpc('storage.get', { key }),
      set: (key, value) => rpc('storage.set', { key, value }),
      keys: () => rpc('storage.keys'),
      delete: (key) => rpc('storage.delete', { key }),
    },
    workspace: {
      list: (path = '') => rpc('fs.list', { path }),
      read: (path) => rpc('fs.read', { path }),
      write: (path, content, expectedHash = null) =>
        rpc('fs.write', { path, content, expectedHash }),
      delete: (path, expectedHash) => rpc('fs.delete', { path, expectedHash }),
    },
    net: { request: (path, options = {}) => rpc('net.request', { path, ...options }) },
    commands: {
      register: (id, title, callback) => registrations.register('command', { id, title }, callback),
    },
    statusBar: {
      set: (id, item) => rpc('statusBar.addItem', { id, ...item }),
      remove: (id) => rpc('statusBar.remove', { id }),
    },
    fileIcons: {
      set: (id, item) => rpc('fileIcon.add', { id, ...item }),
      remove: (id) => rpc('fileIcon.remove', { id }),
    },
    fileBadges: {
      set: (id, item) => rpc('fileBadge.add', { id, ...item }),
      remove: (id) => rpc('fileBadge.remove', { id }),
    },
    filePresentation: {
      register: ({ id, extensions }, callback) =>
        registrations.register('filePresentation', { id, extensions }, callback),
      refresh: (id) => rpc('filePresentation.refresh', { id }),
    },
    tasks: {
      set: (id, task) => rpc('task.add', { id, ...task }),
      remove: (id) => rpc('task.remove', { id }),
    },
    versions: {
      set: (source) => rpc('versions.set', source),
      remove: (path) => rpc('versions.remove', { path }),
      onDidSelect: (callback) => on('versionSelected', callback),
      onDidRequestRefresh: (callback) => on('versionRefresh', callback),
    },
    editor: {
      getActiveDocument: () => rpc('editor.getActiveDocument'),
      getDocument: (documentId) => rpc('editor.getDocument', { documentId }),
      listDocuments: () => rpc('editor.listDocuments'),
      focusDocument: (documentId) => rpc('editor.focusDocument', { documentId }),
      getSelection: (documentId) => rpc('editor.getSelection', { documentId }),
      setSelection: (documentId, expectedChecksum, from, to = from) =>
        rpc('editor.setSelection', { documentId, expectedChecksum, from, to }),
      showDiff: (options) => rpc('editor.showDiff', options),
      showVersions: (options) => rpc('editor.showVersions', options),
      reloadDocument: (documentId) => rpc('editor.reloadDocument', { documentId }),
      applyEdits: (documentId, expectedChecksum, edits) =>
        rpc('editor.applyEdits', { documentId, expectedChecksum, edits }),
      readImageAsset: (documentId, src) => rpc('editor.readImageAsset', { documentId, src }),
      pickImages: (options = {}) => rpc('editor.pickImages', options),
      onDidSave: (callback) => on('didSave', callback),
      onDidChangeDocuments: (callback) => on('documentsChanged', callback),
      onDidChangeContent: (callback) => on('documentContentChanged', callback),
    },
    languages: {
      register: async (definition) =>
        registrations.register('language', serializeLanguagePayload(definition)),
      remove: (id) => registrations.remove('language', id),
    },
    customEditors: {
      register: (definition) => registrations.register('customEditor', definition),
      remove: (id) => registrations.remove('customEditor', id),
      setViewModel: (viewId, documentId, viewModel) =>
        rpc('customEditor.setViewModel', { viewId, documentId, viewModel }),
      postMessage: (viewId, documentId, payload) => {
        const args =
          viewId && typeof viewId === 'object' ? viewId : { viewId, documentId, payload };
        return rpc('customEditor.postMessage', args);
      },
      onDidReceiveMessage: (callback) => on('customEditorMessage', callback),
    },
    clipboard: { writeText: (text) => rpc('clipboard.writeText', { text }) },
    styles: {
      setMarkdown: (id, css) => rpc('styles.set', { id, target: 'markdown', css }),
      remove: (id) => rpc('styles.remove', { id }),
    },
  };
}

/**
 * 仅接受父窗口传来的第一个端口。页面卸载或激活失败时统一释放客户端，
 * 宿主负责撤销该插件的界面贡献并停止其网络请求。
 */
export function definePlugin(activate) {
  const host = window.parent;
  let client;
  function stop() {
    window.removeEventListener('message', attach);
    window.removeEventListener('pagehide', stop);
    client?.dispose();
  }
  async function attach(event) {
    if (
      event.source !== host ||
      event.data?.type !== 'mokidown:extension-port' ||
      !event.ports?.[0]
    )
      return;
    window.removeEventListener('message', attach);
    client = createPluginClient(event.ports[0]);
    client.signal.addEventListener('abort', () => window.removeEventListener('pagehide', stop), {
      once: true,
    });
    try {
      const cleanup = await activate(client);
      if (typeof cleanup === 'function') client.onDispose(cleanup);
    } catch (error) {
      if (client.signal.aborted) return;
      console.error('[MokiDown plugin activation]', error);
      // 宿主收到报告后可能立即卸载 iframe，不依赖回执完成本地清理。
      void client.rpc('host.reportError', { message: errorMessage(error) }).catch(() => {});
      stop();
    }
  }
  window.addEventListener('message', attach);
  window.addEventListener('pagehide', stop, { once: true });
  host.postMessage({ type: 'mokidown:extension-ready' }, '*');
}
