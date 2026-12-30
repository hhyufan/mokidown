import { create } from 'zustand';

/**
 * 按标签扩展名匹配首个已注册的自定义编辑器。优先使用标签记录的扩展名，缺失时从文件名推断。
 * @returns {object|null} 编辑器贡献描述，内置标签、图片或无法匹配时返回 null。
 */
export function findCustomEditorForTab(tab, customEditors = []) {
  if (!tab || tab.builtin || tab.image) return null;
  const ext = String(tab.ext || tab.name?.split('.').pop() || '').replace(/^\./, '').toLowerCase();
  if (!ext) return null;
  return customEditors.find((entry) => entry.extensions?.includes(ext)) || null;
}

/** 按语言标识读取当前插件声明的语言特性，未注册或未声明时返回空对象。 */
export function getPluginLanguageFeatures(languageId) {
  if (!languageId) return {};
  const languages = usePluginContributions.getState().languages || [];
  return languages.find((entry) => entry.id === languageId)?.features || {};
}

/** 同名 UI 视图更新时保留各标签的模型，改为 HTML 或注销时随注册项一起释放。 */
function updateCustomEditor(state, pluginId, id, editor) {
  const customEditors = state.customEditors.filter((entry) => entry.pluginId !== pluginId || entry.id !== id);
  if (editor) customEditors.push({ ...editor, pluginId });
  if (editor?.kind === 'ui') return { customEditors };

  const prefix = `${pluginId}:${id}:`;
  return {
    customEditors,
    customEditorModels: Object.fromEntries(
      Object.entries(state.customEditorModels).filter(([key]) => !key.startsWith(prefix)),
    ),
  };
}

/**
 * 保存运行中插件的贡献描述，供宿主界面订阅。桥接层负责校验权限和字段，并传入真实插件 ID。
 * 同类注册通常按插件 ID 与条目 ID 整项替换，插件会话结束时由宿主统一清理。
 */
const usePluginContributions = create((set) => ({
  commands: {},
  slots: [],
  statusBar: [],
  fileIcons: [],
  fileBadges: [],
  filePresentations: [],
  pluginTasks: [],
  languages: [],
  languageRevision: 0,
  customEditors: [],
  customEditorModels: {},
  /**
   * 按插件和条目标识注销命令、状态栏项、文件图标、文件展示、语言或自定义编辑器。
   * 未支持的类别直接忽略，注销编辑器时一并清理对应文档模型。
   */
  removeContribution: (pluginId, kind, id) => set((state) => {
    if (kind === 'commands') {
      return { commands: Object.fromEntries(Object.entries(state.commands).filter(([, entry]) => entry.pluginId !== pluginId || entry.id !== id)) };
    }
    if (kind === 'customEditors') return updateCustomEditor(state, pluginId, id);
    if (kind === 'slots' || kind === 'statusBar' || kind === 'fileIcons' || kind === 'filePresentations') {
      return { [kind]: state[kind].filter((entry) => entry.pluginId !== pluginId || entry.id !== id) };
    }
    if (kind === 'languages') {
      const next = state.languages.filter((entry) => entry.pluginId !== pluginId || entry.id !== id);
      return next.length === state.languages.length ? {} : { languages: next, languageRevision: state.languageRevision + 1 };
    }
    return {};
  }),
  /** 以插件 ID 和命令 ID 组合成索引，仅保存命令描述，执行回调由插件持有。 */
  registerCommand: (pluginId, command) =>
    set((state) => ({
      commands: { ...state.commands, [`${pluginId}:${command.id}`]: { ...command, pluginId } },
    })),
  /** 同名插槽原位替换，刷新一个插件时保持其他插件的相对顺序。 */
  setSlot: (pluginId, slot) => set((state) => {
    const slots = [...state.slots];
    const index = slots.findIndex((entry) => entry.pluginId === pluginId && entry.id === slot.id);
    slots[index < 0 ? slots.length : index] = { ...slot, pluginId };
    return { slots };
  }),
  /** 仅清理当前插件绑定到已关闭文档的控件，保留全局控件及后台标签。 */
  retainSlots: (pluginId, tabs) => set((state) => {
    const slots = state.slots.filter((entry) => entry.pluginId !== pluginId || !entry.documentId ||
      tabs.some((tab) => tab.id === entry.documentId));
    return slots.length === state.slots.length ? state : { slots };
  }),
  /** 发布状态栏项，重复提交同一项时一并替换其文档范围、默认命令和可选动作。 */
  addStatusBarItem: (pluginId, item) =>
    set((state) => ({
      statusBar: [
        ...state.statusBar.filter((entry) => !(entry.pluginId === pluginId && entry.id === item.id)),
        { ...item, pluginId },
      ],
    })),
  /** 登记已净化的文件图标及匹配路径和扩展名，更新同一图标会替换原匹配规则。 */
  addFileIcon: (pluginId, icon) =>
    set((state) => ({
      fileIcons: [
        ...state.fileIcons.filter((entry) => !(entry.pluginId === pluginId && entry.id === icon.id)),
        { ...icon, pluginId },
      ],
    })),
  /** 登记语言定义，每次注册都递增版本号，通知 Monaco 重新检查分词和编辑特性。 */
  registerLanguage: (pluginId, language) =>
    set((state) => ({
      languages: [
        ...state.languages.filter((entry) => !(entry.pluginId === pluginId && entry.id === language.id)),
        { ...language, pluginId },
      ],
      languageRevision: state.languageRevision + 1,
    })),
  /** 仅在实际移除该插件的语言定义时递增版本号，避免重复注销触发编辑器更新。 */
  removeLanguage: (pluginId, id) =>
    set((state) => {
      const next = state.languages.filter((entry) => !(entry.pluginId === pluginId && entry.id === id));
      return next.length === state.languages.length ? {} : { languages: next, languageRevision: state.languageRevision + 1 };
    }),
  /** 注册自定义编辑器。同名 UI 视图沿用已有文档模型，切换为 HTML 视图时释放这些模型。 */
  registerCustomEditor: (pluginId, editor) =>
    set((state) => updateCustomEditor(state, pluginId, editor.id, editor)),
  /** 注销指定视图并释放该视图在所有标签中的模型，保留同插件的其他视图。 */
  removeCustomEditor: (pluginId, id) =>
    set((state) => updateCustomEditor(state, pluginId, id)),
  /** 按插件、视图和文档缓存 UI 模型。调用前须确认视图尚未注销且文档标签仍然打开。 */
  setCustomEditorModel: (pluginId, viewId, documentId, viewModel) =>
    set((state) => ({
      customEditorModels: {
        ...state.customEditorModels,
        [`${pluginId}:${viewId}:${documentId}`]: viewModel,
      },
    })),
  /**
   * 按当前标签列表清理该插件已关闭文档的模型，保留后台标签。
   * 视图标识不含冒号，文档标识可能是 Windows 路径或 URI，必须保留其余所有冒号。
   */
  retainCustomEditorModels: (pluginId, tabs) => set((state) => {
    const prefix = pluginId + ':';
    let open;
    let kept;
    for (const key of Object.keys(state.customEditorModels)) {
      if (!key.startsWith(prefix)) continue;
      open ??= new Set(tabs.map((tab) => tab.id));
      const documentId = key.slice(key.indexOf(':', prefix.length) + 1);
      if (open.has(documentId)) continue;
      kept ??= { ...state.customEditorModels };
      delete kept[key];
    }
    return kept ? { customEditorModels: kept } : state;
  }),
  /** 登记文件角标及其路径和扩展名规则。角标与文件主图标独立管理，可使用相同标识。 */
  addFileBadge: (pluginId, badge) =>
    set((state) => ({
      fileBadges: [
        ...state.fileBadges.filter((entry) => !(entry.pluginId === pluginId && entry.id === badge.id)),
        { ...badge, pluginId },
      ],
    })),
  /** 登记已核对清单扩展名的文件展示提供者。宿主以首次成功登记作为对应的启动完成信号。 */
  registerFilePresentation: (pluginId, provider) => set((state) => ({
    filePresentations: [
      ...state.filePresentations.filter((entry) => entry.pluginId !== pluginId || entry.id !== provider.id),
      { ...provider, pluginId },
    ],
  })),
  /** 更新匹配提供者的对象引用以通知订阅方重新获取展示内容，已注销的提供者不会被重建。 */
  refreshFilePresentation: (pluginId, id) => set((state) => ({
    filePresentations: state.filePresentations.map((entry) =>
      entry.pluginId === pluginId && entry.id === id ? { ...entry } : entry),
  })),
  /** 按角标 ID 撤销该插件的一整组匹配规则，其他插件的同名角标不受影响。 */
  removeFileBadge: (pluginId, id) =>
    set((state) => ({ fileBadges: state.fileBadges.filter((entry) => !(entry.pluginId === pluginId && entry.id === id)) })),
  /** 更新任务面板中的状态、进度和操作参数。是否展开面板由桥接层依据 reveal 决定。 */
  setPluginTask: (pluginId, task) =>
    set((state) => ({
      pluginTasks: [
        ...state.pluginTasks.filter((entry) => !(entry.pluginId === pluginId && entry.id === task.id)),
        { ...task, pluginId },
      ],
    })),
  /** 移除任务面板中的条目，底层任务的停止和资源释放由插件负责。 */
  removePluginTask: (pluginId, id) =>
    set((state) => ({ pluginTasks: state.pluginTasks.filter((entry) => !(entry.pluginId === pluginId && entry.id === id)) })),
  // 侧栏时间线展示的版本来源及插件提供的版本列表。
  versionSources: [],
  /** 按插件和完整路径替换时间线中的版本元信息，版本正文在打开对比时另行获取。 */
  setVersionSource: (pluginId, source) =>
    set((state) => ({
      versionSources: [
        ...state.versionSources.filter((entry) => !(entry.pluginId === pluginId && entry.path === source.path)),
        { ...source, pluginId },
      ],
    })),
  /** 使用登记时的完整路径移除该插件的版本来源，保留其他来源及实际历史数据。 */
  removeVersionSource: (pluginId, path) =>
    set((state) => ({
      versionSources: state.versionSources.filter((entry) => !(entry.pluginId === pluginId && entry.path === path)),
    })),
  /**
   * 会话停止时一次释放该插件的所有注册项和视图模型。仅在实际移除语言定义时递增语言版本号，
   * 该插件没有文件展示提供者时沿用原数组，避免其他插件的展示内容无故刷新。
   */
  clearPlugin: (pluginId) =>
    set((state) => {
      const nextLanguages = state.languages.filter((item) => item.pluginId !== pluginId);
      return {
        commands: Object.fromEntries(
          Object.entries(state.commands).filter(([, command]) => command.pluginId !== pluginId),
        ),
        slots: state.slots.filter((item) => item.pluginId !== pluginId),
        statusBar: state.statusBar.filter((item) => item.pluginId !== pluginId),
        fileIcons: state.fileIcons.filter((item) => item.pluginId !== pluginId),
        fileBadges: state.fileBadges.filter((item) => item.pluginId !== pluginId),
        filePresentations: state.filePresentations.some((item) => item.pluginId === pluginId)
          ? state.filePresentations.filter((item) => item.pluginId !== pluginId) : state.filePresentations,
        pluginTasks: state.pluginTasks.filter((item) => item.pluginId !== pluginId),
        versionSources: state.versionSources.filter((item) => item.pluginId !== pluginId),
        customEditors: state.customEditors.filter((item) => item.pluginId !== pluginId),
        customEditorModels: Object.fromEntries(
          Object.entries(state.customEditorModels).filter(([key]) => !key.startsWith(`${pluginId}:`)),
        ),
        languages: nextLanguages,
        ...(nextLanguages.length !== state.languages.length
          ? { languageRevision: state.languageRevision + 1 }
          : {}),
      };
    }),
}));

export default usePluginContributions;
