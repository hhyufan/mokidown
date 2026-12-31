import schema from './ui-schema.json' with { type: 'json' };
import { dye, empty, highlight, mask, palette } from './drawing.mjs';
import { createCustomEditors } from './views.mjs';
import { connect, errorMessage } from './runtime.mjs';

export {
  Module,
  Injectable,
  Controller,
  Inject,
  Command,
  On,
  PLUGIN_API,
  PLUGIN_SCOPE,
  nestPlugin,
} from './nest.mjs';
export { expressPlugin } from './express.mjs';
export { PluginError } from './runtime.mjs';
export { plugin, service, command, on, view } from './composition.mjs';

export const SDK_VERSION = '2.6.0';

/** 只生成可通过消息端口传递的视图描述。具体控件和交互由宿主负责。 */
export const ui = Object.freeze({
  dye,
  empty,
  highlight,
  mask,
  palette,
  /** 交给当前编辑器的 Markdown 解析和渲染管线。 */
  markdown: (text, options = {}) => ({
    type: 'markdown',
    text,
    linkActionId: options.linkActionId,
  }),
  components: Object.freeze(schema.components),
  /** 校验组件名并构建宿主可渲染节点。 */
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

/** 使用已连接的 MessagePort 创建独立客户端。组合入口由打包工具自动连接。 */
export function createPluginClient(port, { timeoutMs = 35000 } = {}) {
  let nextNetworkTask = 0;
  const { rpc, registrations, signal, on, onDispose, dispose } = connect(port, timeoutMs);
  /** 从宿主上下文读取可用能力列表。 */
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
    /** 请求当前插件的宿主上下文。 */
    context: () => rpc('context'),
    capabilities: {
      get: capabilities,
      /** 判断宿主是否提供指定能力。 */
      has: async (name) => (await capabilities()).includes(name),
    },
    settings: {
      /** 获取宿主公开偏好，排除工作区路径、快捷键文件和密钥。 */
      get: () => rpc('settings.get'),
      /** 获取所选补全源以及触发和上下文限制。 */
      getInlineCompletion: () => rpc('settings.getInlineCompletion'),
      /** 文件与面板变更使用同一事件。 */
      onDidChangeInlineCompletion: (callback) => on('inlineSettingsChanged', callback),
    },
    inlineCompletion: {
      /** 注册两种编辑器共用的补全函数，返回注销函数。 */
      register: ({ id, title }, callback) =>
        registrations.register('inlineCompletion', { id, title }, callback),
    },
    configuration: {
      /** 读取当前插件配置。 */
      get: () => rpc('configuration.get'),
      /** 将局部配置变更提交给宿主。 */
      update: (patch) => rpc('configuration.update', { patch }),
      /** 订阅配置更新。 */
      onDidChange: (callback) => on('configurationChanged', callback),
    },
    markdown: {
      /** 让宿主解析插件提供的正文，返回语法树、大纲、折叠区间和围栏。 */
      analyze: (text) => rpc('markdown.analyze', { text }),
      /** 查询预览高亮器当前识别的语言与别名。 */
      languages: () => rpc('markdown.languages'),
    },
    theme: {
      /** 获取宿主明暗主题。 */
      get: () => rpc('theme.get'),
      /** 获取当前宿主的公共视觉变量快照。 */
      tokens: () => rpc('theme.tokens'),
      /** 订阅主题切换事件。 */
      onDidChange: (callback) => on('themeChanged', callback),
    },
    notifications: {
      /** 在宿主显示带选项的消息。 */
      show: (message, options = {}) => rpc('notifications.show', { ...options, message }),
    },
    storage: {
      /** 按键读取插件存储值。 */
      get: (key) => rpc('storage.get', { key }),
      /** 保存当前插件的键值。 */
      set: (key, value) => rpc('storage.set', { key, value }),
      /** 列出当前插件的存储键。 */
      keys: () => rpc('storage.keys'),
      /** 删除指定的存储项。 */
      delete: (key) => rpc('storage.delete', { key }),
    },
    workspace: {
      /** 列出授权目录下的文件。 */
      list: (path = '') => rpc('fs.list', { path }),
      /** 读取工作区文件。 */
      read: (path) => rpc('fs.read', { path }),
      /** 读取授权目录内最近确认的文件移动，供同步插件延续文档身份。 */
      moves: () => rpc('fs.moves'),
      /** 核对源文件摘要，再移动到尚未占用的目标路径。 */
      move: (path, destination, expectedHash) =>
        rpc('fs.move', { path, destination, expectedHash }),
      /** 带上预期文件摘要提交写入。 */
      write: (path, content, expectedHash = null) =>
        rpc('fs.write', { path, content, expectedHash }),
      /** 按预期摘要删除工作区文件。 */
      delete: (path, expectedHash) => rpc('fs.delete', { path, expectedHash }),
    },
    net: {
      /** 通过宿主发起授权服务请求。 */
      async request(path, { signal: abort, ...options } = {}) {
        if (!abort) return rpc('net.request', { path, ...options });
        abort.throwIfAborted();
        const task = ++nextNetworkTask;
        /** 仅取消当前端口内分配的任务，不暴露宿主请求标识。 */
        const cancel = () => void rpc('net.cancel', { task }).catch(() => {});
        abort.addEventListener('abort', cancel, { once: true });
        try {
          const result = await rpc('net.request', { path, ...options, task });
          abort.throwIfAborted();
          return result;
        } finally {
          abort.removeEventListener('abort', cancel);
        }
      },
    },
    commands: {
      /** 统一命令描述与回调的注册入口。 */
      register(id, title, callback) {
        if (id && typeof id === 'object') {
          const { id: commandId, title: label, run } = id;
          return registrations.register('command', { id: commandId, title: label }, run);
        }
        return registrations.register('command', { id, title }, callback);
      },
    },
    slots: {
      /** 新建或替换同标识的宿主控件组。 */
      set: (id, slot) => rpc('slots.set', { ...slot, id }),
      /** 从原位置移除当前插件的控件组。 */
      remove: (id) => rpc('slots.remove', { id }),
    },
    statusBar: {
      /** 添加或替换状态栏项目。 */
      set: (id, item) => rpc('statusBar.addItem', { id, ...item }),
      /** 按标识撤下状态栏项目。 */
      remove: (id) => rpc('statusBar.remove', { id }),
    },
    fileIcons: {
      /** 登记文件类型图标。 */
      set: (id, item) => rpc('fileIcon.add', { id, ...item }),
      /** 移除指定图标映射。 */
      remove: (id) => rpc('fileIcon.remove', { id }),
    },
    fileBadges: {
      /** 登记文件徽标。 */
      set: (id, item) => rpc('fileBadge.add', { id, ...item }),
      /** 按标识移除文件徽标。 */
      remove: (id) => rpc('fileBadge.remove', { id }),
    },
    filePresentation: {
      /** 为指定扩展名注册文件展示回调。 */
      register: ({ id, extensions }, callback) =>
        registrations.register('filePresentation', { id, extensions }, callback),
      /** 请求宿主刷新文件展示。 */
      refresh: (id) => rpc('filePresentation.refresh', { id }),
    },
    tasks: {
      /** 向任务列表提交进度。 */
      set: (id, task) => rpc('task.add', { id, ...task }),
      /** 移除已登记的任务。 */
      remove: (id) => rpc('task.remove', { id }),
    },
    versions: {
      /** 为文件提供可浏览的版本来源。 */
      set: (source) => rpc('versions.set', source),
      /** 按文件路径移除版本来源。 */
      remove: (path) => rpc('versions.remove', { path }),
      /** 订阅版本选择事件。 */
      onDidSelect: (callback) => on('versionSelected', callback),
      /** 响应宿主的版本刷新请求。 */
      onDidRequestRefresh: (callback) => on('versionRefresh', callback),
    },
    editor: {
      /** 读取当前活动文档快照。 */
      getActiveDocument: () => rpc('editor.getActiveDocument'),
      /** 按标签标识读取文档快照。 */
      getDocument: (documentId) => rpc('editor.getDocument', { documentId }),
      /** 列出已打开的文档。 */
      listDocuments: () => rpc('editor.listDocuments'),
      /** 激活指定的文档标签。 */
      focusDocument: (documentId) => rpc('editor.focusDocument', { documentId }),
      /** 读取编辑器当前选区。 */
      getSelection: (documentId) => rpc('editor.getSelection', { documentId }),
      /** 请求编辑器定位到指定选区。 */
      setSelection: (documentId, expectedChecksum, from, to = from) =>
        rpc('editor.setSelection', { documentId, expectedChecksum, from, to }),
      /** 在对比标签中展示差异。 */
      showDiff: (options) => rpc('editor.showDiff', options),
      /** 打开文件的版本记录。 */
      showVersions: (options) => rpc('editor.showVersions', options),
      /** 从磁盘重新加载文档。 */
      reloadDocument: (documentId) => rpc('editor.reloadDocument', { documentId }),
      /** 基于最新快照构建编辑并提交。 */
      async editDocument(documentId, buildEdits) {
        const doc = await rpc('editor.getDocument', { documentId });
        if (!doc) return null;
        const expectedChecksum = doc.checksum;
        const edits = await buildEdits(doc);
        if (edits == null || (Array.isArray(edits) && !edits.length)) return null;
        if (!Array.isArray(edits)) throw new TypeError('Expected an array of text edits');
        return rpc('editor.applyEdits', { documentId, expectedChecksum, edits });
      },
      /** 携带原始校验值批量应用编辑。 */
      applyEdits: (documentId, expectedChecksum, edits) =>
        rpc('editor.applyEdits', { documentId, expectedChecksum, edits }),
      /** 按文档位置解析并读取图片。 */
      readImageAsset: (documentId, src) => rpc('editor.readImageAsset', { documentId, src }),
      /** 调用宿主的图片选择器。 */
      pickImages: (options = {}) => rpc('editor.pickImages', options),
      /** 订阅文档保存完成事件。 */
      onDidSave: (callback) => on('didSave', callback),
      /** 订阅打开文档列表的变化。 */
      onDidChangeDocuments: (callback) => on('documentsChanged', callback),
      /** 订阅正文变更事件。 */
      onDidChangeContent: (callback) => on('documentContentChanged', callback),
    },
    languages: {
      /** 序列化并注册语言定义。 */
      register: async (definition) =>
        registrations.register('language', serializeLanguagePayload(definition)),
      /** 按标识注销语言。 */
      remove: (id) => registrations.remove('language', id),
    },
    customEditors: createCustomEditors({ rpc, registrations, on, signal }),
    clipboard: {
      /** 将文本交给宿主写入剪贴板。 */
      writeText: (text) => rpc('clipboard.writeText', { text }),
    },
    styles: {
      /** 向 Markdown 渲染区添加样式。 */
      setMarkdown: (id, css) => rpc('styles.set', { id, target: 'markdown', css }),
      /** 移除已登记的样式。 */
      remove: (id) => rpc('styles.remove', { id }),
    },
  };
}

/**
 * 仅接受父窗口传来的第一个端口。页面卸载或激活失败时统一释放客户端，
 * 宿主负责撤销该插件的界面贡献并停止其网络请求。
 */
export function definePlugin(definition) {
  const { activate, deactivate } =
    typeof definition === 'function' ? { activate: definition } : definition;
  if (typeof activate !== 'function' || (deactivate != null && typeof deactivate !== 'function'))
    throw new TypeError('Invalid plugin lifecycle');

  const host = window.parent;
  let client;
  /** 卸载消息和页面退出监听。 */
  function stop() {
    window.removeEventListener('message', attach);
    window.removeEventListener('pagehide', stop);
    client?.dispose();
  }
  /** 校验父窗口消息，只接收首次握手端口。 */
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
      if (deactivate) client.onDispose(deactivate);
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
