// 只在无同源权限的 iframe 创建的 Worker 内运行。这里的宿主是内存实现。
import ts from 'typescript';
import * as sdk from '../../plugins/sdk/index.mjs';
import * as jsx from '../../plugins/sdk/jsx-runtime.mjs';

const channel = new MessageChannel();
const host = channel.port1;
const api = sdk.createPluginClient(channel.port2, { timeoutMs: 2500 });
const commands = new Map();
const views = new Set();
let content = '',
  revision = 0,
  grants,
  send;
const info = {
  id: 'practice',
  path: '/demo.mnote',
  name: 'demo.mnote',
  language: 'mnote',
  relativePath: 'demo.mnote',
  active: true,
};
/** 返回附带当前修订号的文档快照。 */
const snapshot = () => ({ ...info, content, checksum: 'rev-' + revision });
/** 通过宿主端口投递模拟事件。 */
const event = (name, payload) => host.postMessage({ type: 'event', name, payload });
/** 将消息绑定到指定视图和演示文档。 */
const ui = (viewId, payload) =>
  event('customEditorMessage', { viewId, documentId: info.id, payload });
/** 向已注册的视图重新发送正文。 */
const refresh = () => views.forEach((id) => ui(id, { type: 'viewReady', content }));
/** 校验正文类型和长度后推进修订号。 */
function change(value) {
  if (typeof value !== 'string' || value.length > 50000) throw Error('示例文档限 50,000 个码元');
  content = value;
  revision++;
  event('documentContentChanged', { documentIds: [info.id] });
  refresh();
}
/** 核对文档和校验值后批量应用编辑。 */
function apply({ documentId, expectedChecksum, edits }) {
  if (documentId !== info.id || expectedChecksum !== snapshot().checksum)
    throw Error('DOCUMENT_CHANGED · 请重新获取文档快照');
  if (!Array.isArray(edits) || !edits.length || edits.length > 1000)
    throw Error('修改条数必须在 1 到 1000 之间');
  let text = content;
  let limit = content.length;
  for (const { from, to, text: next } of edits.slice().sort((a, b) => b.from - a.from)) {
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      from > to ||
      to > limit ||
      typeof next !== 'string'
    )
      throw Error('无效或重叠的编辑区间');
    text = text.slice(0, from) + next + text.slice(to);
    limit = from;
  }
  change(text);
  send({ kind: 'edit', value: content });
  return { documentId, checksum: snapshot().checksum };
}
const methods = {
  context: [
    null,
    () => ({
      endpoint: '',
      workspace: false,
      workspaceId: '',
      capabilities: [
        'editor.documents',
        'editor.edit',
        'commands.register',
        'ui.notifications',
        'ui.customEditors',
        'clipboard.write',
        'ui.status',
      ].filter((name) =>
        grants.has(
          {
            'editor.documents': 'editor.read',
            'editor.edit': 'editor.write',
            'commands.register': 'commands',
            'ui.status': 'ui.statusBar',
          }[name] ?? name,
        ),
      ),
      apiVersion: 1,
      sdkVersion: sdk.SDK_VERSION,
    }),
  ],
  'editor.getActiveDocument': ['editor.read', snapshot],
  'editor.getDocument': [
    'editor.read',
    ({ documentId }) => (documentId === info.id ? snapshot() : null),
  ],
  'editor.listDocuments': ['editor.read', () => [info]],
  'editor.applyEdits': ['editor.write', apply],
  'notifications.show': [
    'ui.notifications',
    ({ message }) => send({ kind: 'notification', value: String(message) }),
  ],
  'statusBar.addItem': [
    'ui.statusBar',
    ({ text }) => send({ kind: 'status', value: String(text) }),
  ],
  'clipboard.writeText': [
    'clipboard.write',
    ({ text }) => send({ kind: 'clipboard', value: String(text) }),
  ],
  'command.register': ['commands', ({ id, title }) => commands.set(id, title) && true],
  'command.unregister': ['commands', ({ id }) => commands.delete(id)],
  'customEditor.register': ['ui.customEditors', ({ id }) => views.add(id) && true],
  'customEditor.unregister': ['ui.customEditors', ({ id }) => views.delete(id)],
  'customEditor.setViewModel': [
    'ui.customEditors',
    ({ viewId, viewModel }) => send({ kind: 'view', viewId, model: viewModel }),
  ],
};
/** 将日志参数转换成可展示的文本。 */
const format = (value) =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? 'undefined');
/** 向演示页面报告运行错误。 */
const report = (error) => send({ kind: 'error', value: String(error?.message || error) });
/** 分派示例插件发给模拟宿主的请求。 */
host.onmessage = ({ data }) => {
  const { type, method, id, args } = data;
  if (type === 'command-result') {
    if (data.error) report(data.error);
    else send({ kind: 'result', id: data.requestId, value: data.value });
    return;
  }
  try {
    if (!Object.hasOwn(methods, method))
      throw Error('演示场未模拟 ' + method + '，请在本机开发会话中调试');
    const [permission, run] = methods[method];
    if (permission && !grants.has(permission))
      throw Error('PERMISSION_DENIED · 请在 manifest.json 的 permissions 中加入 ' + permission);
    const value = run(args);
    host.postMessage({ id, value: value ?? (value === null ? null : true) });
  } catch (error) {
    host.postMessage({ id, error: error.message });
  }
};
/** 模拟用户触发指定命令。 */
function invoke(id) {
  host.postMessage({ type: 'command', id, args: {}, requestId: id });
}
/** 用初始正文和清单启动隔离的示例。 */
async function start({ source, path, manifest, input, save }) {
  content = input;
  const config = JSON.parse(manifest);
  if (!Array.isArray(config.permissions)) throw Error('manifest.json 缺少 permissions 数组');
  grants = new Set(config.permissions);
  const { outputText: code, diagnostics } = ts.transpileModule(source, {
    fileName: path,
    reportDiagnostics: true,
    compilerOptions: {
      allowJs: true,
      experimentalDecorators: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: '@mokidown/sdk',
    },
  });
  const error = diagnostics?.find((item) => item.category === ts.DiagnosticCategory.Error);
  if (error) {
    const line = error.file?.getLineAndCharacterOfPosition(error.start ?? 0).line;
    throw Error(path + (line == null ? '' : ':' + (line + 1)) + ' · ' +
      ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  }
  const output = {};
  /** 仅解析演示环境提供的模块。 */
  const load = (name) => {
    if (name === '@mokidown/sdk') return sdk;
    if (name === '@mokidown/sdk/jsx-runtime') return jsx;
    throw Error('演示场只提供 @mokidown/sdk，请在本机加载其他依赖');
  };
  new Function('exports', 'require', code)(output, load);
  if (output.default?.kind !== 'mokidown.plugin')
    throw Error('请默认导出 nestPlugin(AppModule) 或 plugin(...)');
  const dispose = await output.default.activate(api);
  api.onDispose(dispose);
  send({ kind: 'ready', commands: [...commands] });
  refresh();
  if (commands.size) invoke(commands.keys().next().value);
  if (save) event('didSave', info);
}
/** 接收运行端口并接管示例日志。 */
self.onmessage = ({ data, ports }) => {
  const port = ports[0];
  /** 向本次运行的专用端口发送结果。 */
  send = (message) => port.postMessage(message);
  for (const level of ['log', 'warn', 'info', 'error'])
    /** 按日志级别转发示例输出。 */
    console[level] = (...args) =>
      send({ kind: level === 'error' ? 'error' : 'log', value: args.map(format).join(' ') });
  /** 将未处理的异步异常转给示例面板。 */
  self.onunhandledrejection = (ev) => report(ev.reason);
  /** 报告工作线程内的同步错误。 */
  self.onerror = (message) => report(message);
  /** 接收演示页面下发的交互消息。 */
  port.onmessage = ({ data }) => {
    try {
      switch (data.type) {
        case 'command':
          invoke(data.id);
          break;
        case 'input':
          change(data.input);
          break;
        case 'save':
          event('didSave', info);
          break;
        case 'action':
          ui(data.viewId, { type: 'uiAction', actionId: data.id, value: data.value });
          break;
        case 'ping':
          send({ kind: 'pong' });
          break;
      }
    } catch (error) {
      report(error);
    }
  };
  start(data).catch(report);
};
