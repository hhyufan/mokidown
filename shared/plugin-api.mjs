export const SDK_VERSION = '2.6.0';
// 宿主按这份清单筛选会话能力，文档构建也从这里读取权限与分组说明。
export const PLUGIN_CAPABILITIES = {
  'editor.inlineCompletion': {
    permission: 'editor.read',
    title: '内联补全与编辑器设置',
    description: '注册 Markdown 和 Monaco 幽灵文本来源，读取公开设置。由用户选择来源并确认插入。',
  },
  'ui.filePresentation': {
    permission: 'ui.filePresentation',
    title: '文件列表显示',
    description: '读取资源管理器中已声明扩展名文件的前 4 KiB，并提供列表标签或隐藏结果。',
  },
  'editor.documents': {
    permission: 'editor.read',
    title: '文档快照',
    description: '读取当前或指定已打开文档，获取未保存正文、语言及 SHA-256。',
  },
  'editor.selection': {
    permission: 'editor.read',
    title: '选区读取',
    description: '读取源码编辑器的 UTF-16 选区与选中文本。',
  },
  'editor.edit': {
    permission: 'editor.write',
    title: '文本编辑与定位',
    description: '通过校验和编辑正文、聚焦标签与设置选区，保留撤销历史。',
  },
  'editor.diff': {
    permission: 'editor.read',
    title: '差异与版本',
    description: '注入差异操作和历史列表，业务策略留在插件。',
  },
  'markdown.syntax': {
    title: 'Markdown 语法与分析',
    description: '复用当前宿主的分段、语法树、大纲、折叠与代码语言目录。',
  },
  'languages.register': {
    permission: 'languages',
    title: '自定义语言与高亮',
    description: '为自定义扩展名注册源码语言、Monarch 分词器与浅深主题配色。',
  },
  'ui.customEditors': {
    permission: 'ui.customEditors',
    title: '自定义文档视图',
    description: '为指定扩展名注册沙箱化或宿主原生组件视图，支持双向消息、图片画廊与主题同步。',
  },
  'clipboard.write': {
    permission: 'clipboard.write',
    title: '剪贴板写入',
    description: '将提示词或生成的命令写入系统剪贴板。',
  },
  'workspace.files': {
    permission: 'workspace.read',
    title: '授权目录',
    description: '列出和读取授权目录内声明的文件类型。',
  },
  'workspace.moves': {
    permission: 'workspace.read',
    title: '文件移动记录',
    description:
      '按时间顺序查询授权目录内最近确认的文件改名和移动。只返回双方都符合清单的相对路径。',
  },
  'workspace.write': {
    permission: 'workspace.write',
    title: '文件写入',
    description: '通过预期校验和创建、更新或删除文件，拒绝覆盖未保存内容。',
  },
  'storage.manage': {
    permission: 'storage',
    title: '插件存储',
    description: '独立持久存储，支持读取、写入、列举及删除键。',
  },
  'network.request': {
    permission: 'network',
    title: '服务请求',
    description: '向配置的服务发送 JSON 请求，密钥由宿主附加。',
  },
  'commands.register': {
    permission: 'commands',
    title: '命令',
    description: '注册异步命令并返回操作结果，卸载时清理。',
  },
  'ui.slots': {
    permission: 'ui.slots',
    title: '界面插槽',
    description: '在文件列表、编辑区和状态栏放置宿主控件，按插件和文档管理显示范围。',
  },
  'ui.status': {
    permission: 'ui.statusBar',
    title: '状态与任务',
    description: '注入文档状态、菜单动作和任务进度。',
  },
  'ui.files': {
    permission: 'ui.fileIcons',
    title: '文件图标与标记',
    description: '按扩展名或路径注入 SVG 图标和状态标记。',
  },
  'ui.notifications': {
    permission: 'ui.notifications',
    title: '编辑器通知',
    description: '发送使用编辑器主题的限时通知。',
  },
  'styles.markdown': {
    permission: 'styles.markdown',
    title: 'Markdown 样式',
    description: '注入限定到 Markdown 内容区域的样式，卸载即撤销。',
  },
  'host.theme': {
    title: '主题与生命周期',
    description: '查询深浅主题、监听切换，通过 AbortSignal 与清理回调释放资源。',
  },
  'configuration.read': {
    title: '插件配置',
    description: '读取、监听或更新已声明的非密钥配置；不返回访问密钥和目录绝对路径。',
  },
};

/** 按清单权限列出可调用的能力名，始终包含无需额外授权的生命周期和配置读取能力。 */
export function pluginCapabilities(permissions = []) {
  return Object.entries(PLUGIN_CAPABILITIES)
    .filter(([, entry]) => !entry.permission || permissions.includes(entry.permission))
    .map(([name]) => name);
}

// 已安装的旧包可能把连接参数声明成普通文本。按保留键和字段类型同时判断，
// 避免密钥或工作区路径进入 SDK、设置变更事件和自定义编辑器的公开配置。
/** 判断配置字段能否对外公开。 */
function publicField(field) {
  return (
    typeof field?.key === 'string' &&
    field.key !== 'workspace' &&
    !['secret', 'directory'].includes(field.type) &&
    !/credential|password|secret|token/i.test(field.key)
  );
}

/** 服务地址允许读取，但连接参数只能由用户在宿主设置界面更改。 */
export function canUpdatePluginField(field) {
  return publicField(field) && field.key !== 'endpoint' && field.type !== 'url';
}

/** 只返回清单中声明的公开字段，未设置的字段沿用清单默认值或 null。 */
export function publicPluginConfiguration(pkg, settings = {}) {
  return Object.fromEntries(
    (pkg.configuration?.fields || [])
      .filter(publicField)
      .map((field) => [field.key, settings[field.key] ?? field.default ?? null]),
  );
}
