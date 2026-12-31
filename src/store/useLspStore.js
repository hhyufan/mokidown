import i18n from '@/i18n';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createPreferenceStorage } from './preferenceStorage';
import { invoke } from '@utils/tauriInvoke';
import { listen } from '@tauri-apps/api/event';
import bundledCatalog from '@/configs/language-plugins.json';
import useProblemsStore from './useProblemsStore';
import { isWebDemo, notifyWebDemo } from '@utils/webDemo';

export const LANGUAGE_PLUGIN_CATALOG = bundledCatalog;
let subscription;
let refreshing;
const toggling = new Set();
/** 判断原生语言服务是否可用。 */
function desktop() { return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__); }
/** 连接语言服务状态事件。 */
async function events() {
  if (!subscription) subscription = listen('language-plugin-progress', ({ payload }) => {
    // 用户主动取消的安装会以 "Installation cancelled" 的错误收尾，那是预期结果。
    // 这里认下取消标记，不再把后续进度（尤其最后那条 error）写回去，
    // 否则任务列表会冒出一条"安装失败"，插件市场也会跟着显示错误行。
    if (useLspStore.getState().operations?.[payload.id]?.phase === 'cancelled') return;
    useLspStore.setState((state) => ({ operations: { ...state.operations, [payload.id]: {
      ...state.operations[payload.id], ...payload, text: String(payload.text || '').slice(-8192),
    } } }));
  }).catch((error) => { subscription = null; throw error; });
  return subscription;
}
/**
 * 合并语言插件清单。同一标识以本地目录配置优先，其次为远程和内置清单，已安装清单仅补足缺项。
 * @returns {object[]} 可展示的插件清单，包含尚未安装或已禁用的插件。
 */
export function availablePlugins(state) {
  const plugins = new Map(bundledCatalog.map((plugin) => [plugin.id, plugin]));
  for (const { manifest } of state.remoteCatalog || []) plugins.set(manifest.id, manifest);
  for (const plugin of state.catalog) plugins.set(plugin.id, plugin);
  for (const plugin of state.installed) if (!plugins.has(plugin.manifest.id)) plugins.set(plugin.manifest.id, plugin.manifest);
  return [...plugins.values()];
}
/**
 * 为指定语言选择已安装、已启用且未在卸载的服务。优先采用用户首选项，否则取首个匹配项。
 * @returns {object|null} 插件安装记录，服务全局关闭或没有匹配项时返回 null。
 */
export function selectLanguagePlugin(state, language) {
  if (!state.enabled) return null;
  const matches = state.installed.filter((plugin) => plugin.enabled
    && state.operations?.[plugin.manifest.id]?.phase !== 'uninstalling'
    && plugin.manifest.languages.includes(language));
  return matches.find((plugin) => plugin.manifest.id === state.preferred[language]) || matches[0] || null;
}
/**
 * 检查语言服务插件的标识、名称、语言列表和安装方式，补入缺省版本、发布者、启动参数等字段。
 * @returns {object} 合并默认值后的清单副本。
 * @throws {Error} 缺少必填字段、标识格式错误或安装方式不受支持。
 */
export function validatePluginManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || !/^[a-z0-9][a-z0-9.-]*$/i.test(manifest.id || '')
    || !manifest.name?.trim() || !Array.isArray(manifest.languages) || !manifest.languages.length
    || !manifest.languages.every((language) => typeof language === 'string' && /^[a-z0-9][a-z0-9.-]*$/i.test(language))
    || !manifest.install || !['npm', 'dotnet', 'github', 'archive', 'jdtls'].includes(manifest.install.kind)) {
    throw new Error('Invalid language-service plugin manifest');
  }
  return { version: 'latest', publisher: 'Community', description: '', args: [], extensions: {}, ...manifest };
}
/** 原生清单包含无序的扩展名和平台映射。比较时只规范对象键序，保留命令行参数的顺序。 */
function installationKey(plugin) {
  return JSON.stringify(plugin, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
    : value);
}

/** 合并磁盘快照，保留请求发出后变动过的安装项，复用未变化的记录以免中断正在编辑的文档。 */
function reconcileInstallations(before, current, snapshot) {
  /** 索引按原有顺序遍历，让文件系统枚举顺序的变化不影响默认服务。 */
  const byId = (plugins) => new Map(plugins.map((plugin) => [plugin.manifest.id, plugin]));
  const previous = byId(before);
  const installed = byId(current);
  const disk = byId(snapshot);
  const merged = [];
  for (const id of new Set([...installed.keys(), ...disk.keys()])) {
    const local = installed.get(id);
    const remote = disk.get(id);
    const keep = toggling.has(id) || local !== previous.get(id) || installationKey(local) === installationKey(remote);
    const plugin = keep ? local : remote;
    if (plugin) merged.push(plugin);
  }
  return merged;
}

const useLspStore = create(persist((set, get) => ({
  enabled: true, catalog: [], sources: [], remoteCatalog: [], externalConfigLoaded: false, preferred: {}, installed: [], operations: {}, statuses: {}, revision: 0,
  restartRequest: null, loading: false, loadError: '',
  // 用户提供的加速站优先，其余来源及官方回退由原生安装器统一处理。
  githubAccelerator: '',
  /** 保存 GitHub 下载加速前缀，后续安装插件时才会用到。 */
  setGithubAccelerator: (githubAccelerator) => set({ githubAccelerator }),
  /** 切换语言服务总开关并通知编辑器重新绑定，关闭时一并清除所有 LSP 诊断。 */
  setEnabled: (enabled) => {
    if (!enabled) useProblemsStore.getState().clearOwner('lsp');
    set((state) => ({ enabled, revision: state.revision + 1 }));
  },
  /** 记录指定语言的首选插件并触发重新选择，首选项不可用时仍可使用其他匹配插件。 */
  setPreferred: (language, id) => set((state) => ({ preferred: { ...state.preferred, [language]: id }, revision: state.revision + 1 })),
  /** 按插件标识更新服务运行状态和提示消息。 */
  setStatus: (id, status, message = '') => set((state) => ({ statuses: { ...state.statuses, [id]: { status, message } } })),
  /** 只让正在使用目标插件的编辑器重连。省略标识时重新启动所有活动服务。 */
  restart: (pluginId) => set((state) => ({ revision: state.revision + 1, restartRequest: { pluginId } })),
  /** 在桌面端订阅安装进度并刷新已安装列表。并发刷新共用同一请求，错误写入 loadError。 */
  refresh: async () => {
    if (!desktop()) return;
    if (refreshing) return refreshing;
    set({ loading: true, loadError: '' });
    refreshing = (async () => {
      try {
        await events();
        const before = get().installed;
        const snapshot = await invoke('list_language_plugins');
        set((state) => {
          const installed = reconcileInstallations(before, state.installed, snapshot);
          if (installed.length === state.installed.length && installed.every((plugin, i) => plugin === state.installed[i]))
            return { loading: false };
          return { installed, loading: false, revision: state.revision + 1 };
        });
      } catch (error) { set({ loading: false, loadError: String(error?.message || error) }); }
      finally { refreshing = null; }
    })();
    return refreshing;
  },
  /** 拉取并校验远程清单。已加载外部配置时只替换该来源的缓存，否则合并到本地目录并记录来源。 */
  addCatalog: async (url) => {
    if (isWebDemo()) { notifyWebDemo(i18n.t('webDemo.languageServices')); return; }
    const catalog = (await invoke('fetch_language_catalog', { url })).map(validatePluginManifest);
    set((state) => state.externalConfigLoaded ? ({
      remoteCatalog: [...state.remoteCatalog.filter((entry) => entry.source !== url), ...catalog.map((manifest) => ({ source: url, manifest }))],
    }) : ({ catalog: [...new Map([...state.catalog, ...catalog].map((manifest) => [manifest.id, manifest])).values()], sources: [...new Set([...state.sources, url])] }));
  },
  /** 校验后将清单加入本地目录，同标识的旧清单会被替换。 */
  addManifest: (manifest) => {
    manifest = validatePluginManifest(manifest);
    set((state) => ({ catalog: [...state.catalog.filter((plugin) => plugin.id !== manifest.id), manifest] }));
  },
  /** 安装语言插件，跳过同一插件正在进行的安装或卸载。成功时更新安装记录，失败原因保存在任务中。 */
  install: async (manifest) => {
    if (isWebDemo()) { notifyWebDemo(i18n.t('webDemo.installLanguageService')); return; }
    const id = manifest.id;
    if (['preparing', 'downloading', 'extracting', 'installing', 'uninstalling'].includes(get().operations[id]?.phase)) return;
    set((state) => ({ operations: { ...state.operations, [id]: { phase: 'preparing', text: '' } } }));
    try {
      await events();
      // 把用户配置的加速前缀一并交给 Rust：它在拼 GitHub 直链时套上去。
      const accelerator = get().githubAccelerator.trim();
      const payload = accelerator
        ? { ...manifest, install: { ...manifest.install, accelerator } }
        : manifest;
      const plugin = await invoke('install_language_plugin', { manifest: payload });
      set((state) => ({ installed: [...state.installed.filter((entry) => entry.manifest.id !== id), plugin], operations: { ...state.operations, [id]: { phase: 'complete' } }, revision: state.revision + 1 }));
    } catch (error) {
      // 主动取消不算失败：把记录摘掉，任务列表与插件市场都当没发生过。
      if (get().operations?.[id]?.phase === 'cancelled') { get().dismissOperation(id); return; }
      set((state) => ({ operations: { ...state.operations, [id]: { phase: 'error', text: String(error?.message || error) } } }));
    }
  },
  /** 先标记取消以忽略后续进度，再向原生端请求停止安装。请求失败时移除任务记录并抛出错误。 */
  cancelInstall: async (id) => {
    set((state) => ({ operations: { ...state.operations, [id]: { ...state.operations[id], phase: 'cancelled' } } }));
    try { await invoke('cancel_language_plugin_install', { id }); }
    catch (error) { get().dismissOperation(id); throw error; }
  },
  /** 从任务列表移除指定插件的操作记录，不会中止原生端的安装。 */
  dismissOperation: (id) =>
    set((state) => {
      if (!state.operations?.[id]) return {};
      const operations = { ...state.operations };
      delete operations[id];
      return { operations };
    }),
  /** 切换期间忽略同一插件的重复请求。停用时立即清除诊断，失败则还原开关。启用需等待原生端确认。 */
  togglePlugin: async (id, enabled) => {
    if (isWebDemo()) { notifyWebDemo(i18n.t('webDemo.languageServices')); return; }
    if (toggling.has(id)) return;
    toggling.add(id);
    const previous = get().installed.find((plugin) => plugin.manifest.id === id)?.enabled;
    /** 将服务变化应用到当前状态。 */
    const apply = (enabled) => set((state) => ({
      installed: state.installed.map((plugin) => plugin.manifest.id === id ? { ...plugin, enabled } : plugin),
      revision: state.revision + 1,
    }));
    if (!enabled) {
      apply(false);
      useProblemsStore.getState().clearOwner(`lsp:${id}`);
    }
    try {
      await invoke('set_language_plugin_enabled', { id, enabled });
      if (enabled) apply(true);
    } catch (error) {
      if (!enabled && previous != null) apply(previous);
      throw error;
    } finally { toggling.delete(id); }
  },
  /** 卸载期间暂停选用该插件，成功后清除安装记录和诊断并重置运行状态。 */
  uninstall: async (id) => {
    if (isWebDemo()) { notifyWebDemo(i18n.t('webDemo.removeLanguageService')); return; }
    set((state) => ({ operations: { ...state.operations, [id]: { phase: 'uninstalling' } }, revision: state.revision + 1 }));
    try {
      await invoke('uninstall_language_plugin', { id });
      useProblemsStore.getState().clearOwner(`lsp:${id}`);
      set((state) => ({ installed: state.installed.filter((entry) => entry.manifest.id !== id), operations: { ...state.operations, [id]: { phase: 'removed' } },
        statuses: { ...state.statuses, [id]: { status: 'idle', message: '' } }, revision: state.revision + 1 }));
    } catch (error) { set((state) => ({ operations: { ...state.operations, [id]: { phase: 'error', text: String(error?.message || error) } }, revision: state.revision + 1 })); }
  },
}), { name: 'mokidown-language-plugins', storage: createPreferenceStorage(),
  /** 保留可跨会话恢复的语言设置。 */
  partialize: ({ enabled, catalog, sources, externalConfigLoaded, preferred, githubAccelerator }) => ({ enabled, ...(!externalConfigLoaded && { catalog, sources }), preferred, githubAccelerator }) }));
export default useLspStore;
if (import.meta.hot) import.meta.hot.dispose(() => { subscription?.then((stop) => stop()); });
