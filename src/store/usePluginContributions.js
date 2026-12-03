import { create } from 'zustand';

/**
 * Contributions registered by running service plugins: commands, status bar
 * items and file-list icons. The editor UI reads this store, so a plugin can
 * blend into the app instead of living on its own page.
 */
export function findCustomEditorForTab(tab, customEditors = []) {
  if (!tab || tab.builtin || tab.image) return null;
  const ext = String(tab.ext || tab.name?.split('.').pop() || '').replace(/^\./, '').toLowerCase();
  if (!ext) return null;
  return customEditors.find((entry) => entry.extensions?.includes(ext)) || null;
}

export function getPluginLanguageFeatures(languageId) {
  if (!languageId) return {};
  const languages = usePluginContributions.getState().languages || [];
  return languages.find((entry) => entry.id === languageId)?.features || {};
}

const usePluginContributions = create((set) => ({
  commands: {},
  statusBar: [],
  fileIcons: [],
  fileBadges: [],
  filePresentations: [],
  pluginTasks: [],
  languages: [],
  languageRevision: 0,
  customEditors: [],
  customEditorModels: {},
  removeContribution: (pluginId, kind, id) => set((state) => {
    if (kind === 'commands') {
      return { commands: Object.fromEntries(Object.entries(state.commands).filter(([, entry]) => entry.pluginId !== pluginId || entry.id !== id)) };
    }
    if (kind === 'statusBar' || kind === 'fileIcons' || kind === 'customEditors' || kind === 'filePresentations') {
      return { [kind]: state[kind].filter((entry) => entry.pluginId !== pluginId || entry.id !== id) };
    }
    if (kind === 'languages') {
      const next = state.languages.filter((entry) => entry.pluginId !== pluginId || entry.id !== id);
      return next.length === state.languages.length ? {} : { languages: next, languageRevision: state.languageRevision + 1 };
    }
    return {};
  }),
  registerCommand: (pluginId, command) =>
    set((state) => ({
      commands: { ...state.commands, [`${pluginId}:${command.id}`]: { ...command, pluginId } },
    })),
  addStatusBarItem: (pluginId, item) =>
    set((state) => ({
      statusBar: [
        ...state.statusBar.filter((entry) => !(entry.pluginId === pluginId && entry.id === item.id)),
        { ...item, pluginId },
      ],
    })),
  addFileIcon: (pluginId, icon) =>
    set((state) => ({
      fileIcons: [
        ...state.fileIcons.filter((entry) => !(entry.pluginId === pluginId && entry.id === icon.id)),
        { ...icon, pluginId },
      ],
    })),
  registerLanguage: (pluginId, language) =>
    set((state) => ({
      languages: [
        ...state.languages.filter((entry) => !(entry.pluginId === pluginId && entry.id === language.id)),
        { ...language, pluginId },
      ],
      languageRevision: state.languageRevision + 1,
    })),
  removeLanguage: (pluginId, id) =>
    set((state) => {
      const next = state.languages.filter((entry) => !(entry.pluginId === pluginId && entry.id === id));
      return next.length === state.languages.length ? {} : { languages: next, languageRevision: state.languageRevision + 1 };
    }),
  registerCustomEditor: (pluginId, editor) =>
    set((state) => ({
      customEditors: [
        ...state.customEditors.filter((entry) => !(entry.pluginId === pluginId && entry.id === editor.id)),
        { ...editor, pluginId },
      ],
    })),
  removeCustomEditor: (pluginId, id) =>
    set((state) => ({
      customEditors: state.customEditors.filter((entry) => !(entry.pluginId === pluginId && entry.id === id)),
      customEditorModels: Object.fromEntries(
        Object.entries(state.customEditorModels).filter(([key]) => !key.startsWith(`${pluginId}:${id}:`)),
      ),
    })),
  setCustomEditorModel: (pluginId, viewId, documentId, viewModel) =>
    set((state) => ({
      customEditorModels: {
        ...state.customEditorModels,
        [`${pluginId}:${viewId}:${documentId}`]: viewModel,
      },
    })),
  addFileBadge: (pluginId, badge) =>
    set((state) => ({
      fileBadges: [
        ...state.fileBadges.filter((entry) => !(entry.pluginId === pluginId && entry.id === badge.id)),
        { ...badge, pluginId },
      ],
    })),
  registerFilePresentation: (pluginId, provider) => set((state) => ({
    filePresentations: [
      ...state.filePresentations.filter((entry) => entry.pluginId !== pluginId || entry.id !== provider.id),
      { ...provider, pluginId },
    ],
  })),
  refreshFilePresentation: (pluginId, id) => set((state) => ({
    filePresentations: state.filePresentations.map((entry) =>
      entry.pluginId === pluginId && entry.id === id ? { ...entry } : entry),
  })),
  removeFileBadge: (pluginId, id) =>
    set((state) => ({ fileBadges: state.fileBadges.filter((entry) => !(entry.pluginId === pluginId && entry.id === id)) })),
  setPluginTask: (pluginId, task) =>
    set((state) => ({
      pluginTasks: [
        ...state.pluginTasks.filter((entry) => !(entry.pluginId === pluginId && entry.id === task.id)),
        { ...task, pluginId },
      ],
    })),
  removePluginTask: (pluginId, id) =>
    set((state) => ({ pluginTasks: state.pluginTasks.filter((entry) => !(entry.pluginId === pluginId && entry.id === id)) })),
  // Version sources shown in the sidebar timeline (plugin-provided lists).
  versionSources: [],
  setVersionSource: (pluginId, source) =>
    set((state) => ({
      versionSources: [
        ...state.versionSources.filter((entry) => !(entry.pluginId === pluginId && entry.path === source.path)),
        { ...source, pluginId },
      ],
    })),
  removeVersionSource: (pluginId, path) =>
    set((state) => ({
      versionSources: state.versionSources.filter((entry) => !(entry.pluginId === pluginId && entry.path === path)),
    })),
  clearPlugin: (pluginId) =>
    set((state) => {
      const nextLanguages = state.languages.filter((item) => item.pluginId !== pluginId);
      return {
        commands: Object.fromEntries(
          Object.entries(state.commands).filter(([, command]) => command.pluginId !== pluginId),
        ),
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
