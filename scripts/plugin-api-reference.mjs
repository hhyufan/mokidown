import ts from 'typescript';
import { PLUGIN_CAPABILITIES } from '../shared/plugin-api.mjs';

// 权限粒度与 SDK 命名空间并非一一对应。跨读写权限的 editor 和 workspace 必须逐项分类。
// 这里只维护归属，方法名、参数、重载、返回值与说明均从发布的类型文件提取。
const groups = {
  settings: 'editor.inlineCompletion',
  inlineCompletion: 'editor.inlineCompletion',
  filePresentation: 'ui.filePresentation',
  'editor.getActiveDocument': 'editor.documents',
  'editor.getDocument': 'editor.documents',
  'editor.listDocuments': 'editor.documents',
  'editor.readImageAsset': 'editor.documents',
  'editor.onDidSave': 'editor.documents',
  'editor.onDidChangeDocuments': 'editor.documents',
  'editor.onDidChangeContent': 'editor.documents',
  'editor.getSelection': 'editor.selection',
  'editor.focusDocument': 'editor.edit',
  'editor.setSelection': 'editor.edit',
  'editor.editDocument': 'editor.edit',
  'editor.applyEdits': 'editor.edit',
  'editor.pickImages': 'editor.edit',
  'editor.reloadDocument': 'editor.edit',
  'editor.showDiff': 'editor.diff',
  'editor.showVersions': 'editor.diff',
  versions: 'editor.diff',
  markdown: 'markdown.syntax',
  languages: 'languages.register',
  customEditors: 'ui.customEditors',
  ui: 'ui.customEditors',
  clipboard: 'clipboard.write',
  'workspace.list': 'workspace.files',
  'workspace.read': 'workspace.files',
  'workspace.write': 'workspace.write',
  'workspace.delete': 'workspace.write',
  'workspace.moves': 'workspace.moves',
  'workspace.move': 'workspace.write',
  storage: 'storage.manage',
  net: 'network.request',
  commands: 'commands.register',
  slots: 'ui.slots',
  statusBar: 'ui.status',
  tasks: 'ui.status',
  fileIcons: 'ui.files',
  fileBadges: 'ui.files',
  notifications: 'ui.notifications',
  styles: 'styles.markdown',
  theme: 'host.theme',
  apiVersion: 'host.theme',
  sdkVersion: 'host.theme',
  signal: 'host.theme',
  rpc: 'host.theme',
  context: 'host.theme',
  capabilities: 'host.theme',
  on: 'host.theme',
  onDispose: 'host.theme',
  dispose: 'host.theme',
  configuration: 'configuration.read',
};

/** 从声明文档提取接口说明。 */
function description(node, path) {
  const comment = ts.getJSDocCommentsAndTags(node).find(ts.isJSDoc)?.comment;
  const text = ts.getTextOfJSDocComment(comment)?.trim() ?? '';
  if (!/\p{Script=Han}/u.test(text)) throw new Error(`SDK 成员缺少中文说明：${path}`);
  return text;
}

/** 读取公开接口，返回按宿主能力分组的方法和属性。每个重载保留各自的参数与说明。 */
export function collectApiReference(declarations) {
  const file = ts.createSourceFile('index.d.ts', declarations, ts.ScriptTarget.Latest, true);
  const root = file.statements.find(
    (node) => ts.isInterfaceDeclaration(node) && node.name.text === 'PluginApi',
  );
  const ui = file.statements
    .filter(ts.isVariableStatement)
    .flatMap((node) => node.declarationList.declarations)
    .find((node) => node.name.getText(file) === 'ui');
  if (!root || !ui?.type?.members) throw new Error('SDK 缺少 PluginApi 或 ui 的公开声明');
  const sections = new Map(Object.keys(PLUGIN_CAPABILITIES).map((name) => [name, []]));
  const used = new Set();
  /** 递归收集类型成员的签名。 */
  function visit(members, namespace = '', namespaceDoc = '') {
    for (const node of members) {
      const name = node.name.getText(file);
      const path = namespace ? `${namespace}.${name}` : name;
      const type = path === 'ui' ? ui.type : node.type;
      if (ts.isPropertySignature(node) && ts.isTypeLiteralNode(type)) {
        // 同一命名空间可以跨能力卡片，例如 workspace 的读写共享路径和大小限制。
        visit(type.members, path, description(node, path));
        continue;
      }
      const key = Object.hasOwn(groups, path) ? path : namespace;
      const group = sections.get(groups[key]);
      if (!group) throw new Error(`SDK 成员未归入能力清单：${path}`);
      const doc = description(node, path);
      const args = node.parameters?.map(
        (p) =>
          (p.dotDotDotToken ? '...' : '') + p.name.getText(file) + (p.questionToken ? '?' : ''),
      );
      const generics = node.typeParameters?.filter((p) => !p.default).map((p) => p.name.text);
      const suffix = generics?.length ? '<' + generics.join(', ') + '>' : '';
      const label = 'sdk.' + path + suffix + (args ? '(' + args.join(', ') + ')' : '');
      const signature = node
        .getText(file)
        .replace(/\s+/g, ' ')
        .replace(/\( /g, '(')
        .replace(/, \)/g, ')')
        .replace(/;$/, '');
      group.push({ namespace, namespaceDoc, path, label, signature, doc });
      used.add(key);
    }
  }
  visit(root.members);
  for (const key of Object.keys(groups)) {
    if (!used.has(key)) throw new Error(`SDK 文档仍引用已移除的接口：${key}`);
  }
  for (const [id, members] of sections) {
    if (!members.length) throw new Error(`宿主能力缺少对应的 SDK 接口：${id}`);
  }
  return sections;
}
