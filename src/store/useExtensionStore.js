import { create } from 'zustand';
import { normalizeServiceEndpoint, serviceAuth } from '@/services/extension/serviceEndpoint';
import { persist } from 'zustand/middleware';
import { createPreferenceStorage } from './preferenceStorage';
import { invoke } from '@utils/tauriInvoke';
import officialCatalog from '@/configs/service-plugins.json';
import { validatePluginPackage, verifyPluginPackage } from '../../shared/plugin-package.mjs';
import { canUpdatePluginField, publicPluginConfiguration } from '../../shared/plugin-api.mjs';
import { sendToPlugin } from '@utils/pluginBus';
import { checkDevelopmentPermissions, developmentPackageUrl, readDevelopmentPackage } from '@/services/pluginDevelopment';

export const OFFICIAL_EXTENSIONS = officialCatalog;

export const validateExtensionPackage = validatePluginPackage;
const installations = new Map();
const connecting = new Map();
const credentialChanges = new Map();
// 同版本重装也会生成新包对象。旧更新和卸载只与原包关联，不阻塞新安装的同名插件。
const packageOperations = new WeakMap();

/**
 * 原生凭据只按插件 ID 存储，重装也要等同 ID 的旧写入和删除完成。
 * 队列只传递完成信号，失败仍交给本次调用者处理，后续操作可以继续。
 */
async function queueCredentialChange(id, change) {
  const previous = credentialChanges.get(id);
  let release;
  const done = new Promise(resolve => { release = resolve; });
  credentialChanges.set(id, done);
  /** 排除同一目标的过期请求。 */
  const isLatest = () => credentialChanges.get(id) === done;
  try {
    if (previous) await previous;
    await change(isLatest);
  } finally {
    if (isLatest()) credentialChanges.delete(id);
    release();
  }
}

/** 优先校验随应用分发的资源，失败时用同一份目录信息核对远程包。读取阶段不改变安装状态。 */
async function readCatalogPackage(entry) {
  if (entry.bundledUrl) {
    try {
      const resource = new URL(entry.bundledUrl, document.baseURI);
      resource.searchParams.set('integrity', entry.sha256);
      const response = await fetch(resource, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Bundled plugin resource unavailable (${response.status})`);
      return await verifyPluginPackage(await response.text(), entry);
    } catch (error) {
      if (!entry.url) throw error;
    }
  }
  if (!entry.url) throw new Error('Plugin package URL is missing');
  const response = await invoke('extension_http_request', { url: entry.url, method: 'GET', body: null, credentialId: null });
  if (response.status !== 200) throw new Error(`Package HTTP ${response.status}`);
  return verifyPluginPackage(response.body, entry);
}

/**
 * 包校验通过后一次性替换安装记录和开发源。正式安装始终脱离旧开发会话，
 * 开发热重载沿用原令牌，避免宿主因中间的禁用状态重复拆装定时器。
 */
function replacePackage(state, pkg, digest, source, enabled = Boolean(source)) {
  const { id } = pkg;
  const previous = state.installed.find(item => item.package.id === id);
  const sources = state.developmentSources.filter(item => item.id !== id);
  if (source) sources.push(source);
  else {
    const disconnected = state.developmentSources.find(item => item.id === id);
    if (disconnected) connecting.delete(disconnected.url);
  }
  return {
    installed: [
      ...state.installed.filter(item => item.package.id !== id),
      {
        package: pkg,
        packageDigest: digest || null,
        settings: previous?.settings || {},
        enabled,
        ...(source && { development: true }),
      },
    ],
    runtimeErrors: { ...state.runtimeErrors, [id]: '' },
    developmentSources: sources,
  };
}

const useExtensionStore = create(persist((set, get) => ({
  installed: [], catalog: [], error: '',
  catalogUrl: '',
  externalConfigLoaded: false,
  pendingUpdates: [],
  updateState: null,
  runtimeErrors: {},
  developmentSources: [],
  /**
   * 从本机回环 HTTP 地址校验并启用开发包。已有会话重连时禁止新增权限。
   * 同地址只接受最近一次请求，过期结果丢弃，当前请求失败则向调用方报错并保留旧会话。
   */
  connectDevelopment: async (value) => {
    const url = developmentPackageUrl(value);
    // 首次连接要等校验后才知道插件 ID，故按地址区分并发请求。
    const token = crypto.randomUUID();
    connecting.set(url, token);
    const { installed, developmentSources } = get();
    const source = developmentSources.find(item => item.url === url);
    const previous = source && installed.find(item => item.package.id === source.id);
    try {
      const { pkg, digest } = await readDevelopmentPackage(url, previous?.package);
      if (connecting.get(url) !== token) return;
      const current = get().installed.find(item => item.package.id === pkg.id);
      // 等待期间已正式安装、卸载或停用，迟到的开发连接不能接管新状态。
      if (current !== installed.find(item => item.package.id === pkg.id)) return;
      if (!source && developmentSources.some(item => item.id === pkg.id)) {
        checkDevelopmentPermissions(pkg, current?.package);
      }
      set(state => replacePackage(state, pkg, digest, { id: pkg.id, url, token, error: '' }));
    } catch (error) {
      if (connecting.get(url) === token) throw error;
    } finally {
      if (connecting.get(url) === token) connecting.delete(url);
    }
  },
  /**
   * 轮询已启用的开发会话，仅在包摘要变化时重载。失败信息留在开发源上供下次重试，
   * 若等待期间会话或安装记录已更换，旧结果和错误都不再写回。
   */
  refreshDevelopment: async (id) => {
    const source = get().developmentSources.find((item) => item.id === id);
    const previous = get().installed.find((item) => item.package.id === id);
    if (!source || !previous?.development || !previous.enabled || connecting.has(source.url)) return;
    /** 确认扩展会话尚未被替换。 */
    const isCurrent = () =>
      !connecting.has(source.url) &&
      get().developmentSources.some(item => item.token === source.token) &&
      get().installed.find(item => item.package.id === id) === previous;
    try {
      const { pkg, digest } = await readDevelopmentPackage(source.url, previous.package);
      if (!isCurrent()) return;
      if (digest !== previous.packageDigest) {
        set(state => replacePackage(state, pkg, digest, { ...source, error: '' }));
      } else if (source.error) {
        set(state => ({ developmentSources: state.developmentSources.map(item =>
          item.token === source.token ? { ...item, error: '' } : item) }));
      }
    } catch (error) {
      if (!isCurrent()) return;
      set((state) => ({ developmentSources: state.developmentSources.map((item) => item.token === source.token ? { ...item, error: String(error?.message || error) } : item) }));
    }
  },
  /** 移除开发源、使重连请求失效并停用对应开发包，保留安装记录和设置。无开发源时跳过。 */
  disconnectDevelopment: (id) => {
    const source = get().developmentSources.find(item => item.id === id);
    if (!source) return;
    connecting.delete(source.url);
    set(state => ({
      installed: state.installed.map(item =>
        item.package.id === id && item.development ? { ...item, enabled: false } : item),
      developmentSources: state.developmentSources.filter(item => item.id !== id),
    }));
  },
  /** 记录插件运行错误，空字符串清除提示。是否停用由上报方决定。 */
  setRuntimeError: (id, message) => set((state) => ({ runtimeErrors: { ...state.runtimeErrors, [id]: message } })),
  /** 清除更新进度提示，保留待更新列表和进行中的请求。 */
  clearUpdateState: () => set({ updateState: null }),
  /** 保存自定义目录地址，调用 refreshCatalog 时才请求该地址。 */
  setCatalogUrl: (catalogUrl) => set({ catalogUrl }),
  /**
   * 对照检查开始时的已安装版本，写入并返回可更新的官方插件列表。
   * 远程目录不可用时沿用内置版本，同版本仅在已记录的包摘要不符时提示更新。
   */
  checkUpdates: async () => {
    const startedAt = Date.now();
    set({ updateState: { id: 'catalog', name: '', stage: 'checking' } });
    const installed = get().installed;
    const candidates = await Promise.all(OFFICIAL_EXTENSIONS.map(async (builtin) => {
      if (!builtin.updateCatalog) return builtin;
      try {
        const response = await invoke('extension_http_request', { url: builtin.updateCatalog, method: 'GET', body: null, credentialId: null });
        if (response.status !== 200) return builtin;
        const catalog = JSON.parse(response.body);
        const remote = Array.isArray(catalog) && catalog.find((item) => item.id === builtin.id);
        if (!remote || !/^https:\/\//.test(remote.url || '') || !/^[a-f0-9]{64}$/.test(remote.sha256 || '') || !/^\d+\.\d+\.\d+$/.test(remote.version || '')) return builtin;
        const parts = remote.version.split('.').map(Number), local = builtin.version.split('.').map(Number);
        const changed = parts.findIndex((part, index) => part !== local[index]);
        return changed >= 0 && parts[changed] > local[changed] ? remote : builtin;
      } catch { return builtin; } // 离线时仍可使用随应用分发的插件。
    }));
    const updates = candidates.map((entry) => {
      const current = installed.find((item) => item.package.id === entry.id);
      if (current && /^\d+\.\d+\.\d+$/.test(current.package.version)) {
        const parts = entry.version.split('.').map(Number), previous = current.package.version.split('.').map(Number);
        const changed = parts.findIndex((part, index) => part !== previous[index]);
        if (changed >= 0 && parts[changed] < previous[changed]) return null;
      }
      if (!current || current.package.version === entry.version && (!current.packageDigest || current.packageDigest === entry.sha256)) return null;
      return { entry, currentVersion: current?.package.version || null };
    }).filter(Boolean);
    await new Promise((resolve) => { setTimeout(resolve, Math.max(0, 500 - (Date.now() - startedAt))); });
    set({ pendingUpdates: updates, updateState: null });
    return updates;
  },
  /**
   * 按目录条目更新已安装的插件，提交时沿用最新启用状态和设置。
   * 卸载、重装或后续更新使旧下载失效。下载或校验失败时抛错，保留旧包和待更新项。
   */
  updatePlugin: async (entry) => {
    const target = get().installed.find(item => item.package.id === entry.id)?.package;
    if (!target || packageOperations.get(target)?.stage === 'uninstalling') return;
    const task = { id: entry.id, name: entry.name, stage: 'updating' };
    packageOperations.set(target, task);
    /** 获取当前生效的扩展状态。 */
    const current = () => packageOperations.get(target) === task &&
      get().installed.find(item => item.package === target);
    set({ updateState: task });
    try {
      const { pkg, digest } = await readCatalogPackage(entry);
      const installed = current();
      if (!installed) return;
      // 批量更新可以并行下载。只移除本次实际安装的版本，进度提示由最近一次请求维护。
      set(state => ({
        ...replacePackage(state, pkg, digest, null, installed.enabled),
        pendingUpdates: state.pendingUpdates.filter(({ entry: pending }) =>
          pending.id !== pkg.id || pending.version !== pkg.version || pending.sha256 !== digest),
        ...(state.updateState === task && { updateState: { ...task, stage: 'done' } }),
      }));
    } catch (error) {
      if (current() && get().updateState === task) {
        set({ updateState: { ...task, stage: 'error', error: String(error?.message || error) } });
      }
      throw error;
    } finally {
      if (packageOperations.get(target) === task) packageOperations.delete(target);
      if (get().updateState === task) set({ updateState: null });
    }
  },
  /** 刷新自定义插件目录。空地址清空列表，请求或校验失败时保留旧列表并将原因写入 error。 */
  refreshCatalog: async () => {
    try {
      if (!get().catalogUrl.trim()) { set({ catalog: [], error: '' }); return; }
      const response = await invoke('extension_http_request', { url: get().catalogUrl, method: 'GET', body: null, credentialId: null });
      if (response.status !== 200) throw new Error(`Catalog HTTP ${response.status}`);
      const catalog = JSON.parse(response.body);
      if (!Array.isArray(catalog) || catalog.some((item) => !item.id || !item.name || !/^https:\/\//.test(item.url || '') || !/^[a-f0-9]{64}$/.test(item.sha256 || ''))) throw new Error('Invalid service plugin catalog');
      set({ catalog, error: '' });
    } catch (error) { set({ error: String(error) }); }
  },
  /** 从内置资源或远程目录安装插件。仅在身份、版本和摘要校验通过后替换原安装，否则抛错。 */
  installFromCatalog: async (entry) => {
    const { pkg, digest } = await readCatalogPackage(entry);
    get().install(pkg, { digest });
  },
  /** 导入本地插件包的 JSON 原文。解析、清单或包内完整性校验失败时拒绝安装。 */
  installPackage: async (text) => { const { pkg, digest } = await verifyPluginPackage(text); get().install(pkg, { digest }); },
  /** 已安装时直接返回，否则按 ID 共享官方包安装请求。目录无此项或安装失败时抛错，允许重试。 */
  ensureInstalled: async (id) => {
    if (get().installed.some((entry) => entry.package.id === id)) return;
    const bundled = OFFICIAL_EXTENSIONS.find((entry) => entry.id === id);
    if (!bundled) throw new Error('Plugin not installed');
    if (!installations.has(id)) installations.set(id, get().installFromCatalog(bundled).finally(() => installations.delete(id)));
    await installations.get(id);
  },
  /**
   * 校验清单后替换正式安装，停用新包并保留同 ID 设置，同时断开旧开发源。
   * digest 由调用方校验后提供，外部包原文应通过 installPackage 导入。
   */
  install: (pkg, { digest } = {}) => {
    const normalized = validateExtensionPackage(pkg);
    set(state => replacePackage(state, normalized, digest));
  },
  /**
   * 保存宿主设置，默认整份替换，merge 为真时仅覆盖给定字段。非空凭据单独交给原生层。
   * 地址校验、安装或写入失败时抛错。写入期间若记录已更换或有更新的凭据操作，跳过旧配置回写。
   */
  configure: async (id, settings, credential, { merge = false } = {}) => {
    /** 查找对应的插件清单项。 */
    const findEntry = () => get().installed.find(item => item.package.id === id);
    const target = findEntry();
    if (merge) settings = { ...target?.settings, ...settings };
    // 校验失败的保存不参与排队，不能使之前的有效配置失效。
    if (settings.endpoint) {
      settings = { ...settings, endpoint: normalizeServiceEndpoint(settings.endpoint) };
      if (target && serviceAuth(target.package, settings).localAccess) credential = undefined;
    }
    /** 在最新请求仍有效时应用扩展变更。 */
    const apply = async (isLatest) => {
      if (!target) await get().ensureInstalled(id);
      const current = findEntry();
      // 排队期间卸载或重装的旧表单不能给新安装写凭据。
      if (!current || (target && current !== target)) return;
      if (credential) {
        await invoke('extension_set_credential', { id, value: credential });
        // 禁用、重装、更新普通设置都会替换记录。连续保存也只发布最后一次的配置。
        if (!isLatest() || findEntry() !== current) return;
      }
      // ExtensionHost 按连接字段和凭据版本重建会话，配置提交无需切换启用状态。
      const next = { ...current, settings };
      if (credential) next.credentialRevision = (current.credentialRevision || 0) + 1;
      set(state => ({
        runtimeErrors: { ...state.runtimeErrors, [id]: '' },
        installed: state.installed.map(item => item === current ? next : item),
      }));
      const connectionChanged = Boolean(credential)
        || Boolean(current.settings?.manualLocalAccess) !== Boolean(settings.manualLocalAccess)
        || (current.settings?.endpoint || '') !== (settings.endpoint || '')
        || (current.settings?.workspace || '') !== (settings.workspace || '');
      if (current.enabled && !connectionChanged) {
        sendToPlugin(id, {
          type: 'event',
          name: 'configurationChanged',
          payload: publicPluginConfiguration(current.package, settings),
        });
      }
    };
    return credential ? queueCredentialChange(id, apply) : apply();
  },
  /**
   * 应用插件提交的可写业务字段，跳过连接字段、未声明项及不合法的选项、布尔值或数字。
   * 返回按清单筛选的公开配置，插件不存在或补丁不是对象时返回空对象。
   */
  updatePublicSettings: (id, patch) => {
    const current = get().installed.find((item) => item.package.id === id);
    if (!current || !patch || typeof patch !== 'object') return {};
    const fields = current.package.configuration?.fields || [];
    const allowed = new Map(fields.filter(canUpdatePluginField).map((field) => [field.key, field]));
    const nextSettings = { ...current.settings };
    for (const [key, value] of Object.entries(patch)) {
      const field = allowed.get(key);
      if (!field) continue;
      if (field.type === 'select' && Array.isArray(field.options) && !field.options.some((opt) => opt.value === value)) continue;
      if (field.type === 'boolean' && typeof value !== 'boolean') continue;
      if (field.type === 'number' && !Number.isFinite(value)) continue;
      nextSettings[key] = value;
    }
    set((state) => ({
      installed: state.installed.map((item) =>
        item.package.id === id ? { ...item, settings: nextSettings } : item,
      ),
    }));
    return publicPluginConfiguration(current.package, nextSettings);
  },
  /** 仅调整已安装插件的启用标记，宿主据此挂载或释放运行会话。停用时保留开发源。 */
  toggle: (id, enabled) => set((state) => ({ installed: state.installed.map((item) => item.package.id === id ? { ...item, enabled } : item) })),
  /**
   * 立即断开开发源并停用插件，排队删除凭据后才移除原安装记录。
   * 删除失败时保留已停用的记录并抛错，迟到的成功回执不会移除重装的新包。
   */
  uninstall: async (id) => {
    get().disconnectDevelopment(id);
    get().toggle(id, false);
    const removing = get().installed.find(item => item.package.id === id)?.package;
    const task = { stage: 'uninstalling' };
    if (removing) packageOperations.set(removing, task);
    try {
      await queueCredentialChange(id, async () => {
        await invoke('extension_delete_credential', { id });
        // 在下一次写入前完成卸载，保留原生删除期间重新安装的同名插件及其更新项。
        if (!get().installed.some(item => item.package === removing)) return;
        set(state => ({
          installed: state.installed.filter(item => item.package !== removing),
          pendingUpdates: state.pendingUpdates.filter(item => item.entry.id !== id),
        }));
      });
    } finally {
      if (packageOperations.get(removing) === task) packageOperations.delete(removing);
    }
  },
}), {
  name: 'mokidown-service-extensions',
  storage: createPreferenceStorage(),
  /** 只持久化安装记录及尚未交由外部配置管理的目录地址，开发连接和运行错误限当前会话。 */
  partialize: ({ installed, catalogUrl, externalConfigLoaded }) => ({ installed, ...(!externalConfigLoaded && { catalogUrl }) }),
  /** 恢复安装记录时强制停用开发包，清除旧版写入的默认官方目录地址。 */
  merge: (persisted, current) => ({ ...current, ...persisted, installed: (persisted?.installed || []).map((entry) => entry.development ? { ...entry, enabled: false } : entry), catalogUrl: persisted?.catalogUrl?.includes('/hhyufan/mokidown/main/plugins/catalog.json') ? '' : persisted?.catalogUrl || '' }),
}));

export default useExtensionStore;
